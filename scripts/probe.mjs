import { SOURCES, liftReport } from './lifts.mjs';
for (const id of Object.keys(SOURCES)) {
  try { const r = await liftReport(id); console.log('LR', id, JSON.stringify(r.summary), 'other:', r.trails.filter((t) => t.difficulty === 'other').slice(0, 4).map((t) => t.name).join('|'), 'eg', JSON.stringify(r.trails.slice(0, 2)), JSON.stringify(r.lifts.slice(0,2))); }
  catch (e) { console.log('LR', id, 'ERR', e.message); }
}
const t = await (await fetch('https://www.snowbasin.com/the-mountain/mountain-report', { headers: { 'User-Agent': 'Mozilla/5.0' } })).text();
const k = t.indexOf('mc-trails__table'); console.log('SNBT', k, JSON.stringify(t.slice(k, k + 2500)).replace(/\\r\\n\s+/g, ' '));
