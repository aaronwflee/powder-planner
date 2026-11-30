/*
 * Powder Planner forecast engine.
 * Shared by the browser app (window.Snow) and the daily update job (require).
 *
 * Everything here works from Open-Meteo model output at the resort's own
 * mid-mountain elevation (Open-Meteo applies a lapse-rate correction when an
 * `elevation` is passed), never from the nearest town's forecast.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Snow = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var OM = 'https://api.open-meteo.com/v1/forecast';
  var FT_PER_M = 3.28084;

  // Global weather models, with roughly how far ahead each one runs.
  var MODELS = [
    { id: 'ecmwf_ifs025', name: 'ECMWF', days: 15 },
    { id: 'gfs_seamless', name: 'GFS', days: 16 },
    { id: 'gem_seamless', name: 'GEM', days: 10 },
    { id: 'jma_seamless', name: 'JMA', days: 11 },
    { id: 'icon_seamless', name: 'ICON', days: 7 }
  ];
  var WINDOWS = [3, 5, 7, 10, 15];
  var HOURLY = ['temperature_2m', 'precipitation', 'wind_speed_10m', 'wind_gusts_10m', 'freezing_level_height'];

  function units(p) {
    p.set('temperature_unit', 'fahrenheit');
    p.set('wind_speed_unit', 'mph');
    p.set('precipitation_unit', 'inch');
    p.set('timezone', 'auto');
    return p;
  }

  function elevM(r) { return Math.round((r.elevFt || 0) / FT_PER_M); }

  /** Multi-model hourly forecast: 7 days back, 16 days ahead. */
  function forecastUrl(r) {
    var p = new URLSearchParams();
    p.set('latitude', r.lat); p.set('longitude', r.lon); p.set('elevation', elevM(r));
    p.set('hourly', HOURLY.join(','));
    p.set('models', MODELS.map(function (m) { return m.id; }).join(','));
    p.set('past_days', 7); p.set('forecast_days', 16);
    return OM + '?' + units(p).toString();
  }

  /** Current conditions plus ~3 months of hourly history for season totals. */
  function nowUrl(r) {
    var p = new URLSearchParams();
    p.set('latitude', r.lat); p.set('longitude', r.lon); p.set('elevation', elevM(r));
    p.set('current', 'temperature_2m,apparent_temperature,wind_speed_10m,wind_gusts_10m,wind_direction_10m,weather_code');
    p.set('hourly', 'temperature_2m,precipitation,freezing_level_height');
    p.set('past_days', 92); p.set('forecast_days', 1);
    return OM + '?' + units(p).toString();
  }

  // ---- snow physics (estimates) ------------------------------------------

  /** Share of precipitation falling as snow, from air temperature (°F). */
  function snowFraction(tF) {
    if (tF <= 33) return 1;
    if (tF >= 38) return 0;
    return (38 - tF) / 5;
  }

  /**
   * Share of precipitation falling as snow from the model's freezing level.
   * Snow level is taken as about 1,000 ft below the freezing level, with a
   * 1,000 ft rain/snow transition centered on it. Returns 1 when unknown.
   */
  function levelFraction(frzFt, elevFt) {
    if (frzFt == null || !elevFt) return 1;
    var diff = elevFt - (frzFt - 1000);
    if (diff >= 500) return 1;
    if (diff <= -500) return 0;
    return (diff + 500) / 1000;
  }

  /** Snow-to-liquid ratio from temperature (°F), Kuchera-style. */
  function slr(tF) {
    var k = (tF - 32) * 5 / 9 + 273.15;
    var r = k < 271.16 ? 12 + (271.16 - k) : 12 + 2 * (271.16 - k);
    return Math.max(5, Math.min(25, r));
  }

  /** Words for a snow-to-liquid ratio. Density in kg/m³ is 1000 / ratio. */
  function quality(ratio, rainShare) {
    if (rainShare != null && rainShare > 0.35) return 'Rain / wet mix';
    if (ratio == null) return null;
    if (ratio >= 15) return 'Blower powder';
    if (ratio >= 12) return 'Light powder';
    if (ratio >= 9.5) return 'Medium density';
    if (ratio >= 7) return 'Dense';
    return 'Wet, heavy';
  }

  // ---- helpers ------------------------------------------------------------

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  /** Local "YYYY-MM-DDTHH:00" for a UTC ms time and the place's UTC offset. */
  function localHour(ms, offsetSec) {
    var d = new Date(ms + offsetSec * 1000);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + 'T' + pad(d.getUTCHours()) + ':00';
  }

  function addDays(dateStr, n) {
    var d = new Date(dateStr + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }

  function mean(a) { if (!a.length) return null; var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
  function sd(a) { if (a.length < 2) return 0; var m = mean(a), s = 0; for (var i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m); return Math.sqrt(s / (a.length - 1)); }
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
  function round(v, d) { if (v == null) return null; var f = Math.pow(10, d || 0); return Math.round(v * f) / f; }

  /** Confidence from how many models agree and how far apart they are. */
  function confidence(values, leadDays) {
    var n = values.length;
    if (!n) return null;
    var m = mean(values);
    if (m < 0.3 && Math.max.apply(null, values) < 1) return { level: 'High', spread: 0, n: n, note: 'All models dry' };
    var rel = sd(values) / (m + 0.5);
    var score = 1 - Math.min(1, rel);
    if (n < 2) score -= 0.4; else if (n < 3) score -= 0.15;
    if (leadDays > 7) score -= 0.15;
    if (leadDays > 10) score -= 0.1;
    var level = score >= 0.6 ? 'High' : score >= 0.35 ? 'Medium' : 'Low';
    return { level: level, spread: round(rel, 2), n: n };
  }

  // ---- forecast analysis --------------------------------------------------

  /**
   * Turn an Open-Meteo multi-model hourly response into per-model and blended
   * daily forecasts, cumulative totals, past-snow estimates and confidence.
   */
  function analyzeForecast(json, nowMs) {
    var h = json.hourly || {};
    var times = h.time || [];
    var off = json.utc_offset_seconds || 0;
    var nowLocal = localHour(nowMs == null ? Date.now() : nowMs, off);
    var nowIdx = 0;
    while (nowIdx < times.length && times[nowIdx] < nowLocal) nowIdx++;
    var today = nowLocal.slice(0, 10);
    var elevFt = json.elevation != null ? json.elevation * FT_PER_M : null;

    var models = [];
    MODELS.forEach(function (m) {
      function col(v) { return h[v + '_' + m.id] || []; }
      var T = col('temperature_2m'), P = col('precipitation'), W = col('wind_speed_10m'),
        G = col('wind_gusts_10m'), F = col('freezing_level_height');
      var hours = new Array(times.length), any = false;
      for (var i = 0; i < times.length; i++) {
        var t = num(T[i]), p = num(P[i]);
        if (t == null || p == null) { hours[i] = null; continue; }
        any = true;
        var frz = num(F[i]); // already feet with imperial units
        var fr = Math.min(snowFraction(t), levelFraction(frz, elevFt)), r = slr(t);
        hours[i] = {
          t: t, p: p, snow: p * fr * r, swe: p * fr, rain: p * (1 - fr), slr: r,
          wind: num(W[i]), gust: num(G[i]), frzFt: frz
        };
      }
      if (any) models.push({ id: m.id, name: m.name, hours: hours });
    });

    // Dates covered, grouped hour indexes.
    var byDate = {}, dates = [];
    times.forEach(function (t, i) {
      var d = t.slice(0, 10);
      if (!byDate[d]) { byDate[d] = []; dates.push(d); }
      byDate[d].push(i);
    });

    function dayStats(m, d) {
      var idx = byDate[d] || [], vals = [];
      idx.forEach(function (i) { if (m.hours[i]) vals.push({ i: i, h: m.hours[i] }); });
      if (vals.length < 20) return null;
      var s = { snow: 0, swe: 0, day: 0, night: 0, rain: 0, precip: 0, tMax: -1e9, tMin: 1e9, wind: 0, gust: 0, slrW: 0, frz: [] };
      vals.forEach(function (v) {
        var hr = +times[v.i].slice(11, 13), x = v.h;
        s.snow += x.snow; s.swe += x.swe; s.rain += x.rain; s.precip += x.p; s.slrW += x.snow * x.slr;
        if (hr >= 6 && hr < 18) s.day += x.snow;
        if (x.t > s.tMax) s.tMax = x.t;
        if (x.t < s.tMin) s.tMin = x.t;
        if (x.wind != null && x.wind > s.wind) s.wind = x.wind;
        if (x.gust != null && x.gust > s.gust) s.gust = x.gust;
        if (x.frzFt != null) s.frz.push(x.frzFt);
      });
      // Overnight = 6 PM this day to 6 AM the next.
      var night = 0, nightHours = 0;
      idx.concat(byDate[addDays(d, 1)] || []).forEach(function (i) {
        var hr = +times[i].slice(11, 13), same = times[i].slice(0, 10) === d;
        if ((same && hr >= 18) || (!same && hr < 6)) { if (m.hours[i]) { night += m.hours[i].snow; nightHours++; } }
      });
      s.night = nightHours >= 10 ? night : null;
      s.slr = s.snow > 0.05 ? s.slrW / s.snow : null;
      s.frzFt = s.frz.length ? mean(s.frz) : null;
      s.frzMin = s.frz.length ? Math.min.apply(null, s.frz) : null;
      delete s.frz; delete s.slrW;
      return s;
    }

    var fcDates = dates.filter(function (d) { return d >= today; }).slice(0, 15);
    var days = fcDates.map(function (d, lead) {
      var per = {}, snows = [];
      models.forEach(function (m) {
        var s = dayStats(m, d);
        if (s) { per[m.id] = s; snows.push(s.snow); }
      });
      var list = Object.keys(per).map(function (k) { return per[k]; });
      function avg(f) { var a = list.map(f).filter(function (v) { return v != null; }); return a.length ? mean(a) : null; }
      var snow = avg(function (s) { return s.snow; });
      var rain = avg(function (s) { return s.rain; });
      var slrAvg = avg(function (s) { return s.slr; });
      return {
        date: d, n: list.length,
        snow: round(snow, 2), swe: round(avg(function (s) { return s.swe; }), 2), min: list.length ? round(Math.min.apply(null, snows), 2) : null,
        max: list.length ? round(Math.max.apply(null, snows), 2) : null,
        day: round(avg(function (s) { return s.day; }), 2), night: round(avg(function (s) { return s.night; }), 2),
        rain: round(rain, 2), tMax: round(avg(function (s) { return s.tMax; }), 0), tMin: round(avg(function (s) { return s.tMin; }), 0),
        wind: round(avg(function (s) { return s.wind; }), 0), gust: round(avg(function (s) { return s.gust; }), 0),
        frzFt: round(avg(function (s) { return s.frzFt; }), -2), frzMinFt: round(avg(function (s) { return s.frzMin; }), -2),
        slr: round(slrAvg, 1), density: slrAvg ? Math.round(1000 / slrAvg) : null,
        quality: snow != null && snow >= 0.5 ? quality(slrAvg, rain != null && snow + rain > 0 ? rain / (rain * 1 + snow / (slrAvg || 10)) : null) : null,
        confidence: confidence(snows, lead),
        models: Object.keys(per).reduce(function (o, k) { o[k] = round(per[k].snow, 2); return o; }, {})
      };
    });

    // Cumulative totals from now, per model and blended.
    function windowSum(m, from, hours) {
      var s = 0, c = 0;
      for (var i = from; i < Math.min(times.length, from + hours); i++) if (m.hours[i]) { s += m.hours[i].snow; c++; }
      return c >= hours * 0.9 ? s : null;
    }
    // Blended hourly snow = mean of the models that run that far, so the
    // running total never drops when a shorter model runs out.
    var blendCum = [], run = 0;
    for (var bi = nowIdx; bi < times.length; bi++) {
      var hv = [];
      models.forEach(function (m) { if (m.hours[bi]) hv.push(m.hours[bi].snow); });
      if (!hv.length) break;
      run += mean(hv); blendCum.push(run);
    }
    var totals = WINDOWS.map(function (wd) {
      var per = {}, vals = [];
      models.forEach(function (m) {
        var v = windowSum(m, nowIdx, wd * 24);
        if (v != null) { per[m.id] = round(v, 1); vals.push(v); }
      });
      var k = Math.min(wd * 24, blendCum.length);
      var blend = k >= wd * 24 * 0.9 ? blendCum[k - 1] : null;
      // Only models that run the whole window are in vals, while the blend also
      // uses shorter models' early hours, so widen the range to include it.
      var lo = vals.length ? Math.min.apply(null, vals) : null, hi = vals.length ? Math.max.apply(null, vals) : null;
      if (blend != null && lo != null) { lo = Math.min(lo, blend); hi = Math.max(hi, blend); }
      return {
        days: wd, snow: round(blend, 1),
        min: round(lo, 1),
        max: round(hi, 1),
        confidence: confidence(vals, wd), models: per
      };
    });

    // Recent snow estimated from the models' own past hours.
    function pastSum(hours) {
      var vals = [];
      models.forEach(function (m) {
        var s = 0, c = 0;
        for (var i = Math.max(0, nowIdx - hours); i < nowIdx; i++) if (m.hours[i]) { s += m.hours[i].snow; c++; }
        if (c >= hours * 0.9) vals.push(s);
      });
      return vals.length ? round(mean(vals), 1) : null;
    }
    var past = { h24: pastSum(24), h72: pastSum(72), d7: pastSum(168) };

    // Recent temperatures for a snow-surface estimate.
    var recent = { maxT72: null, snow48: pastSum(48) };
    models.forEach(function (m) {
      for (var i = Math.max(0, nowIdx - 72); i < nowIdx; i++) if (m.hours[i] && (recent.maxT72 == null || m.hours[i].t > recent.maxT72)) recent.maxT72 = m.hours[i].t;
    });

    return {
      timezone: json.timezone, elevationM: json.elevation, now: nowLocal,
      models: models.map(function (m) { return { id: m.id, name: m.name }; }),
      days: days, totals: totals, past: past, recent: recent,
      bestWindow: bestWindow(days)
    };
  }

  /** Best 3-day stretch in the next 10 days, weighted by confidence and quality. */
  function bestWindow(days) {
    var best = null;
    for (var i = 0; i + 3 <= Math.min(days.length, 10); i++) {
      var w = days.slice(i, i + 3), snow = 0, conf = 0, q = 0, qn = 0;
      w.forEach(function (d) {
        snow += d.snow || 0;
        conf += d.confidence ? { High: 1, Medium: 0.8, Low: 0.6 }[d.confidence.level] : 0.6;
        if (d.slr && d.snow > 0.5) { q += d.slr; qn++; }
      });
      var slrAvg = qn ? q / qn : null;
      var qf = slrAvg == null ? 1 : slrAvg >= 13 ? 1.15 : slrAvg >= 10 ? 1 : 0.85;
      var score = snow * (conf / 3) * qf;
      if (!best || score > best.score) best = { start: w[0].date, end: w[w.length - 1].date, snow: round(snow, 1), score: round(score, 1), slr: round(slrAvg, 1), quality: quality(slrAvg) };
    }
    return best;
  }

  // ---- current conditions -------------------------------------------------

  var WMO = { 0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Freezing fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Rain showers', 81: 'Rain showers', 82: 'Heavy showers', 85: 'Snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm, hail', 99: 'Thunderstorm, hail' };

  function seasonStart(dateStr) {
    var y = +dateStr.slice(0, 4), mo = +dateStr.slice(5, 7);
    return (mo >= 10 ? y : y - 1) + '-10-01';
  }

  /** Current weather at the resort and modeled snow since Oct 1. */
  function analyzeNow(json, fc) {
    var c = json.current || {};
    var h = json.hourly || {}, times = h.time || [];
    var nowT = c.time || (fc && fc.now) || '';
    var start = seasonStart((nowT || new Date().toISOString()).slice(0, 10));
    var season = 0, firstDate = null;
    var elevFt = json.elevation != null ? json.elevation * FT_PER_M : null, FZ = h.freezing_level_height || [];
    for (var i = 0; i < times.length; i++) {
      if (times[i] < start || (nowT && times[i] > nowT)) continue;
      var t = num(h.temperature_2m[i]), p = num(h.precipitation[i]);
      if (t == null || p == null) continue;
      if (!firstDate) firstDate = times[i].slice(0, 10);
      season += p * Math.min(snowFraction(t), levelFraction(num(FZ[i]), elevFt)) * slr(t);
    }
    var temp = num(c.temperature_2m);
    return {
      time: c.time || null, temp: round(temp, 0), feels: round(num(c.apparent_temperature), 0),
      wind: round(num(c.wind_speed_10m), 0), gust: round(num(c.wind_gusts_10m), 0), windDir: num(c.wind_direction_10m),
      sky: WMO[c.weather_code] || null,
      seasonSnow: round(season, 0), seasonFrom: firstDate, seasonStart: start,
      surface: fc ? surface(temp, fc.recent) : null
    };
  }

  /** Rough snow-surface estimate from recent snow and temperatures. */
  function surface(tNow, recent) {
    if (!recent) return null;
    var s48 = recent.snow48 || 0, maxT = recent.maxT72;
    if (tNow != null && tNow >= 38) return 'Soft / spring snow';
    if (s48 >= 4 && (maxT == null || maxT < 33)) return 'Fresh powder';
    if (s48 >= 1) return 'Packed powder with some new snow';
    if (maxT != null && maxT >= 36 && tNow != null && tNow < 32) return 'Firm, refrozen';
    return 'Packed powder / groomed';
  }

  // ---- fetch helpers (browser and Node 18+) -------------------------------

  function getJson(url, opts) {
    return fetch(url, opts).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error('HTTP ' + r.status + ' ' + t.slice(0, 200)); });
      return r.json();
    });
  }

  /** Fetch and analyze one resort's Open-Meteo data. */
  function loadResort(r) {
    return getJson(forecastUrl(r)).then(function (fj) {
      var fc = analyzeForecast(fj);
      return getJson(nowUrl(r)).then(function (nj) { return analyzeNow(nj, fc); }, function () { return null; })
        .then(function (now) { return { forecast: fc, now: now, fetchedAt: new Date().toISOString() }; });
    });
  }

  /** Geocoding search for adding a resort. */
  function searchPlaces(q) {
    var p = new URLSearchParams({ name: q, count: 8, language: 'en', format: 'json' });
    return getJson('https://geocoding-api.open-meteo.com/v1/search?' + p).then(function (j) { return j.results || []; });
  }

  return {
    MODELS: MODELS, WINDOWS: WINDOWS, FT_PER_M: FT_PER_M,
    forecastUrl: forecastUrl, nowUrl: nowUrl, analyzeForecast: analyzeForecast, analyzeNow: analyzeNow,
    loadResort: loadResort, searchPlaces: searchPlaces, getJson: getJson,
    slr: slr, snowFraction: snowFraction, levelFraction: levelFraction, quality: quality, seasonStart: seasonStart, addDays: addDays,
    bestWindow: bestWindow
  };
});
