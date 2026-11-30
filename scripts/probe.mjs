import { SOURCES, liftReport } from './lifts.mjs';
for (const id of Object.keys(SOURCES)) {
  try { const r = await liftReport(id); console.log('LR', id, JSON.stringify(r.summary), 'eg', JSON.stringify(r.lifts.slice(0, 2)), JSON.stringify(r.trails.slice(0, 2)), 'other:', r.trails.filter((t) => t.difficulty === 'other').slice(0, 4).map((t) => t.name).join('|')); }
  catch (e) { console.log('LR', id, 'ERR', e.message); }
}
