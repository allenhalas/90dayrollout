// 90-Day Rollout — workback scheduling engine
// One task per day, from the plan start (today, or 90 days out, whichever is later) through release day.
import { TASKS, EVERGREEN } from './task-library.js';

export const MAX_DAYS = 90;

// Dependencies: a task must land on a later day (fewer days out) than everything it depends on.
// If a dependency gets dropped for lack of time, its dependents are dropped too.
const AFTER = {
  distribution: ['cover_art', 'master', 'metadata'],
  playlist_pitch: ['distribution'],
  presave: ['distribution'],
  verify_stores: ['distribution'],
  canvas: ['distribution'],
  presave_text: ['presave'],
  announce: ['cover_art'],
  music_video_shoot: ['music_video_plan'],
  music_video_edit: ['music_video_shoot'],
  premiere: ['music_video_edit'],
  media_outreach: ['press_release', 'media_list'],
  media_followup: ['media_outreach'],
  secure_interviews: ['media_outreach'],
  pitch_podcasts: ['find_podcasts'],
  radio_submit: ['radio_list'],
  flyers_out: ['flyer_design'],
  venues: ['release_event'],
  promote_event: ['venues'],
  event_logistics: ['promote_event'],
  email_announce: ['email_list'],
  release_email: ['email_list'],
  pro_register: ['splits'],
};

// ---------- date helpers (all dates are 'YYYY-MM-DD', math done in UTC) ----------
export function toUTC(d) { const [y, m, day] = d.split('-').map(Number); return Date.UTC(y, m - 1, day); }
export function fromUTC(ms) { return new Date(ms).toISOString().slice(0, 10); }
export function addDays(d, n) { return fromUTC(toUTC(d) + n * 86400000); }
export function diffDays(a, b) { return Math.round((toUTC(b) - toUTC(a)) / 86400000); }
export function localToday() {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

/**
 * Build a plan.
 * @param {string} startDate  'YYYY-MM-DD' — usually today
 * @param {string} releaseDate 'YYYY-MM-DD'
 * @returns {{ planStart, window, tasks: Array, skipped: Array, warning: string|null }}
 */
export function generatePlan(startDate, releaseDate) {
  const total = diffDays(startDate, releaseDate);
  if (total < 0) throw new Error('Release date must be today or later.');
  const window = Math.min(total, MAX_DAYS);
  const planStart = addDays(releaseDate, -window);

  const slots = new Map(); // daysOut -> placed task
  const placed = {};        // key -> daysOut
  const dropped = new Set();
  const skipped = [];

  const kickoff = TASKS.find(t => t.key === 'kickoff');
  const release = TASKS.find(t => t.key === 'release_day');
  slots.set(0, { ...release, rushed: false });
  placed.release_day = 0;
  if (window > 0) { slots.set(window, { ...kickoff, rushed: false }); placed.kickoff = window; }

  const pool = TASKS.filter(t => !t.pin)
    .sort((a, b) => (b.pri - a.pri) || (b.ideal - a.ideal));

  // Place tasks in priority order. A task's dependencies are placed first (recursively),
  // so a high-priority task never loses its ideal day to a lower-priority one.
  const byKey = Object.fromEntries(pool.map(t => [t.key, t]));
  const drop = (t, reason) => { dropped.add(t.key); skipped.push({ ...t, reason }); };
  const resolve = (t) => {
    if (t.key in placed || dropped.has(t.key)) return;
    const deps = (AFTER[t.key] || []).filter(d => byKey[d]);
    deps.forEach(d => resolve(byKey[d]));
    if (deps.some(d => dropped.has(d))) return drop(t, 'Depends on a task that didn’t fit');
    let upper = window - 1;
    for (const d of deps) upper = Math.min(upper, placed[d] - 1);
    const lower = 1;
    if (upper < lower) return drop(t, 'Not enough days left');
    const feasibleLower = Math.max(lower, t.latest);
    let lo = feasibleLower;
    const hi = upper;
    if (feasibleLower > upper) {
      if (t.pri < 8) return drop(t, 'Not enough lead time');
      lo = lower; // critical tasks get squeezed in anyway, flagged as rushed
    }
    const target = Math.max(lo, Math.min(hi, t.ideal));
    const spot = nearestFree(slots, target, lo, hi);
    if (spot == null) return drop(t, 'Calendar is full');
    slots.set(spot, { ...t, rushed: spot < t.latest });
    placed[t.key] = spot;
  };
  pool.forEach(resolve);

  // Fill empty days with rotating evergreen tasks.
  let eg = 0;
  for (let off = window - 1; off >= 1; off--) {
    if (!slots.has(off)) {
      slots.set(off, { ...EVERGREEN[eg % EVERGREEN.length], evergreen: true, rushed: false });
      eg++;
    }
  }

  const tasks = [...slots.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([off, t]) => ({
      date: addDays(releaseDate, -off),
      days_out: off,
      key: t.key,
      title: t.title,
      category: t.cat,
      description: t.desc,
      steps: t.steps || [],
      evergreen: !!t.evergreen,
      rushed: !!t.rushed,
    }));

  let warning = null;
  if (total > MAX_DAYS) warning = `Your release is ${total} days away. Your plan starts ${MAX_DAYS} days out, on ${planStart}.`;
  else if (window < 14) warning = `Only ${window} day${window === 1 ? '' : 's'} until release. We squeezed in the essentials. Some tasks are rushed or skipped.`;
  else if (skipped.length) warning = `${skipped.length} task${skipped.length > 1 ? 's' : ''} didn’t fit your timeline. You can add them manually.`;

  return { planStart, window, tasks, skipped, warning };
}

function nearestFree(slots, target, lo, hi) {
  for (let d = 0; d <= hi - lo; d++) {
    const up = target + d, down = target - d;
    if (up <= hi && !slots.has(up)) return up;     // prefer earlier (further out) on ties
    if (down >= lo && !slots.has(down)) return down;
  }
  return null;
}
