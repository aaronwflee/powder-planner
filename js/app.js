/* Powder Planner app: routing, views and charts. Plain DOM, no build step. */
(function () {
  'use strict';

  var S = {
    base: [],        // resorts.json
    data: null,      // data/latest.json from the daily 12 PM job
    live: {},        // live Open-Meteo results fetched in this browser
    prefs: { favs: [], hidden: [], custom: [] },
    selDay: {},      // selected forecast day per resort
    refreshing: false
  };
  var PREF_KEY = 'powder-planner-prefs-v1';
  var REPO = 'https://github.com/aaronwflee/powder-planner';
  var MODEL_NAMES = {};
  Snow.MODELS.forEach(function (m) { MODEL_NAMES[m.id] = m.name; });

  // ---- prefs (this browser only) -----------------------------------------
  function loadPrefs() {
    try { var p = JSON.parse(localStorage.getItem(PREF_KEY) || 'null'); if (p) S.prefs = Object.assign(S.prefs, p); } catch (e) { /* storage blocked */ }
  }
  function savePrefs() { try { localStorage.setItem(PREF_KEY, JSON.stringify(S.prefs)); } catch (e) { /* ignore */ } }
  function isFav(id) { return S.prefs.favs.indexOf(id) >= 0; }
  function toggle(list, id) { var i = list.indexOf(id); if (i >= 0) list.splice(i, 1); else list.push(id); savePrefs(); }

  function allResorts() { return S.base.concat(S.prefs.custom); }
  function visible() { return allResorts().filter(function (r) { return S.prefs.hidden.indexOf(r.id) < 0; }); }
  function byId(id) { return allResorts().filter(function (r) { return r.id === id; })[0]; }

  /** Everything known for a resort: live data wins over the 12 PM snapshot. */
  function rec(id) {
    var snap = (S.data && S.data.resorts && S.data.resorts[id]) || {};
    var live = S.live[id] || {};
    return {
      forecast: live.forecast || snap.forecast || null,
      now: live.now || snap.now || null,
      fetchedAt: live.fetchedAt || snap.fetchedAt || null,
      isLive: !!live.forecast,
      snotel: snap.snotel || null, nws: snap.nws || null, history: snap.history || [], lifts: snap.lifts || null
    };
  }

  // ---- DOM helpers ---------------------------------------------------------
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(el, x); }); return; }
    el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
  var SVGNS = 'http://www.w3.org/2000/svg';
  function s(tag, attrs, text) {
    var el = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { if (attrs[k] != null) el.setAttribute(k, attrs[k]); });
    if (text != null) el.textContent = text;
    return el;
  }
  function tag(kind) { return h('span', { class: 'tag ' + kind, text: { obs: 'Observed', fcst: 'Forecast', est: 'Estimate' }[kind] }); }
  function safeUrl(u) { return typeof u === 'string' && /^https?:\/\//.test(u) ? u : null; }

  // ---- formatting ------------------------------------------------------------
  function inch(v) {
    if (v == null) return '—';
    if (v < 0.05) return '0"';
    return (v < 10 ? (Math.round(v * 10) / 10).toFixed(1) : Math.round(v)) + '"';
  }
  function deg(v) { return v == null ? '—' : Math.round(v) + '°'; }
  function mph(v) { return v == null ? '—' : Math.round(v) + ' mph'; }
  function ft(v) { return v == null ? '—' : Math.round(v).toLocaleString('en-US') + ' ft'; }
  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function dparts(d) { var x = new Date(d + 'T12:00:00Z'); return { dow: DOW[x.getUTCDay()], mon: MON[x.getUTCMonth()], day: x.getUTCDate() }; }
  function dshort(d) { var p = dparts(d); return p.dow + ' ' + p.mon + ' ' + p.day; }
  function drange(a, b) { var x = dparts(a), y = dparts(b); return x.mon + ' ' + x.day + '–' + (x.mon === y.mon ? '' : y.mon + ' ') + y.day; }
  function when(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    return d.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' }) + ' PT';
  }
  function conf(c) { return c ? h('span', { class: 'chip conf-' + c.level, text: c.level + ' confidence' }) : null; }

  // ---- routing ---------------------------------------------------------------
  function route() {
    var hash = (location.hash || '#trips').slice(1);
    var tab = hash.indexOf('r/') === 0 ? 'resorts' : hash.indexOf('trips') === 0 ? 'trips' : hash;
    document.querySelectorAll('.tabs a').forEach(function (a) {
      if (a.getAttribute('data-tab') === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    var v = document.getElementById('view');
    v.replaceChildren();
    if (hash.indexOf('r/') === 0) add(v, viewResort(decodeURIComponent(hash.slice(2))));
    else if (hash === 'resorts') add(v, viewResorts());
    else if (hash === 'manage') add(v, viewManage());
    else add(v, viewTrips(hash.indexOf('trips/') === 0 ? hash.slice(6).split('/') : null));
    drawCharts();
    renderStamp();
  }

  // ---- Trip finder -----------------------------------------------------------
  function viewTrips(range) {
    var rows = visible().map(function (r) { return { r: r, d: rec(r.id) }; })
      .filter(function (x) { return x.d.forecast && x.d.forecast.bestWindow; })
      .sort(function (a, b) { return b.d.forecast.bestWindow.score - a.d.forecast.bestWindow.score || (isFav(b.r.id) - isFav(a.r.id)); });
    var out = [];
    var top = rows[0];
    var head = h('section', null, h('h1', { text: 'Where to ski' }));
    if (!rows.length) {
      add(head, h('p', { class: 'lede muted', text: S.refreshing ? 'Fetching forecasts…' : 'No forecasts yet. Tap Refresh to fetch them now.' }));
      out.push(head);
      return out;
    }
    var bw = top.d.forecast.bestWindow;
    add(head, h('p', { class: 'lede' }, bw.snow >= 1
      ? ['Best bet: ', h('b', { text: top.r.name }), ', about ' + inch(bw.snow) + ' forecast ' + drange(bw.start, bw.end) + (bw.quality ? ' (' + bw.quality.toLowerCase() + ')' : '') + '.']
      : 'No resort on your list has a real storm in the next 10 days.'));
    out.push(head);
    out.push(rangePanel(rows, range));

    // Storm days: any resort with 6"+ on one day in the next 7.
    var storms = [];
    rows.forEach(function (x) {
      x.d.forecast.days.slice(0, 7).forEach(function (d) { if (d.snow >= 6) storms.push({ r: x.r, d: d }); });
    });
    storms.sort(function (a, b) { return a.d.date < b.d.date ? -1 : a.d.date > b.d.date ? 1 : b.d.snow - a.d.snow; });

    var rank = h('ol', { class: 'rank' });
    rows.forEach(function (x, i) {
      var w = x.d.forecast.bestWindow, t = x.d.forecast.totals;
      var c = confForRange(x.d.forecast.days, w.start, w.end);
      add(rank, h('li', null,
        h('span', { class: 'pos num', text: i + 1 }),
        h('a', { class: 'name', href: '#r/' + encodeURIComponent(x.r.id) }, (isFav(x.r.id) ? '★ ' : '') + x.r.name),
        h('span', { class: 'amt num', text: inch(w.snow) }),
        h('div', { class: 'meta' },
          h('span', { text: 'Best 3 days: ' + drange(w.start, w.end) }),
          w.quality ? h('span', { class: 'chip', text: w.quality }) : null,
          c ? conf(c) : null,
          h('span', { class: 'num', text: 'Next 7 days ' + inch(t[2] && t[2].snow) + ' · 15 days ' + inch(t[4] && t[4].snow) })),
        h('div', { class: 'bars', 'data-spark': x.r.id })));
    });
    out.push(h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', { text: 'Best 3-day windows, next 10 days' }), tag('fcst')),
      rank,
      h('p', { class: 'note', text: 'Ranked by forecast snow, discounted when the models disagree and boosted for lighter, colder snow. Bars show the next 15 days.' })));

    var stormBox = h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', { text: 'Storm days this week' }), tag('fcst')));
    if (!storms.length) add(stormBox, h('p', { class: 'muted', text: 'No resort on your list shows 6" or more in a single day over the next 7 days.' }));
    else {
      var tb = h('tbody');
      storms.slice(0, 12).forEach(function (x) {
        add(tb, h('tr', null,
          h('td', null, h('a', { href: '#r/' + encodeURIComponent(x.r.id), text: x.r.name })),
          h('td', { text: dshort(x.d.date) }),
          h('td', { class: 'snow', text: inch(x.d.snow) }),
          h('td', { text: inch(x.d.min) + '–' + inch(x.d.max) }),
          h('td', { text: x.d.quality || '—' })));
      });
      add(stormBox, h('div', { class: 'scroll' }, h('table', null,
        h('thead', null, h('tr', null, ['Resort', 'Day', 'Snow', 'Model range', 'Snow type'].map(function (t) { return h('th', { text: t }); }))), tb)));
    }
    out.push(stormBox);
    return out;
  }

  // ---- Date-range search -------------------------------------------------------
  var RANGE_KEY = 'powder-planner-range-v1';
  function todayPT() { return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }); }
  function addDays(d, n) { var x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  function forecastSpan(rows) {
    var last = null;
    rows.forEach(function (x) { var ds = x.d.forecast.days; var l = ds[ds.length - 1].date; if (!last || l > last) last = l; });
    return { min: todayPT(), max: last };
  }
  function defaultRange(span) {
    try { var saved = JSON.parse(localStorage.getItem(RANGE_KEY) || 'null'); if (saved && saved[0] >= span.min && saved[0] <= span.max) return saved; } catch (e) { /* storage blocked */ }
    // Next Friday through Sunday (this weekend if it hasn't passed).
    var t = span.min, dow = new Date(t + 'T12:00:00Z').getUTCDay();
    var fri = dow === 6 ? t : dow === 0 ? t : addDays(t, (5 - dow + 7) % 7);
    var sun = dow === 0 ? t : addDays(fri, dow === 6 ? 1 : 2);
    return [fri, sun];
  }

  /** Sums the forecast for one resort over [a, b]. */
  function rangeSum(x, a, b) {
    var f = x.d.forecast, days = f.days.filter(function (d) { return d.date >= a && d.date <= b; });
    if (!days.length) return null;
    var snow = 0, swe = 0, models = {}, rain = 0, big = days[0];
    days.forEach(function (d) {
      snow += d.snow || 0; swe += d.swe || 0; rain += d.rain || 0;
      if ((d.snow || 0) > (big.snow || 0)) big = d;
      Object.keys(d.models || {}).forEach(function (m) { models[m] = (models[m] || 0) + (d.models[m] || 0); });
    });
    var mv = Object.keys(models).map(function (m) { return models[m]; });
    var nws = null, nd = x.d.nws ? x.d.nws.days.filter(function (d) { return d.date >= a && d.date <= b; }) : [];
    var want = Math.round((new Date(b) - new Date(a)) / 864e5) + 1;
    if (nd.length === want) nws = nd.reduce(function (s2, d) { return s2 + d.snow; }, 0);
    return {
      snow: snow, swe: swe, rain: rain, days: days, covered: days.length, want: want,
      min: mv.length ? Math.min.apply(null, mv) : null, max: mv.length ? Math.max.apply(null, mv) : null,
      quality: snow >= 1 ? big.quality : null, best: snow >= 1 ? big : null,
      confidence: confForRange(f.days, a, b), nws: nws
    };
  }

  function rangePanel(rows, range) {
    var span = forecastSpan(rows);
    var r = range && /^\d{4}-\d{2}-\d{2}$/.test(range[0]) && /^\d{4}-\d{2}-\d{2}$/.test(range[1] || '') ? range.slice(0, 2) : defaultRange(span);
    if (r[1] < r[0]) r = [r[1], r[0]];
    var from = h('input', { type: 'date', id: 'rg-from', value: r[0], min: span.min, max: span.max, 'aria-label': 'First ski day' });
    var to = h('input', { type: 'date', id: 'rg-to', value: r[1], min: span.min, max: span.max, 'aria-label': 'Last ski day' });
    function go(e) {
      if (e) e.preventDefault();
      var a = from.value, b = to.value || a;
      if (!a) return;
      if (b < a) { var t = a; a = b; b = t; }
      try { localStorage.setItem(RANGE_KEY, JSON.stringify([a, b])); } catch (err) { /* ignore */ }
      location.hash = 'trips/' + a + '/' + b;
    }
    var form = h('form', { class: 'rangeform', onsubmit: go },
      h('label', null, h('span', { class: 'small muted', text: 'From' }), from),
      h('label', null, h('span', { class: 'small muted', text: 'To' }), to),
      h('button', { class: 'btn', type: 'submit', text: 'Search' }));

    var box = h('section', { class: 'panel', id: 'range' },
      h('div', { class: 'panel-head' }, h('h2', { text: 'Search your dates' }), tag('fcst')), form);

    if (r[0] > span.max) {
      add(box, h('p', { class: 'muted', text: 'Those dates are past the end of the forecast (' + dshort(span.max) + '). Pick dates on or before then.' }));
      return box;
    }
    var res = rows.map(function (x) { return { x: x, s: rangeSum(x, r[0], r[1]) }; })
      .filter(function (y) { return y.s; })
      .sort(function (a, b) { return b.s.snow - a.s.snow || (isFav(b.x.r.id) - isFav(a.x.r.id)); });
    var want = Math.round((new Date(r[1]) - new Date(r[0])) / 864e5) + 1;
    var lead = Math.round((new Date(r[0]) - new Date(span.min)) / 864e5);
    add(box, h('p', { class: 'small' }, h('b', { text: dshort(r[0]) + (r[1] !== r[0] ? ' to ' + dshort(r[1]) : '') }),
      ' · ' + want + (want === 1 ? ' day' : ' days') + (r[1] > span.max ? '. The forecast only runs to ' + dshort(span.max) + ', so later days aren\'t counted.' : '.')
      + (lead >= 7 ? ' More than a week out, so treat these as a rough guide.' : '')));
    if (!res.length) { add(box, h('p', { class: 'muted', text: 'No forecasts cover those dates.' })); return box; }

    var tb = h('tbody');
    res.forEach(function (y) {
      var x = y.x, sm = y.s, l = x.d.lifts;
      add(tb, h('tr', null,
        h('td', null, h('a', { href: '#r/' + encodeURIComponent(x.r.id), text: (isFav(x.r.id) ? '★ ' : '') + x.r.name })),
        h('td', { class: 'snow', text: inch(sm.snow) }),
        h('td', { class: 'num', text: sm.min == null ? '—' : inch(sm.min) + '–' + inch(sm.max) }),
        x.d.nws ? h('td', { class: 'num', text: sm.nws == null ? '—' : inch(sm.nws) }) : h('td', { class: 'muted', text: '—' }),
        h('td', { text: sm.best ? dshort(sm.best.date) + ' ' + inch(sm.best.snow) : '—' }),
        h('td', { text: sm.quality || '—' }),
        h('td', null, sm.confidence ? conf(sm.confidence) : h('span', { class: 'muted', text: '—' })),
        h('td', { class: 'num', text: l && l.available ? l.summary.liftsOpen + '/' + l.summary.liftsTotal : '—' })));
    });
    add(box, h('div', { class: 'scroll' }, h('table', null,
      h('thead', null, h('tr', null, ['Resort', 'Snow', 'Model range', 'NOAA', 'Biggest day', 'Snow type', 'Confidence', 'Lifts open now'].map(function (t) { return h('th', { text: t }); }))), tb)));
    add(box, h('p', { class: 'note', text: 'Snow is the blended forecast added up over your dates. Model range is the lowest and highest single-model total. NOAA shows only when its forecast covers every day. Lift counts are today\'s, not a forecast. Share this page to share these dates.' }));
    return box;
  }

  function confForRange(days, a, b) {
    var order = { High: 3, Medium: 2, Low: 1 }, worst = null;
    days.forEach(function (d) {
      if (d.date < a || d.date > b || !d.confidence || (d.snow || 0) < 1) return;
      if (!worst || order[d.confidence.level] < order[worst.level]) worst = d.confidence;
    });
    return worst;
  }

  // ---- Resorts grid ----------------------------------------------------------
  function viewResorts() {
    var list = visible().slice().sort(function (a, b) {
      var fa = isFav(a.id), fb = isFav(b.id);
      if (fa !== fb) return fb - fa;
      var ta = rec(a.id).forecast, tb = rec(b.id).forecast;
      return ((tb && tb.totals[2].snow) || 0) - ((ta && ta.totals[2].snow) || 0);
    });
    var cards = h('div', { class: 'cards' });
    list.forEach(function (r) { add(cards, card(r)); });
    return [h('section', null, h('h1', { text: 'Resorts' }),
      h('p', { class: 'lede muted', text: 'Favorites first, then by snow forecast for the next 7 days. Tap a resort for its full report.' })), cards];
  }

  function starBtn(r) {
    return h('button', {
      class: 'star', type: 'button', 'aria-pressed': isFav(r.id) ? 'true' : 'false', 'aria-label': 'Favorite ' + r.name, text: isFav(r.id) ? '★' : '☆',
      onclick: function (e) { e.preventDefault(); toggle(S.prefs.favs, r.id); route(); }
    });
  }

  function card(r) {
    var d = rec(r.id), f = d.forecast, n = d.now, sn = d.snotel;
    return h('article', { class: 'card' },
      h('div', { class: 'card-head' },
        h('div', null, h('a', { class: 'card-title', href: '#r/' + encodeURIComponent(r.id), text: r.name }),
          h('div', { class: 'small muted', text: r.state + (n ? ' · ' + deg(n.temp) + ', ' + (n.sky || '') : '') })),
        starBtn(r)),
      h('div', { class: 'stats' },
        stat('Past 72 h', f ? inch(f.past.h72) : '—', sn ? 'SNOTEL ' + inch(sn.new72) : 'model est.'),
        stat('Next 3 days', f ? inch(f.totals[0].snow) : '—', f && f.totals[0].confidence ? f.totals[0].confidence.level + ' conf.' : ''),
        stat('Next 7 days', f ? inch(f.totals[2].snow) : '—', f && f.totals[4] ? '15 d: ' + inch(f.totals[4].snow) : '')),
      h('div', { class: 'stats' },
        stat('Snow depth', sn ? inch(sn.depthIn) : '—', sn ? 'SNOTEL' : 'no station'),
        stat('Snowpack', sn && sn.pctMedian != null ? sn.pctMedian + '%' : '—', 'of median'),
        stat('Season', n ? inch(n.seasonSnow) : '—', 'model est.')),
      d.lifts && d.lifts.available ? h('div', { class: 'small muted liftline', text: 'Lifts ' + d.lifts.summary.liftsOpen + '/' + d.lifts.summary.liftsTotal + ' open · runs ' + d.lifts.summary.runsOpen + '/' + d.lifts.summary.runsTotal }) : null,
      h('div', { 'data-spark': r.id }));
  }
  function stat(k, v, sub) { return h('div', { class: 'stat' }, h('div', { class: 'k', text: k }), h('div', { class: 'v', text: v }), h('div', { class: 's', text: sub || '' })); }

  // ---- Resort detail -----------------------------------------------------------
  function viewResort(id) {
    var r = byId(id);
    if (!r) return h('div', { class: 'empty' }, 'That resort isn\'t on your list. ', h('a', { href: '#manage', text: 'Add it' }));
    var d = rec(id), f = d.forecast, n = d.now, sn = d.snotel;
    var out = [];

    var links = h('div', { class: 'links' });
    if (safeUrl(r.report)) add(links, h('a', { class: 'ghost', href: r.report, target: '_blank', rel: 'noopener', text: 'Resort report' + (r.reportThirdParty ? ' (third-party)' : '') + ' ↗' }));
    if (safeUrl(r.lifts)) add(links, h('a', { class: 'ghost', href: r.lifts, target: '_blank', rel: 'noopener', text: 'Lift status ↗' }));
    if (safeUrl(r.cams)) add(links, h('a', { class: 'ghost', href: r.cams, target: '_blank', rel: 'noopener', text: 'Webcams' + (r.camsThirdParty ? ' (third-party)' : '') + ' ↗' }));

    out.push(h('section', null,
      h('div', { class: 'hero-row' },
        h('div', null, h('h1', { text: r.name }),
          h('p', { class: 'muted small', text: r.state + ' · forecasts at ' + ft(r.elevFt) + (r.baseFt ? ' (base ' + ft(r.baseFt) + ', summit ' + ft(r.summitFt) + ')' : '') })),
        starBtn(r)),
      f ? h('p', { class: 'lede', text: summary(r, d) }) : h('p', { class: 'lede muted', text: 'No forecast loaded yet. Tap Refresh.' }),
      links));

    // Now
    out.push(h('div', { class: 'grid2' },
      h('section', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h2', { text: 'Right now' }), tag('fcst')),
        n ? h('div', { class: 'big-stats' },
          stat('Temperature', deg(n.temp), 'feels ' + deg(n.feels)),
          stat('Wind', mph(n.wind), 'gusts ' + mph(n.gust)),
          stat('Sky', n.sky || '—', ''),
          h('div', { class: 'stat' }, h('div', { class: 'k' }, 'Snow surface', tag('est')), h('div', { class: 'v', style: 'font-size:20px', text: n.surface || '—' })))
          : h('p', { class: 'muted', text: 'Not loaded.' }),
        h('p', { class: 'note', text: 'Model weather at ' + ft(r.elevFt) + ', not a resort reading. Snow surface is guessed from recent snow and temperatures.' })),
      liftPanel(r, d, links)));

    // Recent snow and snowpack
    var recent = h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', { text: 'Recent snow & snowpack' })));
    var tb = h('tbody');
    function row(label, est, obs) { add(tb, h('tr', null, h('td', { text: label }), h('td', { text: est }), h('td', { text: obs }))); }
    row('Past 24 hours', f ? inch(f.past.h24) : '—', sn ? inch(sn.new24) : '—');
    row('Past 72 hours', f ? inch(f.past.h72) : '—', sn ? inch(sn.new72) : '—');
    row('Past 7 days', f ? inch(f.past.d7) : '—', sn ? inch(sn.new7d) : '—');
    row('Season to date', n ? inch(n.seasonSnow) : '—', sn ? inch(sn.newSeason) : '—');
    row('Snow depth', '—', sn ? inch(sn.depthIn) : '—');
    row('Snow water equivalent', '—', sn ? inch(sn.sweIn) + (sn.sweMedianIn != null ? ' (median ' + inch(sn.sweMedianIn) + ')' : '') : '—');
    row('Snowpack vs. median', '—', sn && sn.pctMedian != null ? sn.pctMedian + '%' : '—');
    add(recent, h('div', { class: 'scroll' }, h('table', null,
      h('thead', null, h('tr', null, h('th', { text: '' }), h('th', null, 'Models', tag('est')), h('th', null, 'SNOTEL', tag('obs')))), tb)));
    add(recent, h('p', { class: 'note', text: sn
      ? 'SNOTEL: ' + sn.station + ' (' + ft(sn.elevFt) + (sn.km != null ? ', ' + sn.km + ' km away' : '') + '), reading of ' + (sn.date || '—') + '. New snow there is the sum of daily depth gains, which runs low because snow settles. Resort-reported base depths are on the resort\'s own report.'
      : 'No SNOTEL station within 40 km, or the daily job hasn\'t run yet. Model numbers are estimates of new snow at ' + ft(r.elevFt) + '.' }));
    if (sn && sn.sweSeries && sn.sweSeries.length > 3) add(recent, h('div', { 'data-swe': r.id }));
    out.push(recent);

    if (!f) return out;

    // 15-day forecast chart and selected-day detail
    var chartPanel = h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', { text: '15-day snow forecast' }), tag('fcst')),
      h('div', { 'data-fc': r.id }),
      h('div', { class: 'legend' }, h('span', null, h('i', { style: 'background:var(--snow-day)' }), 'Day, 6 AM–6 PM'), h('span', null, h('i', { style: 'background:var(--snow-night)' }), 'Overnight, 6 PM–6 AM'), h('span', { text: 'Tap a day for details' })),
      h('div', { class: 'daybox', id: 'daybox' }));
    out.push(chartPanel);

    // Cumulative totals by model
    var models = f.models.map(function (m) { return m.id; });
    var thead = h('tr', null, h('th', { text: 'Next' }), h('th', { text: 'Blend' }), models.map(function (m) { return h('th', { text: MODEL_NAMES[m] || m }); }),
      d.nws ? h('th', { text: 'NOAA' }) : null, h('th', { text: 'Confidence' }));
    var tbody = h('tbody');
    var nwsDays = d.nws ? d.nws.days.filter(function (x) { return x.date >= f.now.slice(0, 10); }) : [];
    f.totals.forEach(function (t) {
      var nwsSum = null;
      if (nwsDays.length >= t.days) nwsSum = nwsDays.slice(0, t.days).reduce(function (a, x) { return a + x.snow; }, 0);
      add(tbody, h('tr', null, h('td', { text: t.days + ' days' }), h('td', { class: 'snow', text: inch(t.snow) }),
        models.map(function (m) { return h('td', { text: t.models[m] == null ? '—' : inch(t.models[m]) }); }),
        d.nws ? h('td', { text: nwsSum == null ? '—' : inch(nwsSum) }) : null,
        h('td', null, conf(t.confidence))));
    });
    out.push(h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', { text: 'Snow totals by model' }), tag('fcst')),
      h('div', { class: 'scroll' }, h('table', null, h('thead', null, thead), tbody)),
      h('p', { class: 'note', text: 'Totals count from now. A dash means that model doesn\'t run that far ahead. Blend averages the models that do. NOAA is the National Weather Service gridded forecast (about 7 days), saved by the 12 PM job.' })));

    // Daily table
    var dt = h('tbody');
    f.days.forEach(function (x) {
      var nw = nwsDays.filter(function (y) { return y.date === x.date; })[0];
      add(dt, h('tr', { 'data-date': x.date, class: S.selDay[id] === x.date ? 'sel' : null },
        h('td', { text: dshort(x.date) }),
        h('td', { text: inch(x.day) }), h('td', { text: inch(x.night) }),
        h('td', { class: 'snow', text: inch(x.snow) }), h('td', { text: x.n > 1 ? inch(x.min) + '–' + inch(x.max) : '—' }),
        d.nws ? h('td', { text: nw ? inch(nw.snow) : '—' }) : null,
        h('td', { text: deg(x.tMax) + ' / ' + deg(x.tMin) }),
        h('td', { text: (x.wind == null ? '—' : Math.round(x.wind)) + ' / ' + (x.gust == null ? '—' : Math.round(x.gust)) }),
        h('td', { text: freezing(x, r) }),
        h('td', { text: x.quality ? x.quality + ' (' + x.slr + ':1)' : '—' }),
        h('td', { text: x.confidence ? x.confidence.level + ' · ' + x.n + ' models' : '—' })));
    });
    out.push(h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', { text: 'Day by day' }), tag('fcst')),
      h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null,
        ['Day', 'Day snow', 'Overnight', '24 h total', 'Model range'].concat(d.nws ? ['NOAA'] : [], ['High / low', 'Wind / gust mph', 'Freezing level', 'Snow type (ratio)', 'Confidence'])
          .map(function (t) { return h('th', { text: t }); }))), dt)),
      h('p', { class: 'note', text: 'Snow type and ratio are estimates from temperature: a 15:1 ratio is dry, light powder (about 67 kg/m³); 8:1 is dense, heavy snow. Overnight runs into the next morning.' })));

    // Forecast trend and scorecard
    out.push(trendPanel(r, d));
    out.push(scorePanel(r, d));

    out.push(h('section', { class: 'panel' }, h('h2', { text: 'How these numbers are made' }),
      h('p', { class: 'note', text: 'Forecasts come from Open-Meteo for five global models (ECMWF, GFS, GEM, JMA, ICON) run at this resort\'s mid-mountain elevation, not the nearest town. Snowfall is recomputed from each model\'s precipitation: it counts as snow only when both the air temperature and the model\'s snow level (about 1,000 ft below its freezing level) allow it, with a temperature-based snow-to-liquid ratio, so cold storms come out deeper and fluffier than a flat 10:1. Confidence drops as the models spread apart and as the forecast reaches further out. Observed snowpack is from USDA NRCS SNOTEL; NOAA forecasts from the National Weather Service. The 12 PM job saves a snapshot daily; Refresh pulls the latest models into this browser.' })));
    return out;
  }

  var DIFF = [['beginner', 'Beginner', 'diff-green'], ['intermediate', 'Intermediate', 'diff-blue'], ['advanced', 'Advanced', 'diff-black'], ['expert', 'Expert', 'diff-dbl'], ['park', 'Terrain park', 'diff-park'], ['other', 'Other', 'diff-other']];
  var STATUS_TXT = { open: 'Open', closed: 'Closed', hold: 'On hold', scheduled: 'Scheduled' };

  function liftPanel(r, d, links) {
    var L = d.lifts;
    var box = h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', { text: 'Lifts & terrain' }), L && L.available ? tag('obs') : null));
    if (!L || !L.available) {
      add(box, h('p', { class: 'muted', text: (L && L.reason ? L.reason + ' ' : 'Lift status isn\'t pulled for this resort. ') + 'The resort\'s own report has it.' }));
      add(box, links.cloneNode(true));
      return box;
    }
    var sm = L.summary;
    add(box, h('div', { class: 'big-stats' },
      stat('Lifts open', sm.liftsOpen + ' / ' + sm.liftsTotal, ''),
      stat('Runs open', sm.runsOpen + ' / ' + sm.runsTotal, sm.runsTotal ? Math.round(100 * sm.runsOpen / sm.runsTotal) + '% of runs' : '')));
    var bars = h('div', { class: 'diffbars' });
    DIFF.forEach(function (x) {
      var b = sm.byDifficulty[x[0]]; if (!b || !b.total) return;
      add(bars, h('div', { class: 'diffrow' },
        h('span', { class: 'diffname' }, h('i', { class: 'dot ' + x[2] }), x[1]),
        h('span', { class: 'diffbar' }, h('span', { style: 'width:' + Math.round(100 * b.open / b.total) + '%' })),
        h('span', { class: 'diffnum', text: b.open + ' / ' + b.total })));
    });
    add(box, bars);
    var liftList = h('ul', { class: 'statuslist' });
    L.lifts.slice().sort(function (a, b) { return (a.status !== 'open') - (b.status !== 'open'); }).forEach(function (l) {
      add(liftList, h('li', null, h('span', { text: l.name }), h('span', { class: 'chip st-' + l.status, text: STATUS_TXT[l.status] || l.status })));
    });
    add(box, h('details', { class: 'more' }, h('summary', { text: 'All lifts (' + L.lifts.length + ')' }), liftList));
    var runBox = h('div');
    DIFF.forEach(function (x) {
      var runs = L.trails.filter(function (t) { return t.difficulty === x[0]; });
      if (!runs.length) return;
      var ul = h('ul', { class: 'statuslist' });
      runs.sort(function (a, b) { return (a.status !== 'open') - (b.status !== 'open') || (a.name < b.name ? -1 : 1); }).forEach(function (t) {
        add(ul, h('li', null, h('span', { text: t.name + (t.groomed && t.status === 'open' ? ' · groomed' : '') }), h('span', { class: 'chip st-' + t.status, text: STATUS_TXT[t.status] || t.status })));
      });
      add(runBox, h('h3', { class: 'listhead' }, h('i', { class: 'dot ' + x[2] }), x[1]), ul);
    });
    add(box, h('details', { class: 'more' }, h('summary', { text: 'All runs (' + L.trails.length + ')' }), runBox));
    add(box, h('p', { class: 'note', text: 'From ' + L.source + ', read ' + when(L.fetchedAt) + '. Refreshed hourly from about 7 AM to 5 PM Pacific. Difficulty is grouped into five levels, so a resort\'s own ratings may differ slightly.' }));
    add(box, links.cloneNode(true));
    return box;
  }

  function freezing(x, r) {
    if (x.frzMinFt == null) return '—';
    var lvl = x.frzMinFt;
    var tagTxt = r.baseFt && lvl < r.baseFt ? ' · below base' : r.summitFt && lvl < r.summitFt ? ' · mid-mountain' : '';
    return ft(lvl) + tagTxt;
  }

  function summary(r, d) {
    var f = d.forecast, t3 = f.totals[0], t7 = f.totals[2], bw = f.bestWindow;
    var parts = [];
    if (t7 && t7.snow != null && t7.snow >= 1) parts.push('About ' + inch(t7.snow) + ' forecast over the next 7 days (models range ' + inch(t7.min) + '–' + inch(t7.max) + ').');
    else parts.push('Little or no snow in the next 7 days.');
    if (bw && bw.snow >= 3) parts.push('Best window: ' + drange(bw.start, bw.end) + '.');
    if (t3 && t3.snow >= 1 && t3.confidence) parts.push(t3.confidence.level + ' confidence for the next 3 days.');
    return parts.join(' ');
  }

  function trendPanel(r, d) {
    var box = h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', { text: 'How the forecast has changed' }), tag('fcst')));
    var hist = d.history || [];
    if (hist.length < 2) {
      add(box, h('p', { class: 'muted', text: 'This builds up from the daily 12 PM snapshots. Check back after a couple of days.' }));
      return box;
    }
    var today = d.forecast.now.slice(0, 10), end = Snow.addDays(today, 6);
    var tb = h('tbody');
    hist.slice().reverse().forEach(function (run) {
      var sum = 0, cov = 0;
      run.days.forEach(function (p) { if (p[0] >= today && p[0] <= end && p[1] != null) { sum += p[1]; cov++; } });
      var tot = {}; run.totals.forEach(function (p) { tot[p[0]] = p[1]; });
      add(tb, h('tr', null, h('td', { text: dshort(run.laDate) }), h('td', { class: 'snow', text: cov ? inch(sum) + (cov < 7 ? ' (' + cov + ' of 7 days)' : '') : '—' }),
        h('td', { text: inch(tot[3]) }), h('td', { text: inch(tot[7]) }), h('td', { text: inch(tot[15]) })));
    });
    add(box, h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null,
      h('th', { text: '12 PM run' }), h('th', { text: drange(today, end) }), h('th', { text: '3 d from run' }), h('th', { text: '7 d from run' }), h('th', { text: '15 d from run' }))), tb)));
    add(box, h('p', { class: 'note', text: 'The second column holds the same dates fixed, so you can see whether this week\'s storm is growing or shrinking from run to run.' }));
    return box;
  }

  /**
   * Forecast scorecard: what the 12 PM run said one and three days ahead,
   * against what the SNOTEL station measured that day.
   */
  function scorePanel(r, d) {
    var box = h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', { text: 'Forecast scorecard' }), tag('obs')));
    var sn = d.snotel, hist = d.history || [];
    if (!sn || !sn.daily) {
      add(box, h('p', { class: 'muted', text: sn ? 'Builds up from the daily 12 PM runs once measured snow is saved.' : 'No SNOTEL station near this resort, so there is no measured snow to score against.' }));
      return box;
    }
    var runs = {}; hist.forEach(function (run) { runs[run.laDate] = run; });
    function fc(day, lead) {
      var run = runs[Snow.addDays(day, -lead)];
      if (!run) return null;
      var p = run.days.filter(function (x) { return x[0] === day; })[0];
      return p ? { snow: p[1], swe: p.length > 2 ? p[2] : null } : null;
    }
    var rows = [], fSwe = 0, oSwe = 0, fSnow = 0, oDepth = 0, n = 0;
    sn.daily.slice(-14).forEach(function (o) {
      var f1 = fc(o.date, 1), f3 = fc(o.date, 3);
      if (!f1 && !f3) return;
      rows.push({ o: o, f1: f1, f3: f3 });
      if (f1 && f1.swe != null && o.swe != null) { fSwe += f1.swe; oSwe += Math.max(0, o.swe); fSnow += f1.snow || 0; oDepth += Math.max(0, o.depth || 0); n++; }
    });
    if (!rows.length) {
      add(box, h('p', { class: 'muted', text: 'Each day\'s forecast gets scored the day after it, so this fills in over the next few days.' }));
      return box;
    }
    if (n >= 3 && (fSwe + oSwe) >= 0.3) {
      var ratio = oSwe > 0.05 ? fSwe / oSwe : null;
      var verdict = ratio == null ? 'Forecast ' + inch(fSnow) + ' of snow on days when the station measured almost none.'
        : ratio > 1.25 ? 'Running high: day-ahead forecasts had about ' + Math.round((ratio - 1) * 100) + '% more snow water than measured.'
        : ratio < 0.8 ? 'Running low: day-ahead forecasts had about ' + Math.round((1 - ratio) * 100) + '% less snow water than measured.'
        : 'On target: day-ahead forecasts were within about 20% of measured snow water.';
      add(box, h('p', { class: 'lede', text: verdict + ' (' + n + ' days)' }));
    }
    var tb = h('tbody');
    rows.slice().reverse().forEach(function (x) {
      function cell(f) { return h('td', { text: f ? inch(f.snow) + (f.swe != null ? ' (' + f.swe.toFixed(2) + ')' : '') : '—' }); }
      add(tb, h('tr', null, h('td', { text: dshort(x.o.date) }), cell(x.f1), cell(x.f3),
        h('td', { class: 'snow', text: x.o.depth == null ? '—' : inch(Math.max(0, x.o.depth)) + (x.o.swe != null ? ' (' + Math.max(0, x.o.swe).toFixed(2) + ')' : '') })));
    });
    add(box, h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null,
      h('th', { text: 'Day' }), h('th', { text: 'Forecast 1 day ahead' }), h('th', { text: 'Forecast 3 days ahead' }), h('th', { text: 'Measured' }))), tb)));
    add(box, h('p', { class: 'note', text: 'Snow in inches, with snow water in parentheses. Measured is the change at SNOTEL ' + sn.station + ' (' + ft(sn.elevFt) + '), which reads low on snow depth because new snow settles, so the verdict compares snow water. The station sits at a different spot and height from the forecast point, so expect some gap even when the forecast is right.' }));
    return box;
  }

  // ---- Manage ----------------------------------------------------------------
  function viewManage() {
    var list = h('ul', { class: 'list' });
    allResorts().forEach(function (r) {
      var hidden = S.prefs.hidden.indexOf(r.id) >= 0, custom = S.prefs.custom.some(function (c) { return c.id === r.id; });
      add(list, h('li', null,
        h('div', { class: 'nm' }, h('div', { style: hidden ? 'opacity:.55' : null }, h('b', { text: r.name }), ' ', h('span', { class: 'muted small', text: r.state + (custom ? ' · added by you' : '') }))),
        h('div', { class: 'acts' }, starBtn(r),
          h('button', { class: 'ghost', type: 'button', text: hidden ? 'Show' : 'Hide', onclick: function () { toggle(S.prefs.hidden, r.id); route(); } }),
          custom ? h('button', { class: 'ghost danger', type: 'button', text: 'Remove', onclick: function () {
            S.prefs.custom = S.prefs.custom.filter(function (c) { return c.id !== r.id; });
            S.prefs.favs = S.prefs.favs.filter(function (x) { return x !== r.id; });
            delete S.live[r.id]; savePrefs(); route();
          } }) : null)));
    });

    var q = h('input', { type: 'text', id: 'q', placeholder: 'Resort or town, e.g. Crystal Mountain', autocomplete: 'off' });
    var results = h('ul', { class: 'results' });
    var form = h('div', { id: 'addform' });
    function pick(p) {
      form.replaceChildren();
      var name = h('input', { type: 'text', id: 'nm', value: p.name });
      var elev = h('input', { type: 'number', id: 'el', inputmode: 'numeric', value: Math.round((p.elevation || 0) * Snow.FT_PER_M + 1500) });
      var report = h('input', { type: 'text', id: 'rp', placeholder: 'https://… (optional)' });
      add(form, h('form', { class: 'add', onsubmit: function (e) {
        e.preventDefault();
        var id = 'c-' + name.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Math.round(Math.abs(p.latitude * 100));
        var r = { id: id, name: name.value.trim() || p.name, state: p.admin1 || p.country || '', lat: p.latitude, lon: p.longitude, elevFt: +elev.value || 8000 };
        if (safeUrl(report.value.trim())) r.report = report.value.trim();
        S.prefs.custom = S.prefs.custom.filter(function (c) { return c.id !== id; }).concat([r]);
        savePrefs(); fetchLive([r]); location.hash = '#r/' + encodeURIComponent(id);
      } },
        h('div', { class: 'field' }, h('label', { for: 'nm', text: 'Name' }), name),
        h('div', { class: 'field' }, h('label', { for: 'el', text: 'Forecast elevation (ft)' }), elev,
          h('span', { class: 'small muted', text: 'Use the mountain\'s mid-to-upper elevation. The place search gives ' + ft((p.elevation || 0) * Snow.FT_PER_M) + ' for this spot.' })),
        h('div', { class: 'field' }, h('label', { for: 'rp', text: 'Resort report link' }), report),
        h('div', null, h('button', { class: 'ghost', type: 'submit', text: 'Add ' + p.name }))));
    }
    var timer;
    q.addEventListener('input', function () {
      clearTimeout(timer);
      var v = q.value.trim();
      if (v.length < 3) { results.replaceChildren(); return; }
      timer = setTimeout(function () {
        Snow.searchPlaces(v).then(function (list) {
          results.replaceChildren();
          if (!list.length) add(results, h('li', { class: 'muted small', text: 'No places found.' }));
          list.forEach(function (p) {
            add(results, h('li', null, h('button', { class: 'ghost', type: 'button', onclick: function () { pick(p); },
              text: p.name + ', ' + [p.admin1, p.country_code].filter(Boolean).join(', ') + ' · ' + ft((p.elevation || 0) * Snow.FT_PER_M) })));
          });
        }, function () { results.replaceChildren(h('li', { class: 'err small', text: 'Place search failed. Try again.' })); });
      }, 350);
    });

    return [h('section', null, h('h1', { text: 'Manage resorts' }),
      h('p', { class: 'lede muted', text: 'Favorites, hidden resorts and resorts you add are saved in this browser.' })),
      h('div', { class: 'grid2' },
        h('section', { class: 'panel' }, h('h2', { text: 'Your resorts' }), list),
        h('section', { class: 'panel' }, h('h2', { text: 'Add a resort' }),
          h('div', { class: 'field' }, h('label', { for: 'q', text: 'Search' }), q), results, form,
          h('p', { class: 'note', text: 'Added resorts get live model forecasts. SNOTEL, NOAA and forecast history need the resort in resorts.json in the repo, which the 12 PM job reads.' })))];
  }

  // ---- charts ----------------------------------------------------------------
  function drawCharts() {
    document.querySelectorAll('[data-spark]').forEach(function (el) { spark(el, rec(el.getAttribute('data-spark')).forecast); });
    document.querySelectorAll('[data-fc]').forEach(function (el) { fcChart(el, el.getAttribute('data-fc')); });
    document.querySelectorAll('[data-swe]').forEach(function (el) { sweChart(el, rec(el.getAttribute('data-swe')).snotel); });
  }

  function spark(el, f) {
    el.replaceChildren();
    if (!f) return;
    var W = Math.max(200, el.clientWidth || 280), H = 38, days = f.days, n = days.length;
    var max = Math.max(6, Math.max.apply(null, days.map(function (d) { return d.snow || 0; })));
    var bw = W / n;
    var svg = s('svg', { class: 'chart', viewBox: '0 0 ' + W + ' ' + H, height: H, role: 'img', 'aria-label': '15-day snow forecast' });
    days.forEach(function (d, i) {
      var bh = Math.max(d.snow > 0.05 ? 2 : 0, (d.snow || 0) / max * (H - 12));
      svg.appendChild(s('rect', { x: i * bw + 1, y: H - 10 - bh, width: Math.max(1, bw - 2), height: bh, rx: 1.5, fill: 'var(--snow-night)', opacity: d.confidence && d.confidence.level === 'Low' ? 0.5 : 1 }));
      if (i % 3 === 0) svg.appendChild(s('text', { x: i * bw + bw / 2, y: H - 1, 'text-anchor': 'middle', style: 'font-size:9px' }, dparts(d.date).day));
    });
    el.appendChild(svg);
  }

  function fcChart(el, id) {
    var f = rec(id).forecast;
    el.replaceChildren();
    if (!f) return;
    var days = f.days, n = days.length;
    var W = Math.max(300, el.clientWidth || 600), H = 210, L = 30, B = 34, T = 18;
    var max = Math.max(4, Math.max.apply(null, days.map(function (d) { return Math.max(d.day || 0, d.night || 0, (d.snow || 0) * 0.7); })));
    var step = max > 24 ? 12 : max > 12 ? 6 : max > 6 ? 3 : 2;
    max = Math.ceil(max / step) * step;
    var cw = (W - L) / n, y = function (v) { return T + (H - T - B) * (1 - v / max); };
    var svg = s('svg', { class: 'chart', viewBox: '0 0 ' + W + ' ' + H, height: H, role: 'img', 'aria-label': 'Daily and overnight snow forecast for 15 days' });
    for (var g = 0; g <= max; g += step) {
      svg.appendChild(s('line', { class: 'grid', x1: L, x2: W, y1: y(g), y2: y(g) }));
      svg.appendChild(s('text', { x: L - 6, y: y(g) + 4, 'text-anchor': 'end' }, g + '"'));
    }
    var sel = S.selDay[id] || (days.filter(function (d) { return d.snow >= 1; })[0] || days[0]).date;
    S.selDay[id] = sel;
    days.forEach(function (d, i) {
      var x0 = L + i * cw, colG = s('g', { class: 'col' + (d.date === sel ? ' sel' : ''), tabindex: 0, role: 'button', 'aria-label': dshort(d.date) + ': ' + inch(d.snow) });
      colG.appendChild(s('rect', { class: 'hit', x: x0, y: T - 14, width: cw, height: H - T + 14, rx: 4 }));
      var bw = Math.max(2, (cw - 6) / 2);
      [['day', 'var(--snow-day)', 0], ['night', 'var(--snow-night)', 1]].forEach(function (k) {
        var v = d[k[0]] || 0, bh = (H - T - B) * v / max;
        colG.appendChild(s('rect', { class: 'bar', x: x0 + 3 + k[2] * bw, y: y(v), width: bw, height: Math.max(v > 0.05 ? 1.5 : 0, bh), rx: 1.5, fill: k[1], opacity: d.confidence && d.confidence.level === 'Low' ? 0.55 : 1 }));
      });
      if ((d.snow || 0) >= 0.5) colG.appendChild(s('text', { class: 'lbl', x: x0 + cw / 2, y: y(Math.max(d.day || 0, d.night || 0)) - 4, 'text-anchor': 'middle' }, inch(d.snow)));
      var p = dparts(d.date);
      colG.appendChild(s('text', { x: x0 + cw / 2, y: H - 18, 'text-anchor': 'middle' }, p.dow.slice(0, cw < 30 ? 1 : 3)));
      colG.appendChild(s('text', { x: x0 + cw / 2, y: H - 5, 'text-anchor': 'middle' }, p.day));
      function choose() { S.selDay[id] = d.date; fcChart(el, id); dayBox(id); highlightRow(d.date); }
      colG.addEventListener('click', choose);
      colG.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
      svg.appendChild(colG);
    });
    el.appendChild(svg);
    dayBox(id);
  }

  function highlightRow(date) {
    document.querySelectorAll('tr[data-date]').forEach(function (tr) { tr.className = tr.getAttribute('data-date') === date ? 'sel' : ''; });
  }

  function dayBox(id) {
    var box = document.getElementById('daybox');
    if (!box) return;
    var f = rec(id).forecast, r = byId(id);
    var d = f.days.filter(function (x) { return x.date === S.selDay[id]; })[0];
    box.replaceChildren();
    if (!d) return;
    add(box, h('div', { class: 'row' },
      h('b', { text: dshort(d.date) }),
      h('span', { text: 'Snow ' + inch(d.snow) + (d.n > 1 ? ' (range ' + inch(d.min) + '–' + inch(d.max) + ')' : '') }),
      h('span', { text: 'Day ' + inch(d.day) + ' · overnight ' + inch(d.night) }),
      h('span', { text: deg(d.tMax) + ' / ' + deg(d.tMin) }),
      h('span', { text: 'Wind ' + mph(d.wind) + ', gusts ' + mph(d.gust) }),
      h('span', { text: 'Freezing level ' + freezing(d, r) }),
      d.quality ? h('span', { text: d.quality + ', ' + d.slr + ':1, ~' + d.density + ' kg/m³' }) : null,
      conf(d.confidence)));
    add(box, h('div', { class: 'row small muted', style: 'margin-top:6px' }, Object.keys(d.models).map(function (m) { return h('span', { text: (MODEL_NAMES[m] || m) + ' ' + inch(d.models[m]) }); })));
  }

  function sweChart(el, sn) {
    el.replaceChildren();
    var pts = sn.sweSeries.filter(function (p) { return p.swe != null; });
    if (pts.length < 3) return;
    var W = Math.max(260, el.clientWidth || 500), H = 130, L = 34, B = 20, T = 10;
    var max = Math.max(1, Math.max.apply(null, pts.map(function (p) { return Math.max(p.swe || 0, p.median || 0); })));
    max = Math.ceil(max);
    var x = function (i) { return L + (W - L - 6) * i / (pts.length - 1); }, y = function (v) { return T + (H - T - B) * (1 - v / max); };
    var svg = s('svg', { class: 'chart', viewBox: '0 0 ' + W + ' ' + H, height: H, role: 'img', 'aria-label': 'Snow water equivalent versus median, last 60 days' });
    [0, max / 2, max].forEach(function (g) {
      svg.appendChild(s('line', { class: 'grid', x1: L, x2: W, y1: y(g), y2: y(g) }));
      svg.appendChild(s('text', { x: L - 6, y: y(g) + 4, 'text-anchor': 'end' }, (Math.round(g * 10) / 10) + '"'));
    });
    function line(key, color, dash) {
      var dd = '';
      pts.forEach(function (p, i) { if (p[key] == null) return; dd += (dd ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p[key]).toFixed(1); });
      if (dd) svg.appendChild(s('path', { d: dd, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-dasharray': dash }));
    }
    line('median', 'var(--muted)', '4 3'); line('swe', 'var(--snow-night)');
    svg.appendChild(s('text', { x: L, y: H - 4 }, dshort(pts[0].date)));
    svg.appendChild(s('text', { x: W - 6, y: H - 4, 'text-anchor': 'end' }, dshort(pts[pts.length - 1].date)));
    el.appendChild(h('div', { class: 'legend' }, h('span', null, h('i', { style: 'background:var(--snow-night)' }), 'Snow water this season'), h('span', null, h('i', { style: 'background:var(--muted)' }), 'Median for the date')));
    el.insertBefore(svg, el.firstChild);
  }

  // ---- data loading ------------------------------------------------------------
  function renderStamp() {
    var st = document.getElementById('stamp'), foot = document.getElementById('foot');
    var anyLive = Object.keys(S.live).length;
    st.textContent = S.refreshing ? 'Refreshing…' : anyLive ? 'Live · ' + when(new Date().toISOString()).replace(/^\w+ /, '') : S.data ? '12 PM run · ' + when(S.data.generatedAt) : 'No saved data yet';
    foot.replaceChildren(
      h('p', null, S.data ? 'Saved data from the daily 12 PM job: ' + when(S.data.generatedAt) + '. ' : 'The daily job hasn\'t saved data yet. ',
        'Refresh pulls fresh model forecasts into this browser; SNOTEL and NOAA update with the daily job. ',
        h('a', { href: REPO + '/actions/workflows/update.yml', target: '_blank', rel: 'noopener', text: 'Run the daily job now' }), '.'),
      S.data && S.data.errors && S.data.errors.length ? h('details', null, h('summary', { text: S.data.errors.length + ' source problems in the last run' }),
        h('ul', null, S.data.errors.map(function (e) { return h('li', { text: e }); }))) : null,
      h('p', { text: 'Weather data: Open-Meteo (CC BY 4.0), USDA NRCS SNOTEL, NOAA National Weather Service.' }));
  }

  function fetchLive(list) {
    S.refreshing = true;
    var btn = document.getElementById('refresh');
    btn.disabled = true;
    var queue = list.slice(), done = 0, failed = [];
    renderStamp();
    function next() {
      var r = queue.shift();
      if (!r) return Promise.resolve();
      return Snow.loadResort(r).then(function (res) { S.live[r.id] = res; }, function () { failed.push(r.name); })
        .then(function () { done++; btn.textContent = done + '/' + list.length; return next(); });
    }
    var workers = [next(), next(), next(), next()];
    return Promise.all(workers).then(function () {
      S.refreshing = false; btn.disabled = false; btn.textContent = 'Refresh';
      route();
      if (failed.length) document.getElementById('stamp').textContent = 'Couldn\'t refresh ' + failed.length + ' resort' + (failed.length > 1 ? 's' : '');
    });
  }

  function refreshAll() {
    fetch('data/latest.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j) S.data = j; }, function () {})
      .then(function () { return fetchLive(visible()); });
  }

  var resizeT;
  window.addEventListener('resize', function () { clearTimeout(resizeT); resizeT = setTimeout(drawCharts, 150); });
  window.addEventListener('hashchange', function () { route(); window.scrollTo(0, 0); });
  document.getElementById('refresh').addEventListener('click', refreshAll);

  loadPrefs();
  Promise.all([
    fetch('resorts.json').then(function (r) { return r.json(); }),
    fetch('data/latest.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
  ]).then(function (res) {
    S.base = res[0]; S.data = res[1];
    route();
    // Fetch live for anything without a saved forecast (new resorts, first run),
    // or everything if the saved run is more than a day old.
    var stale = !S.data || Date.now() - Date.parse(S.data.generatedAt) > 26 * 3600e3;
    var need = visible().filter(function (r) { return stale || !rec(r.id).forecast; });
    if (need.length) fetchLive(need);
  }, function () {
    document.getElementById('view').replaceChildren(h('div', { class: 'empty err', text: 'Couldn\'t load the resort list.' }));
  });
})();
