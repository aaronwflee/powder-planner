const UA = 'Mozilla/5.0 (compatible; powder-planner personal ski dashboard)';
async function get(url) {
  try { const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/json' }, redirect: 'follow' });
    return { s: r.status, t: await r.text(), u: r.url }; } catch (e) { return { s: 'ERR ' + e.message, t: '' }; }
}
const j = JSON.parse((await get('https://mtnpowder.com/feed?resortId=60')).t);
for (const a of j.MountainAreas) {
  console.log('AREA', a.Name, a.OpenTrailsCount, a.TotalTrailsCount, (a.Trails || []).length, (a.Lifts || []).length);
}
const a = j.MountainAreas.find((x) => (x.Trails || []).length && (x.Lifts || []).length);
if (a) { console.log('TRAIL', JSON.stringify(a.Trails[0])); console.log('LIFT', JSON.stringify(a.Lifts[0])); }
console.log('SR', JSON.stringify(Object.keys(j.SnowReport)), JSON.stringify(j.SnowReport).replace(/"Report":"[^"]*"/, '').slice(0, 900));
const pages = {
  heavenly: 'https://www.skiheavenly.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx',
  alta: 'https://www.alta.com/lift-terrain-status',
  snowbird: 'https://www.snowbird.com/the-mountain/mountain-report/lift-trail-report/',
  brighton: 'https://brightonresort.com/conditions',
  bigsky: 'https://bigskyresort.com/current-conditions',
  jackson: 'https://www.jacksonhole.com/maps/mountain-winter',
  jackson2: 'https://www.jacksonhole.com/mountain-report',
  snowbasin: 'https://www.snowbasin.com/the-mountain/conditions/',
  taos: 'https://www.skitaos.com/ski-ride/lifts-trails',
  taos2: 'https://www.skitaos.com/lifts-trails/'
};
for (const [k, url] of Object.entries(pages)) {
  const { s, t, u } = await get(url);
  const marks = ['TerrainStatusFeed', 'window.Alta', '__NEXT_DATA__', '__NUXT__', 'application/json', 'drupalSettings', '"lifts"', '"Lifts"', '"trails"', 'api/', '.json', 'wp-json'].filter((m) => t.includes(m));
  console.log('PAGE', k, s, u, t.length, JSON.stringify(marks), /Just a moment|cf-chl|captcha/i.test(t) ? 'CHALLENGE' : '');
  for (const m of ['TerrainStatusFeed', 'window.Alta', '"lifts"', '"Lifts"']) {
    const i = t.indexOf(m); if (i >= 0) console.log('  SNIP', k, m, JSON.stringify(t.slice(Math.max(0, i - 80), i + 400)));
  }
  const apis = [...new Set((t.match(/https?:\/\/[^"'\s<>]*(api|feed|json)[^"'\s<>]*/gi) || []))].slice(0, 12);
  console.log('  APIS', k, JSON.stringify(apis));
}
