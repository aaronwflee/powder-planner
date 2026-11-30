const UA = 'Mozilla/5.0 (compatible; powder-planner personal ski dashboard)';
const get = async (u) => (await fetch(u, { headers: { 'User-Agent': UA } })).text();
const cnt = (a) => { const o = {}; a.forEach((x) => { o[x] = (o[x] || 0) + 1; }); return JSON.stringify(o); };
for (const id of [60, 57, 58, 61, 65]) {
  const j = JSON.parse(await get(`https://mtnpowder.com/feed?resortId=${id}`));
  const tr = j.MountainAreas.flatMap((a) => a.Trails || []);
  console.log('RAW', id, cnt(tr.map((t) => t.Difficulty + '/' + t.TrailIcon)));
}
const bs = JSON.parse(await get('https://apim-marketing-001.azure-api.net/FeedService/v1/Feed/Facilities/Areas/Trails/All?resortName=bs'));
console.log('RAW bs', cnt(bs.map((t) => t.difficulty + '/' + t.difficultyIcon)));
const br = JSON.parse(await get('https://apim-marketing-001.azure-api.net/FeedService/v1/Feed/Facilities/Areas/Trails/All?resortName=br'));
console.log('RAW br', cnt(br.map((t) => t.difficulty + '/' + t.difficultyIcon)));
const al = await get('https://www.alta.com/lift-terrain-status');
const aj = JSON.parse(al.match(/window\.Alta = (\{.*?\});?<\/script>/s)[1]);
console.log('RAW alta', cnt(aj.liftStatus.lifts.flatMap((l) => l.runs.map((r) => r.difficulty))));
const sb = await get('https://www.snowbasin.com/the-mountain/mountain-report');
let i = sb.indexOf('class="mc-lifts"');
console.log('SNB lifts html', JSON.stringify(sb.slice(i, i + 200)));
for (const m of ['<table', 'mc-lifts__table', 'mc__table', 'Needles', 'John Paul', 'Strawberry']) { const k = sb.indexOf(m); console.log('SNB', m, k, k >= 0 ? JSON.stringify(sb.slice(k - 300, k + 700)) : ''); }
const ts = (await get('https://www.skitaos.com/lifts')).replace(/\\\\"/g, '"').replace(/\\"/g, '"');
const objs = [...ts.matchAll(/\{"_id":"[0-9a-f]{24}"(?:[^{}]|\{[^{}]*\})*\}/g)].map((m) => { try { return JSON.parse(m[0]); } catch { return null; } }).filter(Boolean);
console.log('TAOS n', objs.length, cnt(objs.map((o) => Object.keys(o).slice(0, 6).join(','))));
console.log('TAOS names', objs.map((o) => o.name + ':' + o.status + ':' + (o.difficulty || o.size || '')).slice(0, 60).join(' | '));
