// Lift and run status from each resort's own public feed or page.
// Every source here is public and needs no sign-in. Sites that put a
// bot check in front of their pages (Snowbird, Jackson Hole) are skipped.
const UA = 'Mozilla/5.0 (compatible; powder-planner personal ski dashboard)';

async function fetchText(url, accept) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: accept || 'text/html,application/json' } });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${new URL(url).host}`);
  const t = await r.text();
  if (/<title>Just a moment|cf-chl-/i.test(t)) throw new Error(`${new URL(url).host} showed a bot check`);
  return t;
}

export function liftStatus(s) {
  const x = String(s == null ? '' : s).toLowerCase();
  if (/^(open|1|true|yes)$/.test(x) || x.startsWith('open')) return 'open';
  if (/hold|delay|wind/.test(x)) return 'hold';
  if (/sched|expect|anticip|pending/.test(x)) return 'scheduled';
  return 'closed';
}

// Ski-run difficulty in five buckets; 'skip' marks things that aren't ski
// runs (uphill routes, snowshoe trails, adventure zones).
export function difficulty(d) {
  const x = String(d == null ? '' : d).toLowerCase();
  if (/uphill|snowshoe|purplestar|adventure|nordic/.test(x)) return 'skip';
  if (/park|freestyle|halfpipe|pipe/.test(x)) return 'park';
  if (/double|expert|extreme|high.?exposure/.test(x)) return 'expert';
  if (/blue|intermediate|moderate|more difficult|slightly difficult|square/.test(x)) return 'intermediate';
  if (/black|advanced|difficult|diamond/.test(x)) return 'advanced';
  if (/green|beginner|eas|circle/.test(x)) return 'beginner';
  return 'other';
}

function summarize(lifts, trails) {
  const by = {};
  for (const t of trails) {
    const k = t.difficulty; by[k] = by[k] || { open: 0, total: 0 };
    by[k].total++; if (t.status === 'open') by[k].open++;
  }
  return {
    liftsOpen: lifts.filter((l) => l.status === 'open').length, liftsTotal: lifts.length,
    runsOpen: trails.filter((t) => t.status === 'open').length, runsTotal: trails.length,
    byDifficulty: by
  };
}

// Alterra's MountainPowder feed (Mammoth, Palisades, Big Bear, Solitude).
async function mtnpowder(id) {
  const j = JSON.parse(await fetchText(`https://mtnpowder.com/feed?resortId=${id}`, 'application/json'));
  const lifts = [], trails = [];
  for (const a of j.MountainAreas || []) {
    for (const l of a.Lifts || []) lifts.push({ name: l.Name, status: liftStatus(l.StatusEnglish || l.Status), area: a.Name, type: l.LiftType || null });
    for (const t of a.Trails || []) trails.push({ name: t.Name, status: liftStatus(t.StatusEnglish || t.Status), difficulty: difficulty((t.TrailIcon || '') + ' ' + (t.Difficulty || '')), area: a.Name, groomed: t.Grooming === 'Yes' });
  }
  return { lifts, trails, updated: j.LastUpdate || null };
}

// Vail Resorts pages embed FR.TerrainStatusFeed (Heavenly).
const VAIL_LIFT = { 0: 'closed', 1: 'open', 2: 'hold', 3: 'scheduled' };
const VAIL_DIFF = { 1: 'beginner', 2: 'intermediate', 3: 'advanced', 4: 'expert', 5: 'park', 7: 'expert' };
async function vail(url) {
  const t = await fetchText(url);
  const m = t.match(/FR\.TerrainStatusFeed = (\{.*?\});\s*\n/s);
  if (!m) throw new Error('terrain feed not found on page');
  const j = JSON.parse(m[1]);
  const lifts = [], trails = [];
  for (const g of j.GroomingAreas || []) {
    for (const l of g.Lifts || []) lifts.push({ name: l.Name, status: VAIL_LIFT[l.Status] || 'closed', area: l.Mountain || g.Name, type: l.Type || null });
    for (const tr of g.Trails || []) trails.push({ name: tr.Name, status: tr.IsOpen ? 'open' : 'closed', difficulty: VAIL_DIFF[tr.Difficulty] || 'other', area: g.Name, groomed: !!tr.IsGroomed });
  }
  return { lifts, trails, updated: null };
}

// Alta's page embeds window.Alta with lifts and their runs.
async function alta() {
  const t = await fetchText('https://www.alta.com/lift-terrain-status');
  const m = t.match(/window\.Alta = (\{.*?\});?<\/script>/s);
  if (!m) throw new Error('status data not found on page');
  const j = JSON.parse(m[1]);
  const lifts = [], trails = [], seen = new Set();
  for (const l of (j.liftStatus && j.liftStatus.lifts) || []) {
    lifts.push({ name: l.name, status: l.open ? 'open' : liftStatus(l.status), area: null, type: null });
    for (const r of l.runs || []) {
      if (seen.has(r.id)) continue; seen.add(r.id);
      trails.push({ name: r.name, status: r.open ? 'open' : 'closed', difficulty: difficulty(r.difficulty), area: l.name, groomed: !!r.groomed });
    }
  }
  return { lifts, trails, updated: null };
}

// Boyne Resorts feed (Big Sky, Brighton).
async function boyne(code) {
  const base = 'https://apim-marketing-001.azure-api.net/FeedService/v1/Feed/Facilities/Areas';
  const L = JSON.parse(await fetchText(`${base}/Lifts/All?resortName=${code}`, 'application/json'));
  const T = JSON.parse(await fetchText(`${base}/Trails/All?resortName=${code}`, 'application/json'));
  return {
    lifts: L.map((l) => ({ name: l.name, status: liftStatus(l.status), area: null, type: l.type || null })),
    trails: T.map((t) => ({ name: t.name, status: liftStatus(t.status), difficulty: difficulty(t.difficultyIcon || t.difficulty), area: null, groomed: !!t.groomed })),
    updated: null
  };
}

function stripTags(s) { return s.replace(/<span class="sr-only">[\s\S]*?<\/span>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&#x27;/g, "'").replace(/\s+/g, ' ').trim(); }

const SNB_DIFF = { easy: 'beginner', moderate: 'intermediate', difficult: 'advanced', 'most-difficult': 'expert', 'terrain-park': 'park' };
// Snowbasin's conditions page has HTML tables of lifts and trails.
async function snowbasin() {
  const t = await fetchText('https://www.snowbasin.com/the-mountain/mountain-report');
  const tables = (cls) => [...t.matchAll(new RegExp(`<table class="[^"]*${cls}[^"]*">([\\s\\S]*?)</table>`, 'g'))].map((m) => m[1]);
  const rows = (cls) => tables(cls).flatMap((tb) => [...tb.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => m[1]).filter((r) => /<td/.test(r)));
  const cells = (r) => [...r.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
  const statusOf = (html) => { const m = html.match(/mc__icon-(open|closed|hold|scheduled)/); return m ? liftStatus(m[1]) : liftStatus(stripTags(html)); };
  const lifts = rows('mc-lifts__table').map((r) => { const c = cells(r); return { name: stripTags(c[0] || ''), status: statusOf(c[2] || r), area: null, type: stripTags((c[1] || '').replace(/&nbsp;/g, ' ')) || null }; }).filter((l) => l.name);
  // Trail rows hold two trails side by side: a name cell with a difficulty
  // icon, then status cells. Walk the cells in order.
  const trails = [];
  for (const r of rows('mc-trails__table')) {
    let cur = null;
    for (const c of cells(r)) {
      const name = stripTags(c);
      const dm = c.match(/mc__icon-([a-z-]+)/);
      if (name) { // status cells hold only icons and screen-reader text
        cur = { name, status: 'closed', difficulty: SNB_DIFF[dm ? dm[1] : ''] || 'other', area: null, groomed: false };
        trails.push(cur);
      } else if (cur) {
        const sm = c.match(/mc__icon-(open|closed|hold|scheduled)/);
        if (sm) cur.status = liftStatus(sm[1]);
        if (/groom/i.test(c)) cur.groomed = true;
      }
    }
  }
  return { lifts, trails, updated: null };
}

export const SOURCES = {
  mammoth: { label: "Mammoth's lift feed", run: () => mtnpowder(60) },
  'snow-summit': { label: "Big Bear's lift feed", run: () => mtnpowder(58) },
  'bear-mountain': { label: "Big Bear's lift feed", run: () => mtnpowder(57) },
  palisades: { label: "Palisades's lift feed", run: () => mtnpowder(61) },
  solitude: { label: "Solitude's lift feed", run: () => mtnpowder(65) },
  heavenly: { label: "Heavenly's terrain status page", run: () => vail('https://www.skiheavenly.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx') },
  alta: { label: "Alta's lift and terrain page", run: alta },
  'big-sky': { label: "Big Sky's lift feed", run: () => boyne('bs') },
  brighton: { label: "Brighton's lift feed", run: () => boyne('br') },
  snowbasin: { label: "Snowbasin's mountain report", run: snowbasin }
};
export const NO_SOURCE = {
  snowbird: 'Snowbird\'s lift page blocks automated readers.',
  'jackson-hole': 'Jackson Hole\'s site blocks automated readers.',
  taos: 'Taos\'s lift page doesn\'t publish winter lift status in a readable form yet.'
};

export async function liftReport(id) {
  const src = SOURCES[id];
  if (!src) return { available: false, reason: NO_SOURCE[id] || 'No public lift feed set up for this resort.' };
  const d = await src.run();
  d.trails = d.trails.filter((t) => t.difficulty !== 'skip');
  if (!d.lifts.length && !d.trails.length) throw new Error('no lifts or runs found');
  return { available: true, source: src.label, fetchedAt: new Date().toISOString(), updated: d.updated, lifts: d.lifts, trails: d.trails, summary: summarize(d.lifts, d.trails) };
}
