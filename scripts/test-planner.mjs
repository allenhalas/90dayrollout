// Run: node scripts/test-planner.mjs
import { generatePlan, addDays } from '../public/js/planner.js';

const start = '2026-12-14';
let failures = 0;
for (const days of [0, 1, 3, 7, 14, 21, 30, 45, 60, 75, 90, 120]) {
  const rel = addDays(start, days);
  const p = generatePlan(start, rel);
  const dates = p.tasks.map(t => t.date);
  const uniq = new Set(dates).size === dates.length;
  const expected = Math.min(days, 90) + 1;
  const ok = uniq && p.tasks.length === expected;
  const pos = Object.fromEntries(p.tasks.map(t => [t.key, t.days_out]));
  const order = (a, b) => !(a in pos) || !(b in pos) || pos[a] > pos[b];
  const depsOk = order('cover_art', 'distribution') && order('distribution', 'playlist_pitch') && order('distribution', 'presave') && order('presave', 'presave_text');
  if (!ok || !depsOk) failures++;
  const unique = p.tasks.filter(t => !t.evergreen).length;
  console.log(`${String(days).padStart(3)}d  tasks=${p.tasks.length} core=${unique} evergreen=${p.tasks.length - unique} skipped=${p.skipped.length} rushed=${p.tasks.filter(t => t.rushed).length} ok=${ok && depsOk}`
    + (days === 90 ? `\n      dist@${pos.distribution} cover@${pos.cover_art} event@${pos.release_event} pitch@${pos.playlist_pitch}` : '')
    + (p.warning ? `\n      ${p.warning}` : ''));
}
process.exit(failures ? 1 : 0);
