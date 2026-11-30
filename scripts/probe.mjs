const UA = 'powder-planner personal ski dashboard';
async function get(url) {
  try { const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json,text/html' } });
    const t = await r.text(); return { s: r.status, t }; } catch (e) { return { s: 'ERR ' + e.message, t: '' }; }
}
const ids = ['mammoth-lakes','palisades','heavenly','brighton','solitude','snowbird','alta','snowbasin','jackson-hole','big-sky','taos','bear-mountain','big-bear','snow-summit','big-bear-mountain'];
for (const id of ids) {
  const { s, t } = await get(`https://liftie.info/api/resort/${id}`);
  let sum = t.slice(0, 120);
  try { const j = JSON.parse(t); sum = JSON.stringify({ name: j.name, stats: j.lifts && j.lifts.stats, n: j.lifts && Object.keys(j.lifts.status || {}).length, keys: Object.keys(j) }); } catch {}
  console.log('LIFTIE', id, s, sum);
}
for (let n = 55; n <= 75; n++) {
  const { s, t } = await get(`https://mtnpowder.com/feed?resortId=${n}`);
  let sum = t.slice(0, 80).replace(/\s+/g, ' ');
  try { const j = JSON.parse(t); sum = JSON.stringify({ name: j.Name, keys: Object.keys(j).slice(0, 20) }); } catch {}
  console.log('MTNP', n, s, sum);
}
const { t } = await get('https://mtnpowder.com/feed?resortId=60');
try {
  const j = JSON.parse(t);
  const areas = j.MountainAreas || [];
  console.log('AREAS', areas.length, JSON.stringify(Object.keys(areas[0] || {})));
  const tr = (areas[0] && areas[0].Trails || [])[0], li = (areas[0] && areas[0].Lifts || [])[0];
  console.log('TRAIL', JSON.stringify(tr).slice(0, 600));
  console.log('LIFT', JSON.stringify(li).slice(0, 600));
  console.log('SNOW', JSON.stringify(j.SnowReport || {}).slice(0, 800));
} catch (e) { console.log('MTNP60 parse fail', t.slice(0, 300)); }
