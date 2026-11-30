const UA = 'Mozilla/5.0 (compatible; powder-planner personal ski dashboard)';
async function get(url, accept) {
  try { const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: accept || 'text/html,application/json' } });
    return { s: r.status, t: await r.text() }; } catch (e) { return { s: 'ERR ' + e.message, t: '' }; }
}
function peek(label, t) { console.log(label, JSON.stringify(t.slice(0, 700))); }
// Heavenly lifts
{ const { t } = await get('https://www.skiheavenly.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx');
  const m = t.match(/FR\.TerrainStatusFeed = (\{.*?\});\s*\n/s);
  if (m) { const j = JSON.parse(m[1]); console.log('HV keys', Object.keys(j));
    const a = j.GroomingAreas.find((x) => x.Lifts.length); console.log('HV lift', JSON.stringify(a.Lifts[0]));
    const diffs = {}; j.GroomingAreas.forEach((g) => g.Trails.forEach((tr) => { diffs[tr.Difficulty] = (diffs[tr.Difficulty] || 0) + 1; }));
    console.log('HV diffs', JSON.stringify(diffs), 'lifts', j.GroomingAreas.reduce((s, g) => s + g.Lifts.length, 0));
  } else console.log('HV nomatch'); }
// Alta
{ const { t } = await get('https://www.alta.com/lift-terrain-status');
  const m = t.match(/window\.Alta = (\{.*?\});?<\/script>/s);
  if (m) { const j = JSON.parse(m[1]); console.log('ALTA keys', JSON.stringify(Object.keys(j)));
    for (const k of Object.keys(j)) { const v = JSON.stringify(j[k]); if (/lift|run|trail/i.test(k) || /"lifts"|"runs"/.test(v)) console.log('ALTA', k, v.slice(0, 600)); }
  } else { console.log('ALTA nomatch'); } }
// Snowbird agent-friendly
for (const u of ['https://api.snowbird.com/api/v1/dor/agent-friendly/snow-reports', 'https://api.snowbird.com/api/v1/dor/agent-friendly', 'https://api.snowbird.com/api/v1/dor/agent-friendly/lifts', 'https://api.snowbird.com/api/v1/dor/agent-friendly/trails', 'https://api.snowbird.com/api/v1/dor/agent-friendly/lift-trail-report']) {
  const { s, t } = await get(u, 'application/json'); peek('SB ' + s + ' ' + u, t); }
// Boyne
for (const rn of ['bs', 'br', 'brighton', 'bri']) for (const kind of ['Lifts', 'Trails']) {
  const u = `https://apim-marketing-001.azure-api.net/FeedService/v1/Feed/Facilities/Areas/${kind}/All?resortName=${rn}`;
  const { s, t } = await get(u, 'application/json'); peek('BOYNE ' + s + ' ' + rn + ' ' + kind, t); }
// Snowbasin / Taos HTML
{ const { t } = await get('https://www.snowbasin.com/the-mountain/mountain-report');
  for (const m of ['mc-lifts', 'mc-trails', 'mc-runs', 'Open', 'Closed']) { const i = t.indexOf(m); console.log('SNB', m, i, i >= 0 ? JSON.stringify(t.slice(i - 100, i + 500)) : ''); } }
{ const { t } = await get('https://www.skitaos.com/lifts');
  for (const m of ['Lift 1', 'Kachina', 'Open', 'Closed', '__NEXT_DATA__', 'self.__next_f']) { const i = t.indexOf(m); console.log('TAOS', m, i, i >= 0 ? JSON.stringify(t.slice(i - 100, i + 400)) : ''); } }
