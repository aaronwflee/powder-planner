// Daily data job: runs in GitHub Actions at 12 PM Pacific (see .github/workflows/update.yml).
// Writes data/latest.json (everything the app shows) and data/history/<id>.json
// (one forecast snapshot per day, for the "how the forecast changed" chart).
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Snow = require('../js/forecast.js');
import { liftReport } from './lifts.mjs';

const UA = 'powder-planner personal ski dashboard';
const AWDB = 'https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1';
const HISTORY_KEEP = 30;

const event = process.env.EVENT || 'manual';
// Hourly daytime runs refresh only lift and run status (see update.yml).
const liftsOnly = process.env.MODE === 'lifts';
await fs.mkdir('data/history', { recursive: true });
const laNow = new Date();
const laParts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false
}).formatToParts(laNow).map((p) => [p.type, p.value]));
const laDate = `${laParts.year}-${laParts.month}-${laParts.day}`;
const laHour = Number(laParts.hour) % 24;

async function readJson(path, fallback) {
  try { return JSON.parse(await fs.readFile(path, 'utf8')); } catch { return fallback; }
}

async function lifts(r) {
  try { return await liftReport(r.id); } catch (e) { return { available: false, reason: `Couldn't read lift status this time (${e.message}).`, error: true }; }
}

// Tell the workflow whether this run rebuilt the forecast data (it then redraws
// the preview image and commits). Skips and lift refreshes leave it false.
async function reportFull(full) {
  if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `full=${full}\n`);
}

// GitHub often starts scheduled runs hours late, or drops them. So any scheduled
// run, the hourly lift ones included, does the daily forecast update when it is
// due: at or after noon Pacific with no scheduled update yet today, or whenever
// the last forecast is more than CATCH_UP_HOURS old (a catch-up, which still
// leaves today's noon update to run).
const CATCH_UP_HOURS = 25;
function dailyUpdateDue(prev, now, date, hour) {
  if (!prev || !prev.generatedAt) return { due: true, trigger: 'schedule', why: 'no data yet' };
  const ageH = (now - new Date(prev.generatedAt)) / 3600e3;
  const doneToday = prev.laDate === date && prev.trigger === 'schedule';
  if (hour >= 12 && !doneToday) return { due: true, trigger: 'schedule', why: `${hour}:00 Pacific, no noon update yet today` };
  if (ageH >= CATCH_UP_HOURS) return { due: true, trigger: 'catch-up', why: `last forecast is ${ageH.toFixed(1)} hours old` };
  return { due: false, why: doneToday ? "today's noon update already done" : `${hour}:00 Pacific is before noon and the last forecast is ${ageH.toFixed(1)} hours old` };
}

let trigger = event;
let runFull = !liftsOnly;
if (event === 'schedule') {
  const prev = await readJson('data/latest.json', null);
  const d = dailyUpdateDue(prev, laNow, laDate, laHour);
  if (d.due) { trigger = d.trigger; console.log(`Daily forecast update due (${d.why}).`); }
  else if (!liftsOnly) { console.log(`Skipping: ${d.why}.`); await reportFull(false); process.exit(0); }
  else console.log(`Lift refresh only: ${d.why}.`);
  if (d.due && liftsOnly) console.log('Running the full update in place of the lift refresh.');
  runFull = d.due;
}

if (!runFull) {
  const prev = await readJson('data/latest.json', null);
  if (!prev) { console.log('No data yet; skipping lift refresh.'); await reportFull(false); process.exit(0); }
  const resorts = await readJson('resorts.json', []);
  for (const r of resorts) {
    if (!prev.resorts[r.id]) continue;
    const l = await lifts(r);
    // Keep the last good reading if this one failed.
    if (l.available || !(prev.resorts[r.id].lifts && prev.resorts[r.id].lifts.available)) prev.resorts[r.id].lifts = l;
    console.log(`${r.name}: ${l.available ? `${l.summary.liftsOpen}/${l.summary.liftsTotal} lifts` : l.reason}`);
  }
  prev.liftsAt = new Date().toISOString();
  await fs.writeFile('data/latest.json', JSON.stringify(prev));
  await reportFull(false);
  process.exit(0);
}


async function getJson(url, opts = {}) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(url, { ...opts, headers: { 'User-Agent': UA, Accept: 'application/json', ...(opts.headers || {}) } });
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${url.split('?')[0]}`);
      return await r.json();
    } catch (e) {
      if (attempt === 3) throw e;
      await new Promise((res) => setTimeout(res, 2000 * attempt));
    }
  }
}

function km(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

// ---- SNOTEL (USDA NRCS) ---------------------------------------------------

async function snotelStations(states) {
  const cache = await readJson('data/snotel-stations.json', null);
  const fresh = cache && cache.states === states.join(',') && Date.now() - Date.parse(cache.at) < 7 * 864e5;
  if (fresh) return cache.stations;
  const triplets = states.map((s) => `*:${s}:SNTL`).join(',');
  const raw = await getJson(`${AWDB}/stations?stationTriplets=${encodeURIComponent(triplets)}&activeOnly=true`);
  const stations = (Array.isArray(raw) ? raw : raw.stations || [])
    .map((s) => ({ triplet: s.stationTriplet, name: s.name, lat: s.latitude, lon: s.longitude, elevFt: s.elevation }))
    .filter((s) => s.triplet && s.lat != null && s.lon != null);
  await fs.writeFile('data/snotel-stations.json', JSON.stringify({ at: new Date().toISOString(), states: states.join(','), stations }));
  return stations;
}

function nearestStation(resort, stations) {
  let best = null;
  for (const s of stations) {
    const d = km(resort, s);
    if (d > 40) continue;
    const score = d + Math.abs((s.elevFt || 0) - resort.elevFt) / 1000 * 3;
    if (!best || score < best.score) best = { ...s, km: Math.round(d * 10) / 10, score };
  }
  return best;
}

function valuesFor(series, code) {
  for (const st of Array.isArray(series) ? series : [series]) {
    for (const d of st.data || []) {
      const el = d.stationElement || {};
      if ((el.elementCode || d.elementCode) === code) return d.values || [];
    }
  }
  return [];
}

async function snotel(resort, stations) {
  const st = resort.snotel ? stations.find((s) => s.triplet === resort.snotel) : nearestStation(resort, stations);
  if (!st) return null;
  const season = Snow.seasonStart(laDate);
  const url = `${AWDB}/data?stationTriplets=${encodeURIComponent(st.triplet)}&elements=WTEQ,SNWD&duration=DAILY` +
    `&beginDate=${season}&endDate=${laDate}&centralTendencyType=MEDIAN&periodRef=END&returnFlags=false`;
  const series = await getJson(url);
  const swe = valuesFor(series, 'WTEQ'), depth = valuesFor(series, 'SNWD');
  const lastOf = (a) => { for (let i = a.length - 1; i >= 0; i--) if (a[i].value != null) return a[i]; return null; };
  const sweLast = lastOf(swe), depthLast = lastOf(depth);
  // New snow observed = sum of day-over-day snow depth gains (an underestimate:
  // fresh snow settles), split into 24 h / 72 h / 7 d windows.
  const gains = [];
  for (let i = 1; i < depth.length; i++) {
    const a = depth[i - 1].value, b = depth[i].value;
    gains.push({ date: depth[i].date, gain: a != null && b != null && b > a ? b - a : 0 });
  }
  // Measured per-day snow. SNOTEL daily values are start-of-day (midnight)
  // readings, so the change from one date to the next is what fell on the
  // earlier date.
  const sweBy = Object.fromEntries(swe.map((v) => [v.date.slice(0, 10), v.value]));
  const daily = [];
  for (let i = 1; i < depth.length; i++) {
    const day = depth[i - 1].date.slice(0, 10), next = depth[i].date.slice(0, 10);
    const a = depth[i - 1].value, b = depth[i].value, sa = sweBy[day], sb = sweBy[next];
    daily.push({ date: day,
      depth: a != null && b != null ? Math.round((b - a) * 10) / 10 : null,
      swe: sa != null && sb != null ? Math.round((sb - sa) * 100) / 100 : null });
  }
  const sumLast = (n) => gains.slice(-n).reduce((s, g) => s + g.gain, 0);
  const median = sweLast && (sweLast.median ?? sweLast.average ?? null);
  return {
    station: st.name, triplet: st.triplet, km: st.km ?? null, elevFt: st.elevFt,
    date: (depthLast || sweLast || {}).date || null,
    depthIn: depthLast ? depthLast.value : null,
    sweIn: sweLast ? sweLast.value : null,
    sweMedianIn: median,
    pctMedian: median ? Math.round((sweLast.value / median) * 100) : null,
    new24: sumLast(1), new72: sumLast(3), new7d: sumLast(7), newSeason: gains.reduce((s, g) => s + g.gain, 0),
    daily: daily.slice(-30),
    sweSeries: swe.slice(-60).map((v) => ({ date: v.date, swe: v.value, median: v.median ?? null }))
  };
}

// ---- NOAA / NWS gridded forecast -----------------------------------------

async function nws(resort) {
  const pt = await getJson(`https://api.weather.gov/points/${resort.lat.toFixed(4)},${resort.lon.toFixed(4)}`, { headers: { Accept: 'application/geo+json' } });
  const gridUrl = pt.properties && pt.properties.forecastGridData;
  const tz = pt.properties && pt.properties.timeZone;
  if (!gridUrl) return null;
  const grid = await getJson(gridUrl, { headers: { Accept: 'application/geo+json' } });
  const vals = (grid.properties.snowfallAmount || {}).values || [];
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });
  const byDay = {};
  for (const v of vals) {
    const [startIso, dur] = v.validTime.split('/');
    const hours = Number((dur.match(/(\d+)H/) || [0, 0])[1]) + 24 * Number((dur.match(/P(\d+)D/) || [0, 0])[1]);
    const mm = v.value || 0, start = Date.parse(startIso);
    // Spread each period's snowfall evenly across its hours, then bucket by local day.
    for (let h = 0; h < Math.max(1, hours); h++) {
      const day = fmt.format(new Date(start + h * 3600e3));
      byDay[day] = (byDay[day] || 0) + mm / 25.4 / Math.max(1, hours);
    }
  }
  return {
    office: grid.properties.gridId || null, gridElevFt: grid.properties.elevation ? Math.round(grid.properties.elevation.value * Snow.FT_PER_M) : null,
    updated: grid.properties.updateTime || null,
    days: Object.entries(byDay).sort().map(([date, snow]) => ({ date, snow: Math.round(snow * 10) / 10 }))
  };
}

// ---- main -----------------------------------------------------------------

const resorts = await readJson('resorts.json', []);
const states = [...new Set(resorts.flatMap((r) => r.state.split('/')))];
let stations = [];
try { stations = await snotelStations(states); } catch (e) { console.error('SNOTEL station list failed:', e.message); }

const prevAll = await readJson('data/latest.json', null);
const out = { generatedAt: new Date().toISOString(), liftsAt: new Date().toISOString(), laDate, trigger, resorts: {}, errors: [] };
for (const r of resorts) {
  const rec = {};
  let fcErr = null;
  for (let attempt = 1; attempt <= 3 && !rec.forecast; attempt++) {
    try { Object.assign(rec, await Snow.loadResort(r)); } catch (e) { fcErr = e; await new Promise((res) => setTimeout(res, 3000 * attempt)); }
  }
  if (!rec.forecast) {
    out.errors.push(`${r.name} forecast: ${fcErr ? fcErr.message : 'no data'}`);
    // Keep the last good forecast rather than showing nothing.
    const old = prevAll && prevAll.resorts && prevAll.resorts[r.id];
    if (old && old.forecast) { rec.forecast = old.forecast; rec.now = old.now; rec.fetchedAt = old.fetchedAt; rec.stale = true; }
  }
  try { rec.snotel = await snotel(r, stations); } catch (e) { out.errors.push(`${r.name} SNOTEL: ${e.message}`); }
  try { rec.nws = await nws(r); } catch (e) { out.errors.push(`${r.name} NOAA: ${e.message}`); }
  rec.lifts = await lifts(r);
  if (rec.lifts.error) out.errors.push(`${r.name} lifts: ${rec.lifts.reason}`);

  // Forecast history: one snapshot per Pacific date.
  const histPath = `data/history/${r.id}.json`;
  let hist = await readJson(histPath, []);
  if (rec.forecast && !rec.stale) {
    hist = hist.filter((h) => h.laDate !== laDate);
    hist.push({ laDate, at: out.generatedAt, days: rec.forecast.days.map((d) => [d.date, d.snow, d.swe]), totals: rec.forecast.totals.map((t) => [t.days, t.snow]) });
    hist = hist.slice(-HISTORY_KEEP);
    await fs.writeFile(histPath, JSON.stringify(hist));
  }
  rec.history = hist.slice(-21);
  out.resorts[r.id] = rec;
  console.log(`${r.name}: ${rec.forecast ? 'forecast ok' : 'no forecast'}, ${rec.snotel ? rec.snotel.station : 'no SNOTEL'}, ${rec.nws ? 'NOAA ok' : 'no NOAA'}, ${rec.lifts.available ? 'lifts ok' : 'no lifts'}`);
}

await fs.writeFile('data/latest.json', JSON.stringify(out));
await reportFull(true);
if (out.errors.length) console.warn('Problems:\n' + out.errors.join('\n'));
