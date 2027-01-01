// 90-Day Rollout — app shell, router and views
import { createStore, hasAccess, isPaid, inTrial, trialDaysLeft } from './store.js';
import { generatePlan, addDays, diffDays, localToday, MAX_DAYS } from './planner.js';
import { TASKS, EVERGREEN, CATEGORIES } from './task-library.js';
import { registerSW, pushStatus, enablePush, disablePush, isIOS, isStandalone } from './push.js';

const $app = document.getElementById('app');
const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};
const S = { store: null, profile: null, projects: [], tasks: [], project: null, pid: ls.get('rollout-pid'), view: ls.get('rollout-view') || 'list', month: null };

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (d, o = { month: 'short', day: 'numeric' }) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', o);
const go = (path) => { const h = '#/' + path; if (location.hash === h) render(); else location.hash = h; };
const cat = (k) => CATEGORIES[k] || CATEGORIES.plan;
const chip = (k) => `<span class="chip" style="color:${cat(k).color};border-color:${cat(k).color}55"><span class="dot"></span>${esc(cat(k).label)}</span>`;
const normSteps = (steps) => (steps || []).map(s => (typeof s === 'string' ? { text: s, done: false } : s));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const outText = (n) => (n === 0 ? 'Release day' : n > 0 ? `${plural(n, 'day')} out` : `${plural(-n, 'day')} after`);
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const on = (sel, evt, fn, root = document) => $$(sel, root).forEach(el => el.addEventListener(evt, (e) => fn(e, el)));

function toast(msg, isErr = false) {
  $$('.toast').forEach(t => t.remove());
  const t = document.createElement('div');
  t.className = 'toast' + (isErr ? ' err' : ''); t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), isErr ? 5200 : 3000);
}
const fail = (e) => toast(e?.message || String(e), true);

function modal(title, body, onMount) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal" role="dialog" aria-label="${esc(title)}"><div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="Close">${ICON.x}</button></div>${body}</div>`;
  const close = () => bg.remove();
  bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) close(); });
  document.body.appendChild(bg);
  onMount?.(bg, close);
  return close;
}

async function busy(btn, fn) {
  const label = btn.innerHTML; btn.disabled = true; btn.innerHTML = 'Working…';
  try { return await fn(); } catch (e) { fail(e); } finally { if (btn.isConnected) { btn.disabled = false; btn.innerHTML = label; } }
}

const record = (size = 64, spin = false) => `
<svg class="record${spin ? ' spin-record' : ''}" width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true">
  <defs>
    <radialGradient id="vg" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#1a1a1a"/><stop offset="1" stop-color="#050505"/></radialGradient>
    <linearGradient id="gg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6e08f"/><stop offset=".45" stop-color="#d4af37"/><stop offset=".75" stop-color="#a8841f"/><stop offset="1" stop-color="#e9cd6a"/></linearGradient>
    <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".14"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
  </defs>
  <circle cx="50" cy="50" r="49" fill="url(#gg)"/>
  <circle cx="50" cy="50" r="46.5" fill="url(#vg)"/>
  ${[42, 38, 34, 30, 26].map(r => `<circle cx="50" cy="50" r="${r}" fill="none" stroke="#d4af37" stroke-opacity=".16" stroke-width=".7"/>`).join('')}
  <path d="M50 4 A46 46 0 0 1 96 50 L50 50 Z" fill="url(#sheen)"/>
  <circle cx="50" cy="50" r="19" fill="url(#gg)"/>
  <text x="50" y="57.5" text-anchor="middle" font-family="Bebas Neue, Impact, sans-serif" font-size="21" fill="#120e02">90</text>
</svg>`;

const ICON = {
  x: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  check: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  left: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  right: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>',
  gear: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  home: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5V21h-6v-6H9v6H3z"/></svg>',
  sun: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  user: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>',
  key: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/></svg>',
};

function shell(content, active = '') {
  const admin = S.profile?.is_admin;
  const link = (href, key, icon, label) => `<a href="#/${href}" class="${active === key ? 'on' : ''}" title="${label}"><span class="row" style="gap:6px">${icon}<span class="lbl">${label}</span></span></a>`;
  $app.innerHTML = `
    <header class="topbar">
      <a class="brand" href="#/">${record(34)}<span class="word">90-Day Rollout</span></a>
      <nav class="nav">
        ${link('', 'home', ICON.home, 'Plans')}
        ${link('today', 'today', ICON.sun, 'Today')}
        ${admin ? link('admin', 'admin', ICON.key, 'Admin') : ''}
        ${link('account', 'account', ICON.user, 'Account')}
      </nav>
    </header>
    ${inTrial(S.profile) && active !== 'subscribe' ? `<div style="max-width:1080px;margin:12px auto 0;padding:0 16px"><div class="banner row spread wrap"><span>Free trial: <b>${plural(trialDaysLeft(S.profile), 'day')} left</b>. Subscribe to keep your plan going and unlock JPG and PDF exports.</span><a class="btn sm" href="#/subscribe">Subscribe</a></div></div>` : ''}
    ${S.store.demo ? '<div style="max-width:1080px;margin:12px auto 0;padding:0 16px"><div class="banner">Preview mode: your data stays on this device. Billing, email and push turn on once it’s deployed to Netlify.</div></div>' : ''}
    <main>${content}</main>`;
  window.scrollTo(0, 0);
}

// ======================================================================
// AUTH VIEWS
function authShell(inner, mode) {
  if (mode !== 'login' && mode !== 'signup') {
    $app.innerHTML = `<div class="auth"><div class="auth-box">
    <div class="auth-hero">${record(96)}<h1>90-Day Rollout</h1><p class="tagline">One task a day until release day</p></div>
    ${S.store.demo ? '<div class="banner" style="margin-bottom:16px">Preview mode: log in with any email. Nothing is sent anywhere.</div>' : ''}
    <div class="card" id="authcard">${inner}</div></div></div>`;
    return;
  }
  const other = mode === 'login'
    ? '<a class="btn" href="#/signup">Start your free trial</a>'
    : '<a class="btn" href="#top" id="totop">Start your free trial</a>';
  const STEPS = [
    ['shot-new', 'Set your release date', 'Add your single, EP or album and the day it comes out, up to 90 days away. Plan as many releases as you like.'],
    ['shot-list', 'Get a day-by-day plan', 'We build a workback calendar with one task a day: cover art around 80 days out, distribution at 30, playlist pitching before the deadline, then press, radio, socials and your release show.'],
    ['shot-task', 'Do one thing a day', 'Every morning at 8:00 you get a notification with that day\u2019s task. Each one comes with a short checklist, so you know exactly what to do.'],
    ['shot-home', 'Watch it come together', 'A countdown and progress bar show how close you are. Move, edit or add tasks, copy them between releases, and export the calendar for your team.'],
  ];
  const FAQ = [
    ['Does it post to my social media?', 'No. 90-Day Rollout is a planner. It tells you what to do and when; you do the posting, emailing and pitching yourself.'],
    ['What if my release is more than 90 days away?', 'Set it up anyway. Your plan starts 90 days out, and you can look ahead at every task in the meantime.'],
    ['What if I have less time?', 'The plan squeezes in the essentials and marks anything rushed. You can add any skipped task back by hand.'],
    ['What\u2019s in the free trial?', 'Everything except exporting your calendar as a JPG or PDF. No card needed. After 7 days it\u2019s $4.99/month or $50/year, and your plans stay saved.'],
  ];
  $app.innerHTML = `<div class="land" id="top">
    <div class="land-brand">${record(44)}<span class="word">90-Day Rollout</span></div>
    <section class="land-hero">
      <div class="land-pitch">
        <div class="eyebrow">For independent artists</div>
        <h1>Release day, planned backwards.</h1>
        <p class="lead">Set your release date and 90-Day Rollout builds a plan from now until release, with one task every day. Cover art, distribution, press, radio, socials, your release show: each lands on the right day.</p>
        <p class="trial">Free for 7 days. No card needed.</p>
        <a class="small" href="#how" id="tohow">See how it works \u2193</a>
      </div>
      <div class="land-form">
        ${S.store.demo ? '<div class="banner" style="margin-bottom:12px">Preview mode: log in with any email. Nothing is sent anywhere.</div>' : ''}
        <div class="card" id="authcard">${mode === 'signup' ? '<h2 style="margin-bottom:14px">Start your free trial</h2>' : '<h2 style="margin-bottom:14px">Log in</h2>'}${inner}</div>
      </div>
      <div class="land-video">
        <video src="media/explainer.mp4" poster="media/explainer-poster.jpg" controls playsinline preload="none" aria-label="32-second explainer video"></video>
        <p class="small faint center" style="margin:8px 0 0">32-second walkthrough</p>
      </div>
    </section>
    <section class="land-how" id="how">
      <h2 class="center">How it works</h2>
      ${STEPS.map(([img, t, d], i) => `<div class="how-row ${i % 2 ? 'flip' : ''}">
        <div class="how-shot"><div class="mini-phone"><img src="img/${img}.jpg" alt="${esc(t)} screen" loading="lazy"></div></div>
        <div class="how-text"><div class="eyebrow">Step ${i + 1}</div><h3>${esc(t)}</h3><p>${esc(d)}</p></div></div>`).join('')}
      <p class="small faint center">Screens show a sample release.</p>
    </section>
    <section class="land-faq">
      <h2 class="center">Questions</h2>
      ${FAQ.map(([q, a]) => `<details class="card"><summary>${esc(q)}</summary><p class="muted">${esc(a)}</p></details>`).join('')}
    </section>
    <section class="land-cta center">
      <h2>Your next release, one day at a time.</h2>
      <p class="muted">Free for 7 days, then $4.99/month or $50/year. Cancel anytime.</p>
      ${other}
    </section>
  </div>`;
  const jump = (sel) => (e) => { e.preventDefault(); document.querySelector(sel).scrollIntoView({ behavior: 'smooth' }); };
  $('#tohow').onclick = jump('#how');
  $('#totop') && ($('#totop').onclick = jump('#top'));
  window.scrollTo(0, 0);
}

function viewLogin() {
  authShell(`<form id="f" class="stack">
    <div class="field"><label for="id">Email or username</label><input class="input" id="id" autocomplete="username" required></div>
    <div class="field"><label for="pw">Password</label><input class="input" id="pw" type="password" autocomplete="current-password" required></div>
    <div class="err" id="err"></div>
    <button class="btn block">Log in</button>
    <div class="row spread small"><a href="#/forgot">Forgot password?</a><a href="#/signup">Create an account</a></div>
  </form>`, 'login');
  $('#f').addEventListener('submit', (e) => {
    e.preventDefault();
    busy(e.submitter || $('#f button'), async () => {
      try { await S.store.signIn($('#id').value.trim(), $('#pw').value); S.profile = null; go(''); }
      catch (err) { $('#err').textContent = err.message; }
    });
  });
}

function viewSignup() {
  authShell(`<form id="f" class="stack">
    <div class="field"><label for="un">Username</label><input class="input" id="un" autocomplete="username" required minlength="3" maxlength="30" pattern="[A-Za-z0-9_.\\-]+" title="Letters, numbers, dots, dashes and underscores"></div>
    <div class="field"><label for="em">Email</label><input class="input" id="em" type="email" autocomplete="email" required></div>
    <div class="field"><label for="pw">Password</label><input class="input" id="pw" type="password" autocomplete="new-password" minlength="6" required></div>
    <div class="err" id="err"></div>
    <button class="btn block">Create account</button>
    <p class="small muted center" style="margin:0">Free for 7 days, no card needed. Then $4.99/month or $50/year.</p>
    <div class="center small"><a href="#/login">Already have an account? Log in</a></div>
  </form>`, 'signup');
  $('#f').addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('#f button'), async () => {
      try {
        const r = await S.store.signUp({ username: $('#un').value.trim(), email: $('#em').value.trim(), password: $('#pw').value });
        if (r.needsConfirm) {
          $('#authcard').innerHTML = `<div class="center stack"><h2>Check your email</h2><p class="muted">We sent a confirmation link to <b>${esc($('#em')?.value || 'your inbox')}</b>. Tap it to finish setting up your account.</p></div>`;
        } else { S.profile = null; go(''); }
      } catch (err) { $('#err').textContent = err.message; }
    });
  });
}

function viewForgot() {
  authShell(`<form id="f" class="stack">
    <p class="muted" style="margin:0">Enter your email and we’ll send you a link to reset your password.</p>
    <div class="field"><label for="em">Email</label><input class="input" id="em" type="email" required></div>
    <div class="err" id="err"></div>
    <button class="btn block">Send reset link</button>
    <div class="center small"><a href="#/login">Back to log in</a></div>
  </form>`);
  $('#f').addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('#f button'), async () => {
      await S.store.resetPassword($('#em').value.trim());
      $('#authcard').innerHTML = '<div class="center stack"><h2>Check your email</h2><p class="muted">If there’s an account with that email, a reset link is on its way.</p><a class="btn ghost" href="#/login">Back to log in</a></div>';
    });
  });
}

function viewSetPassword() {
  authShell(`<form id="f" class="stack">
    <h2>Set your password</h2>
    <div class="field"><label for="pw">New password</label><input class="input" id="pw" type="password" minlength="6" autocomplete="new-password" required></div>
    <div class="field"><label for="pw2">Confirm password</label><input class="input" id="pw2" type="password" minlength="6" autocomplete="new-password" required></div>
    <div class="err" id="err"></div>
    <button class="btn block">Save password</button>
  </form>`);
  $('#f').addEventListener('submit', (e) => {
    e.preventDefault();
    if ($('#pw').value !== $('#pw2').value) { $('#err').textContent = 'Passwords don’t match.'; return; }
    busy($('#f button'), async () => { await S.store.updatePassword($('#pw').value); toast('Password saved.'); go(''); });
  });
}

// ======================================================================
// HOME / PROJECT VIEW
async function viewHome(pid) {
  S.projects = await S.store.listProjects();
  if (!S.projects.length) {
    shell(`<div class="empty">${record(120, true)}<h1>Start your first rollout</h1>
      <p class="muted" style="max-width:440px;margin:12px auto 24px">Set your release date and we’ll build a day-by-day plan to get you there, up to ${MAX_DAYS} days out.</p>
      <a class="btn" href="#/new">Plan a release</a></div>`, 'home');
    return;
  }
  const today = localToday();
  const upcoming = S.projects.filter(p => p.release_date >= today);
  S.project = S.projects.find(p => p.id === (pid || S.pid)) || upcoming[0] || S.projects[S.projects.length - 1];
  S.pid = S.project.id; ls.set('rollout-pid', S.pid);
  S.tasks = await S.store.listTasks(S.project.id);
  drawHome();
}

function drawHome() {
  const p = S.project, tasks = S.tasks, today = localToday();
  const d = diffDays(today, p.release_date);
  const done = tasks.filter(t => t.done).length;
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const todays = tasks.filter(t => t.due_date === today);
  const overdue = tasks.filter(t => t.due_date < today && !t.done);
  const notStarted = today < p.plan_start;

  const count = d > 0 ? `<div class="num">${d}</div><div class="lbl">${d === 1 ? 'Day' : 'Days'} out</div>`
    : d === 0 ? '<div class="num">Today</div><div class="lbl">Release day</div>'
      : '<div class="num">Out</div><div class="lbl">Released</div>';

  let todayBlock;
  if (todays.length) {
    todayBlock = todays.map(t => `
      <div class="card gold today-card">
        <div class="daybox"><div><span>${fmt(today, { weekday: 'short' }).toUpperCase()}</span><b>${fmt(today, { day: 'numeric' })}</b></div></div>
        <div><div class="eyebrow">Today’s task</div><div class="t ${t.done ? 'done-mark' : ''}">${esc(t.title)}</div><div class="row wrap" style="gap:8px">${chip(t.category)}${t.rushed ? '<span class="chip warn">Rushed</span>' : ''}</div></div>
        <a class="btn go" href="#/task/${t.id}">${t.done ? 'Done ✓' : 'Open task'}</a>
      </div>`).join('');
  } else if (notStarted) {
    todayBlock = `<div class="card gold" style="margin-top:16px"><div class="eyebrow">Plan starts ${fmt(p.plan_start, { weekday: 'long', month: 'long', day: 'numeric' })}</div><p class="muted" style="margin:6px 0 0">Your release is more than ${MAX_DAYS} days away. Your first task unlocks ${plural(diffDays(today, p.plan_start), 'day')} from now. You can look ahead below.</p></div>`;
  } else if (d < 0) {
    todayBlock = '<div class="card gold" style="margin-top:16px"><div class="eyebrow">It’s out</div><p style="margin:6px 0 0">This release is live. Start your next rollout whenever you’re ready.</p></div>';
  } else {
    todayBlock = '<div class="card" style="margin-top:16px"><p class="muted" style="margin:0">Nothing scheduled today. Add a task or get ahead on tomorrow’s.</p></div>';
  }

  shell(`
    <div class="pills">
      ${S.projects.map(x => `<button class="pill ${x.id === p.id ? 'on' : ''}" data-pid="${x.id}">${esc(x.title)}</button>`).join('')}
      <a class="pill add" href="#/new">+ New project</a>
    </div>
    <section class="hero">
      <div><div class="eyebrow">${esc(p.release_type || 'Release')}</div><h1>${esc(p.title)}</h1>
        <div class="meta">Release date: <b style="color:#fff">${fmt(p.release_date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</b></div></div>
      <div class="countdown">${count}</div>
      <div class="progress"><div class="row spread small"><span class="muted">${done} of ${tasks.length} tasks done</span><span class="muted">${pct}%</span></div><div class="bar"><i style="width:${pct}%"></i></div></div>
    </section>
    ${todayBlock}
    ${overdue.length ? `<div class="banner" style="margin-top:12px">${plural(overdue.length, 'earlier task')} still open. They’re marked in orange below.</div>` : ''}
    <div class="toolbar">
      <div class="seg"><button data-view="list" class="${S.view === 'list' ? 'on' : ''}">List</button><button data-view="month" class="${S.view === 'month' ? 'on' : ''}">Month</button></div>
      <div class="tools">
        <button class="btn sm quiet" id="add">+ Task</button>
        <button class="btn sm quiet" id="copy">Copy tasks</button>
        <button class="btn sm quiet" id="export">${isPaid(S.profile) ? 'Export' : 'Export \u{1F512}'}</button>
        <button class="icon-btn" id="settings" aria-label="Project settings">${ICON.gear}</button>
      </div>
    </div>
    <div id="cal">${S.view === 'month' ? monthHTML() : listHTML()}</div>
  `, 'home');

  on('[data-pid]', 'click', (e, el) => go('p/' + el.dataset.pid));
  on('[data-view]', 'click', (e, el) => { S.view = el.dataset.view; ls.set('rollout-view', S.view); drawHome(); });
  $('#add').onclick = () => addTaskModal();
  $('#copy').onclick = () => copyModal();
  $('#export').onclick = () => exportModal();
  $('#settings').onclick = () => settingsModal();
  bindCal();
}

function listHTML() {
  const today = localToday();
  let lastMonth = '';
  const rows = S.tasks.map(t => {
    const m = fmt(t.due_date, { month: 'long', year: 'numeric' });
    const head = m !== lastMonth ? `<div class="list-h">${esc(m)}</div>` : '';
    lastMonth = m;
    const cls = ['item', t.done && 'done', t.due_date === today && 'today', t.days_out === 0 && 'release', (!t.done && t.due_date < today) && 'overdue'].filter(Boolean).join(' ');
    return `${head}<div class="${cls}" data-task="${t.id}">
      <div class="it-date"><span>${fmt(t.due_date, { weekday: 'short' }).toUpperCase()}</span><b>${fmt(t.due_date, { day: 'numeric' })}</b></div>
      <div><div class="it-title">${esc(t.title)}</div><div class="it-sub">${chip(t.category)}<span>${outText(t.days_out)}</span>${t.rushed ? '<span class="chip warn">Rushed</span>' : ''}</div></div>
      <button class="tick ${t.done ? 'on' : ''}" data-tick="${t.id}" aria-label="${t.done ? 'Mark not done' : 'Mark done'}">${ICON.check}</button>
    </div>`;
  }).join('');
  return `<div class="list">${rows || '<div class="item">No tasks yet.</div>'}</div>`;
}

function monthHTML() {
  const p = S.project, today = localToday();
  const first = p.plan_start.slice(0, 7), last = p.release_date.slice(0, 7);
  if (!S.month || S.month < first || S.month > last) {
    const t7 = today.slice(0, 7);
    S.month = t7 < first ? first : t7 > last ? last : t7;
  }
  const [y, m] = S.month.split('-').map(Number);
  const start = `${S.month}-01`;
  const dow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const byDate = {};
  S.tasks.forEach(t => (byDate[t.due_date] ||= []).push(t));
  const cells = [];
  for (let i = 0; i < dow; i++) cells.push('<div class="cell out"></div>');
  for (let day = 1; day <= daysIn; day++) {
    const date = addDays(start, day - 1);
    const ts = byDate[date] || [];
    const cls = ['cell', ts.length && 'has', date === today && 'today', date === p.release_date && 'release', (date < p.plan_start || date > p.release_date) && 'out'].filter(Boolean).join(' ');
    cells.push(`<div class="${cls}" ${ts.length ? `data-task="${ts[0].id}"` : ''}><div class="n">${day}</div>${ts.map(t => `<div class="task ${t.done ? 'done' : ''}">${esc(t.title)}</div>`).join('')}</div>`);
  }
  while (cells.length % 7) cells.push('<div class="cell out"></div>');
  const prevM = S.month > first, nextM = S.month < last;
  return `<div class="month">
    <div class="month-h"><button class="icon-btn" data-mon="-1" ${prevM ? '' : 'disabled style="opacity:.3"'} aria-label="Previous month">${ICON.left}</button>
      <h3>${fmt(start, { month: 'long', year: 'numeric' })}</h3>
      <button class="icon-btn" data-mon="1" ${nextM ? '' : 'disabled style="opacity:.3"'} aria-label="Next month">${ICON.right}</button></div>
    <div class="grid">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(x => `<div class="dow">${x}</div>`).join('')}${cells.join('')}</div>
  </div>`;
}

function bindCal() {
  on('[data-task]', 'click', (e, el) => { if (!e.target.closest('[data-tick]')) go('task/' + el.dataset.task); }, $('#cal'));
  on('[data-tick]', 'click', async (e, el) => {
    e.stopPropagation();
    const t = S.tasks.find(x => x.id === el.dataset.tick);
    const done = !t.done;
    try { await S.store.updateTask(t.id, { done, done_at: done ? new Date().toISOString() : null }); t.done = done; drawHome(); if (done) toast('Nice. One step closer.'); }
    catch (err) { fail(err); }
  }, $('#cal'));
  on('[data-mon]', 'click', (e, el) => {
    const [y, m] = S.month.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + Number(el.dataset.mon), 1));
    S.month = d.toISOString().slice(0, 7);
    $('#cal').innerHTML = monthHTML(); bindCal();
  }, $('#cal'));
}

// ---------- modals ----------
function addTaskModal(defaultDate) {
  const p = S.project, today = localToday();
  const inPlan = new Set(S.tasks.map(t => t.key));
  const lib = [...TASKS.filter(t => !t.pin), ...EVERGREEN];
  const groups = Object.entries(CATEGORIES).map(([k, c]) => {
    const items = lib.filter(t => t.cat === k);
    return items.length ? `<optgroup label="${esc(c.label)}">${items.map(t => `<option value="${t.key}">${esc(t.title)}${inPlan.has(t.key) && !t.key.startsWith('eg_') ? ' (in plan)' : ''}</option>`).join('')}</optgroup>` : '';
  }).join('');
  const def = defaultDate || (today >= p.plan_start && today <= p.release_date ? today : p.plan_start);
  modal('Add a task', `<form id="af" class="stack">
    <div class="field"><label>From the task library</label><select class="input" id="lib"><option value="">Custom task</option>${groups}</select></div>
    <div class="field"><label>Title</label><input class="input" id="tt" required></div>
    <div class="field"><label>Details</label><textarea class="input" id="td" placeholder="Optional"></textarea></div>
    <div class="row" style="gap:12px">
      <div class="field" style="flex:1;margin:0"><label>Date</label><input class="input" type="date" id="dt" value="${def}" required></div>
      <div class="field" style="flex:1;margin:0"><label>Category</label><select class="input" id="tc">${Object.entries(CATEGORIES).map(([k, c]) => `<option value="${k}">${esc(c.label)}</option>`).join('')}</select></div>
    </div>
    <button class="btn block">Add task</button></form>`, (root, close) => {
    let steps = [];
    $('#lib', root).onchange = (e) => {
      const t = lib.find(x => x.key === e.target.value);
      if (!t) { steps = []; return; }
      $('#tt', root).value = t.title; $('#td', root).value = t.desc; $('#tc', root).value = t.cat; steps = t.steps || [];
    };
    $('#af', root).onsubmit = (e) => {
      e.preventDefault();
      busy($('#af button', root), async () => {
        const due = $('#dt', root).value;
        const key = $('#lib', root).value || null;
        const t = await S.store.addTask({
          project_id: p.id, due_date: due, days_out: diffDays(due, p.release_date), key,
          title: $('#tt', root).value.trim(), description: $('#td', root).value.trim(), category: $('#tc', root).value,
          steps: steps.map(s => ({ text: s, done: false })), evergreen: !!key?.startsWith('eg_'), rushed: false, done: false,
        });
        S.tasks.push(t); S.tasks.sort((a, b) => a.due_date.localeCompare(b.due_date));
        close(); drawHome(); toast('Task added.');
      });
    };
  });
}

function copyModal() {
  const p = S.project;
  const others = S.projects.filter(x => x.id !== p.id);
  if (!others.length) {
    modal('Copy tasks', `<p class="muted">Create another project first, then you can copy tasks from <b>${esc(p.title)}</b> into it.</p><a class="btn block" href="#/new" data-close>New project</a>`);
    return;
  }
  modal('Copy tasks', `<form id="cf" class="stack">
    <div class="field"><label>Copy to</label><select class="input" id="to">${others.map(o => `<option value="${o.id}">${esc(o.title)} (${fmt(o.release_date)})</option>`).join('')}</select></div>
    <div class="field"><label>Timing</label>
      <label class="check"><input type="radio" name="mode" value="rel" checked><span>Same number of days before release</span></label>
      <label class="check"><input type="radio" name="mode" value="abs"><span>Same calendar dates</span></label></div>
    <div class="row spread"><label style="margin:0">Tasks</label><label class="check small" style="margin:0"><input type="checkbox" id="all"><span>Select all</span></label></div>
    <div class="picklist">${S.tasks.map(t => `<label class="check"><input type="checkbox" value="${t.id}"><span><b>${fmt(t.due_date)}</b> · ${esc(t.title)}</span></label>`).join('')}</div>
    <button class="btn block">Copy selected tasks</button></form>`, (root, close) => {
    $('#all', root).onchange = (e) => $$('.picklist input', root).forEach(i => { i.checked = e.target.checked; });
    $('#cf', root).onsubmit = (e) => {
      e.preventDefault();
      const ids = $$('.picklist input:checked', root).map(i => i.value);
      if (!ids.length) return toast('Pick at least one task.', true);
      const target = others.find(o => o.id === $('#to', root).value);
      const mode = root.querySelector('input[name=mode]:checked').value;
      busy($('#cf button', root), async () => {
        const rows = S.tasks.filter(t => ids.includes(t.id)).map(t => {
          const due = mode === 'rel' ? addDays(target.release_date, -t.days_out) : t.due_date;
          return { project_id: target.id, due_date: due, days_out: diffDays(due, target.release_date), key: t.key, title: t.title,
            category: t.category, description: t.description, steps: normSteps(t.steps).map(s => ({ text: s.text, done: false })),
            evergreen: t.evergreen, rushed: false, done: false };
        });
        await S.store.addTasks(rows);
        close(); toast(`Copied ${plural(rows.length, 'task')} to ${target.title}.`);
      });
    };
  });
}

function exportModal() {
  if (!isPaid(S.profile)) {
    modal('Export calendar', `<div class="stack center"><div style="display:flex;justify-content:center">${record(80)}</div>
      <p style="margin:0">Exporting your rollout as a JPG or PDF is for members.</p>
      <p class="muted small" style="margin:0">Subscribe for $4.99/month or $50/year to download your calendar and share it with your team.</p>
      <a class="btn block" href="#/subscribe" data-close>See plans</a></div>`);
    return;
  }
  modal('Export calendar', `<p class="muted" style="margin-top:0">Share <b>${esc(S.project.title)}</b> with your team.</p>
    <div class="stack"><button class="btn block" id="jpg">Download JPG</button><button class="btn ghost block" id="pdf">Download PDF</button>
    <p class="small faint center" style="margin:0">The JPG matches the app’s look for phones and group chats. The PDF is white so it prints cleanly.</p></div>`, (root) => {
    const run = (kind, btn) => busy(btn, async () => {
      const mod = await import('./export.js');
      await (kind === 'jpg' ? mod.exportJPG : mod.exportPDF)(S.project, S.tasks);
    });
    $('#jpg', root).onclick = (e) => run('jpg', e.currentTarget);
    $('#pdf', root).onclick = (e) => run('pdf', e.currentTarget);
  });
}

function settingsModal() {
  const p = S.project;
  modal('Project settings', `<form id="sf" class="stack">
    <div class="field"><label>Title</label><input class="input" id="st" value="${esc(p.title)}" required></div>
    <div class="field"><label>Type</label><select class="input" id="sy">${typeOptions(p.release_type)}</select></div>
    <div class="field"><label>Release date</label><input class="input" type="date" id="sd" value="${p.release_date}" required>
      <p class="small faint" style="margin:6px 0 0">Changing the date moves every task with it, so your plan stays the same distance from release.</p></div>
    <button class="btn block">Save changes</button>
    <button type="button" class="btn danger block" id="del">Delete project</button></form>`, (root, close) => {
    $('#sf', root).onsubmit = (e) => {
      e.preventDefault();
      busy($('#sf button', root), async () => {
        const nd = $('#sd', root).value;
        const shift = diffDays(p.release_date, nd);
        S.project = await S.store.updateProject(p.id, { title: $('#st', root).value.trim(), release_type: $('#sy', root).value, release_date: nd, plan_start: addDays(p.plan_start, shift) }, shift);
        close(); toast('Saved.'); viewHome(p.id);
      });
    };
    $('#del', root).onclick = () => {
      if (!confirm(`Delete "${p.title}" and all of its tasks? This can’t be undone.`)) return;
      busy($('#del', root), async () => { await S.store.deleteProject(p.id); S.pid = null; close(); toast('Project deleted.'); go(''); });
    };
  });
}

const TYPES = ['Single', 'EP', 'Album', 'Mixtape', 'Music video', 'Other'];
const typeOptions = (sel) => TYPES.map(t => `<option ${t === sel ? 'selected' : ''}>${t}</option>`).join('');

// ======================================================================
// NEW PROJECT
function viewNew() {
  const today = localToday();
  shell(`<div class="task-page">
    <div class="eyebrow">New project</div><h1>Plan a release</h1>
    <form id="nf" class="card stack">
      <div class="field"><label for="nt">Release title</label><input class="input" id="nt" placeholder="Song, EP or album title" required></div>
      <div class="field"><label for="ny">Type</label><select class="input" id="ny">${typeOptions('Single')}</select></div>
      <div class="field"><label for="nd">Release date</label><input class="input" type="date" id="nd" min="${today}" value="${addDays(today, MAX_DAYS)}" required></div>
      <div class="banner" id="preview"></div>
      <button class="btn block big-done">Build my rollout</button>
    </form></div>`, 'home');
  const preview = () => {
    const d = $('#nd').value;
    if (!d || d < today) { $('#preview').textContent = 'Pick a release date today or later.'; return; }
    const plan = generatePlan(today, d);
    $('#preview').innerHTML = `${plural(plan.tasks.length, 'daily task')} from <b>${fmt(plan.planStart, { month: 'long', day: 'numeric' })}</b> to release day.${plan.warning ? '<br>' + esc(plan.warning) : ''}`;
  };
  $('#nd').oninput = preview; preview();
  $('#nf').onsubmit = (e) => {
    e.preventDefault();
    busy($('#nf button'), async () => {
      const { project, plan } = await S.store.createProject({ title: $('#nt').value.trim(), release_type: $('#ny').value, release_date: $('#nd').value });
      S.pid = project.id; ls.set('rollout-pid', S.pid);
      toast(plan.warning || `Your ${plural(plan.tasks.length, 'day')} plan is ready.`);
      go('p/' + project.id);
    });
  };
}

// ======================================================================
// TASK DETAIL
async function viewTask(id) {
  const t = await S.store.getTask(id);
  if (!S.projects.length) S.projects = await S.store.listProjects();
  const p = S.projects.find(x => x.id === t.project_id);
  const siblings = (S.project?.id === p.id && S.tasks.length) ? S.tasks : await S.store.listTasks(p.id);
  S.project = p; S.tasks = siblings;
  const idx = siblings.findIndex(x => x.id === t.id);
  const prev = siblings[idx - 1], next = siblings[idx + 1];
  const steps = normSteps(t.steps);
  const today = localToday();
  const when = t.due_date === today ? 'Today' : fmt(t.due_date, { weekday: 'long', month: 'long', day: 'numeric' });

  shell(`<div class="task-page">
    <div class="task-top"><a href="#/p/${p.id}" class="row muted" style="gap:6px">${ICON.left}${esc(p.title)}</a><span class="small muted">Day ${idx + 1} of ${siblings.length}</span></div>
    <div class="eyebrow">${esc(when)} · ${outText(t.days_out)}</div>
    <h1>${esc(t.title)}</h1>
    <div class="row wrap" style="gap:8px;margin-bottom:18px">${chip(t.category)}${t.rushed ? '<span class="chip warn">Rushed: less lead time than ideal</span>' : ''}${t.done ? '<span class="chip ok">Done</span>' : ''}</div>
    ${t.description ? `<p class="desc">${esc(t.description)}</p>` : ''}
    ${steps.length ? `<div class="card" style="margin:20px 0"><div class="eyebrow" style="margin-bottom:6px">Checklist</div><ul class="steps">${steps.map((s, i) => `<li class="${s.done ? 'done' : ''}"><label class="check"><input type="checkbox" data-step="${i}" ${s.done ? 'checked' : ''}><span>${esc(s.text)}</span></label></li>`).join('')}</ul></div>` : ''}
    <div class="field"><label for="notes">Notes</label><textarea class="input" id="notes" placeholder="Links, contacts, ideas…">${esc(t.notes || '')}</textarea></div>
    <div class="stack" style="margin-top:18px">
      <button class="btn block big-done" id="done">${t.done ? 'Mark as not done' : 'Mark as done'}</button>
      <div class="row" style="gap:10px"><button class="btn quiet" style="flex:1" id="move">Move date</button><button class="btn quiet" style="flex:1" id="edit">Edit</button><button class="btn danger" id="del">Delete</button></div>
    </div>
    <div class="navpair">
      ${prev ? `<a href="#/task/${prev.id}">← ${fmt(prev.due_date)}<b>${esc(prev.title)}</b></a>` : '<span></span>'}
      ${next ? `<a class="next" href="#/task/${next.id}">${fmt(next.due_date)} →<b>${esc(next.title)}</b></a>` : '<span></span>'}
    </div></div>`, 'home');

  const save = async (fields) => { Object.assign(t, await S.store.updateTask(t.id, fields)); const i = S.tasks.findIndex(x => x.id === t.id); if (i > -1) S.tasks[i] = t; };
  on('[data-step]', 'change', async (e, el) => {
    steps[Number(el.dataset.step)].done = el.checked;
    el.closest('li').classList.toggle('done', el.checked);
    try { await save({ steps }); } catch (err) { fail(err); }
  });
  $('#notes').addEventListener('change', async (e) => { try { await save({ notes: e.target.value }); toast('Notes saved.'); } catch (err) { fail(err); } });
  $('#done').onclick = (e) => busy(e.currentTarget, async () => {
    const done = !t.done;
    await save({ done, done_at: done ? new Date().toISOString() : null });
    if (done) toast(next ? 'Done. See you tomorrow.' : 'Done. That’s the whole plan!');
    viewTask(t.id);
  });
  $('#move').onclick = () => modal('Move task', `<form id="mf" class="stack"><div class="field"><label>New date</label><input type="date" class="input" id="md" value="${t.due_date}" required></div><button class="btn block">Move</button></form>`, (root, close) => {
    $('#mf', root).onsubmit = (e) => { e.preventDefault(); busy($('#mf button', root), async () => { const d = $('#md', root).value; await save({ due_date: d, days_out: diffDays(d, p.release_date) }); S.tasks.sort((a, b) => a.due_date.localeCompare(b.due_date)); close(); viewTask(t.id); }); };
  });
  $('#edit').onclick = () => modal('Edit task', `<form id="ef" class="stack">
      <div class="field"><label>Title</label><input class="input" id="et" value="${esc(t.title)}" required></div>
      <div class="field"><label>Details</label><textarea class="input" id="ed">${esc(t.description || '')}</textarea></div>
      <div class="field"><label>Category</label><select class="input" id="ec">${Object.entries(CATEGORIES).map(([k, c]) => `<option value="${k}" ${k === t.category ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select></div>
      <button class="btn block">Save</button></form>`, (root, close) => {
    $('#ef', root).onsubmit = (e) => { e.preventDefault(); busy($('#ef button', root), async () => { await save({ title: $('#et', root).value.trim(), description: $('#ed', root).value.trim(), category: $('#ec', root).value }); close(); viewTask(t.id); }); };
  });
  $('#del').onclick = (e) => {
    if (!confirm('Delete this task?')) return;
    busy(e.currentTarget, async () => { await S.store.deleteTask(t.id); S.tasks = S.tasks.filter(x => x.id !== t.id); toast('Task deleted.'); go('p/' + p.id); });
  };
}

// ======================================================================
// TODAY (all projects)
async function viewToday() {
  const tasks = await S.store.todayTasks();
  const today = localToday();
  shell(`<div class="task-page">
    <div class="eyebrow">${fmt(today, { weekday: 'long', month: 'long', day: 'numeric' })}</div><h1>Today</h1>
    ${tasks.length ? `<div class="list" style="margin-top:18px">${tasks.map(t => `<div class="item ${t.done ? 'done' : ''}" data-task="${t.id}">
        <div class="it-date"><span>OUT</span><b>${t.days_out}</b></div>
        <div><div class="it-title">${esc(t.title)}</div><div class="it-sub">${chip(t.category)}<span>${esc(t.projects?.title || '')}</span></div></div>
        <span class="tick ${t.done ? 'on' : ''}">${ICON.check}</span></div>`).join('')}</div>`
    : `<div class="empty">${record(90)}<p class="muted">No tasks today. Enjoy it, or get ahead on tomorrow.</p><a class="btn ghost" href="#/">Go to your plans</a></div>`}
  </div>`, 'today');
  on('[data-task]', 'click', (e, el) => go('task/' + el.dataset.task));
}

// ======================================================================
// ACCOUNT, BILLING, NOTIFICATIONS
async function viewAccount() {
  S.profile = await S.store.loadProfile();
  const p = S.profile;
  let plan;
  if (p.comped) plan = `<span class="chip ok">Free access${p.is_admin ? ' · Owner' : ' · Beta'}</span>`;
  else if (inTrial(p)) plan = `<span class="chip">Free trial</span><span class="small muted">${plural(trialDaysLeft(p), 'day')} left, ends ${fmt(new Date(p.trial_ends_at).toLocaleDateString('en-CA'), { month: 'long', day: 'numeric' })}</span>`;
  else if (isPaid(p)) plan = `<span class="chip ok">${p.plan === 'annual' ? 'Annual' : 'Monthly'} · ${esc(p.subscription_status)}</span>${p.current_period_end ? `<span class="small muted">Renews ${fmt(p.current_period_end.slice(0, 10), { month: 'long', day: 'numeric', year: 'numeric' })}</span>` : ''}`;
  else plan = `<span class="chip warn">${p.subscription_status === 'none' ? (p.trial_ends_at ? 'Trial ended' : 'No subscription') : esc(p.subscription_status)}</span>`;

  shell(`<div class="task-page stack">
    <div><div class="eyebrow">Account</div><h1>${esc(p.username)}</h1><p class="muted" style="margin:6px 0 0">${esc(p.email)}</p></div>
    <div class="card stack"><h3>Membership</h3><div class="row wrap">${plan}</div>
      <div class="row wrap">${!p.comped && p.stripe_customer_id ? '<button class="btn ghost sm" id="portal">Manage billing</button>' : ''}${!isPaid(p) ? '<a class="btn sm" href="#/subscribe">Subscribe</a>' : ''}</div></div>
    <div class="card stack"><h3>Daily reminders</h3>
      <p class="muted" style="margin:0">Get a push notification at 8:00 AM your time when a new task is ready.</p>
      <div id="push" class="row wrap"><span class="small muted">Checking…</span></div>
      ${isIOS() && !isStandalone() ? '<p class="small banner" style="margin:0">On iPhone: tap Share, then Add to Home Screen. Open 90-Day Rollout from your Home Screen to turn on reminders.</p>' : ''}
      <p class="small faint" style="margin:0">Time zone: ${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)}</p></div>
    <div class="card stack"><h3>Password</h3><button class="btn ghost sm" id="pw" style="align-self:flex-start">Change password</button></div>
    <button class="btn danger" id="out">Log out</button>
  </div>`, 'account');

  $('#portal') && ($('#portal').onclick = (e) => busy(e.currentTarget, () => S.store.portal()));
  $('#out').onclick = async () => { await S.store.signOut(); S.profile = null; go('login'); };
  $('#pw').onclick = () => modal('Change password', `<form id="cp" class="stack"><div class="field"><label>New password</label><input type="password" class="input" id="np" minlength="6" required autocomplete="new-password"></div><button class="btn block">Save</button></form>`, (root, close) => {
    $('#cp', root).onsubmit = (e) => { e.preventDefault(); busy($('#cp button', root), async () => { await S.store.updatePassword($('#np', root).value); close(); toast('Password updated.'); }); };
  });
  drawPush();
}

async function drawPush() {
  const box = $('#push'); if (!box) return;
  const st = S.store.demo ? 'demo' : await pushStatus();
  const map = {
    on: '<span class="chip ok">On for this device</span><button class="btn ghost sm" id="ptest">Send a test</button><button class="btn quiet sm" id="poff">Turn off</button>',
    off: '<button class="btn sm" id="pon">Turn on reminders</button>',
    blocked: '<span class="chip warn">Blocked in your settings</span>',
    unsupported: `<span class="chip warn">${isIOS() ? 'Add to Home Screen first' : 'Not supported in this browser'}</span>`,
    demo: '<span class="chip warn">Available once deployed</span>',
  };
  box.innerHTML = map[st];
  $('#pon') && ($('#pon').onclick = (e) => busy(e.currentTarget, async () => { await enablePush(S.store); toast('Reminders are on. See you at 8.'); drawPush(); }));
  $('#poff') && ($('#poff').onclick = (e) => busy(e.currentTarget, async () => { await disablePush(S.store); toast('Reminders off for this device.'); drawPush(); }));
  $('#ptest') && ($('#ptest').onclick = (e) => busy(e.currentTarget, async () => { const r = await S.store.testPush(); toast(r.sent ? 'Test sent.' : 'No devices found. Turn reminders off and on again.'); }));
}

function viewSubscribe() {
  const pr = S.store.cfg?.prices || {};
  const trial = S.store.cfg?.trialDays;
  shell(`<div style="max-width:760px;margin:0 auto">
    <div class="center"><div class="eyebrow">Membership</div><h1>Go gold</h1>
      <p class="muted" style="max-width:520px;margin:10px auto 0">One task a day, every day, until release day. Unlimited projects and calendars.${trial ? ` Start with a ${trial}-day free trial.` : ''}</p>
      ${inTrial(S.profile) ? `<div class="banner" style="margin-top:16px">You have ${plural(trialDaysLeft(S.profile), 'day')} left in your free trial. Subscribe now and your plan carries on without a break.</div>`
        : (!isPaid(S.profile) && S.profile?.trial_ends_at) ? '<div class="banner" style="margin-top:16px">Your free trial has ended. Your projects and tasks are saved. Subscribe to pick up right where you left off.</div>' : ''}</div>
    <div class="plans">
      <div class="card plan"><div class="eyebrow">Monthly</div><div class="price">$4.99</div><div class="per">${esc(pr.monthly || 'per month')}</div><button class="btn block" data-plan="monthly">Choose monthly</button></div>
      <div class="card plan featured gold"><div class="ribbon">SAVE 16%</div><div class="eyebrow">Annual</div><div class="price">$50</div><div class="per">${esc(pr.annual || 'per year')}</div><button class="btn block" data-plan="annual">Choose annual</button></div>
    </div>
    <ul class="perks"><li>A custom workback plan for every release, up to ${MAX_DAYS} days out</li><li>A push notification at 8:00 AM with the day’s task</li><li>Unlimited projects, copy tasks between them</li><li>Export your calendar as a JPG or PDF for your team</li></ul>
    <p class="small faint center">Pay with card, Apple Pay, Google Pay or Cash App Pay. Cancel anytime from your account.</p>
    <p class="center small"><a href="#/account">Account</a></p>
  </div>`, 'account');
  on('[data-plan]', 'click', (e, el) => busy(el, () => S.store.checkout(el.dataset.plan)));
}

async function viewWelcome() {
  shell(`<div class="empty">${record(110, true)}<h1>Welcome to the club</h1><p class="muted" id="wmsg">Confirming your membership…</p></div>`);
  for (let i = 0; i < 8; i++) {
    S.profile = await S.store.loadProfile();
    if (isPaid(S.profile)) break;
    await new Promise(r => setTimeout(r, 2000));
  }
  if (!$('#wmsg')) return;
  if (isPaid(S.profile)) { $('#wmsg').innerHTML = 'You’re in. Let’s plan a release.<br><br><a class="btn" href="#/">Get started</a>'; }
  else { $('#wmsg').innerHTML = 'Payment received. Your account will update in a minute. <a href="#/account">Check your account</a>.'; }
}

// ======================================================================
// ADMIN
async function viewAdmin() {
  if (!S.profile?.is_admin) return go('');
  const users = await S.store.adminUsers();
  const paid = users.filter(u => ['active', 'trialing'].includes(u.subscription_status) && !u.comped).length;
  const comped = users.filter(u => u.comped).length;
  const trials = users.filter(u => inTrial(u)).length;
  shell(`<div class="stack">
    <div><div class="eyebrow">Admin</div><h1>Users</h1></div>
    <div class="stats"><div class="card stat"><b>${users.length}</b><span>Accounts</span></div><div class="card stat"><b>${paid}</b><span>Paying</span></div><div class="card stat"><b>${trials}</b><span>On trial</span></div><div class="card stat"><b>${comped}</b><span>Free / beta</span></div></div>
    <form id="inv" class="card stack"><h3>Invite a beta tester</h3>
      <p class="small muted" style="margin:0">They get free access. Leave the password blank to email them an invite link, or set a temporary password to share yourself.</p>
      <div class="row wrap" style="gap:10px;align-items:flex-end">
        <div style="flex:2;min-width:200px"><label>Email</label><input class="input" id="ie" type="email" required></div>
        <div style="flex:1;min-width:140px"><label>Username</label><input class="input" id="iu" placeholder="optional"></div>
        <div style="flex:1;min-width:140px"><label>Temp password</label><input class="input" id="ip" type="text" placeholder="optional" autocomplete="off"></div>
        <button class="btn">Invite</button></div></form>
    <div class="card table-wrap"><table class="table"><thead><tr><th>User</th><th>Status</th><th>Joined</th><th>Free access</th></tr></thead><tbody>
      ${users.map(u => `<tr><td><b>${esc(u.username)}</b><div class="small muted">${esc(u.email)}</div></td>
        <td>${u.is_admin ? '<span class="chip">Owner</span>' : u.comped ? '<span class="chip ok">Beta</span>' : ['active', 'trialing'].includes(u.subscription_status) ? `<span class="chip ok">${esc(u.plan || 'paid')}</span>` : inTrial(u) ? `<span class="chip">Trial \u00b7 ${trialDaysLeft(u)}d left</span>` : `<span class="chip warn">${u.trial_ends_at ? 'Trial ended' : esc(u.subscription_status)}</span>`}</td>
        <td class="small muted">${u.created_at ? fmt(u.created_at.slice(0, 10)) : ''}</td>
        <td>${u.is_admin ? '' : `<label class="check"><input type="checkbox" data-comp="${u.id}" ${u.comped ? 'checked' : ''}><span class="small">Free</span></label>`}</td></tr>`).join('')}
    </tbody></table></div></div>`, 'admin');

  $('#inv').onsubmit = (e) => {
    e.preventDefault();
    busy($('#inv button'), async () => {
      const r = await S.store.adminInvite({ email: $('#ie').value.trim(), username: $('#iu').value.trim(), password: $('#ip').value });
      toast(r.method === 'email' ? 'Invite sent.' : 'Beta account created.');
      viewAdmin();
    });
  };
  on('[data-comp]', 'change', async (e, el) => {
    try { await S.store.adminSetComped(el.dataset.comp, el.checked); toast(el.checked ? 'Free access on.' : 'Free access off.'); } catch (err) { el.checked = !el.checked; fail(err); }
  });
}

// ======================================================================
// ROUTER
async function render() {
  $$('.modal-bg').forEach(m => m.remove()); // close any open sheet when the page changes
  const raw = location.hash.replace(/^#\/?/, '');
  const parts = raw.split('?')[0].split('/').filter(Boolean);
  const route = parts[0] || '';
  try {
    const session = await S.store.session();
    const pub = { login: viewLogin, signup: viewSignup, forgot: viewForgot };
    if (!session) return pub[route] ? pub[route]() : go('login');
    if (pub[route]) return go('');
    if (!S.profile) S.profile = await S.store.loadProfile();
    if (route === 'set-password') return viewSetPassword();
    if (!hasAccess(S.profile) && !['account', 'subscribe', 'welcome'].includes(route)) return go('subscribe');
    switch (route) {
      case '': return viewHome();
      case 'p': return viewHome(parts[1]);
      case 'task': return viewTask(parts[1]);
      case 'today': return viewToday();
      case 'new': return viewNew();
      case 'account': return viewAccount();
      case 'subscribe': return viewSubscribe();
      case 'welcome': return viewWelcome();
      case 'admin': return viewAdmin();
      default: return go('');
    }
  } catch (e) {
    console.error(e);
    shell(`<div class="empty"><h2>Something went sideways</h2><p class="muted">${esc(e.message)}</p><a class="btn ghost" href="#/">Back home</a></div>`);
  }
}

(async function boot() {
  S.store = await createStore();
  await S.store.session(); // lets Supabase read tokens from invite / reset / confirm links first
  const flow = new URLSearchParams(location.search).get('flow');
  if (flow || /access_token|error_description/.test(location.hash)) {
    history.replaceState(null, '', location.pathname + (flow === 'set-password' ? '#/set-password' : '#/'));
  }
  S.store.onAuth((event) => {
    if (event === 'PASSWORD_RECOVERY') go('set-password');
    if (event === 'SIGNED_OUT') { S.profile = null; }
  });
  window.addEventListener('hashchange', render);
  registerSW();
  render();
})();
