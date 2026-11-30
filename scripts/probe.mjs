import { liftReport } from './lifts.mjs';
const r = await liftReport('snowbasin');
console.log('LR snowbasin', JSON.stringify(r.summary), JSON.stringify(r.trails.slice(0, 6)), JSON.stringify(r.lifts.slice(0, 3)));
const t = await (await fetch('https://www.snowbasin.com/the-mountain/mountain-report', { headers: { 'User-Agent': 'Mozilla/5.0' } })).text();
const icons = {}; for (const m of t.matchAll(/mc__icon-([a-z-]+)/g)) icons[m[1]] = (icons[m[1]] || 0) + 1; console.log('LR icons', JSON.stringify(icons));
