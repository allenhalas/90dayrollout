// Data layer. Uses Supabase + Netlify functions when configured; otherwise a
// local "preview mode" store in localStorage so the app can be tried anywhere.
import { generatePlan, addDays, diffDays, localToday } from './planner.js';

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36));
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Chicago';

// Paid = full access including exports. Trial = everything except exports, for 7 days, no card.
export const isPaid = (p) =>
  !!p && (p.comped || p.is_admin || ['active', 'trialing'].includes(p.subscription_status));
export const inTrial = (p) =>
  !!p && !isPaid(p) && !!p.trial_ends_at && new Date(p.trial_ends_at) > new Date();
export const trialDaysLeft = (p) =>
  inTrial(p) ? Math.max(1, Math.ceil((new Date(p.trial_ends_at) - new Date()) / 86400000)) : 0;
export const hasAccess = (p) => isPaid(p) || inTrial(p);

function planToRows(projectId, userId, plan) {
  return plan.tasks.map(t => ({
    project_id: projectId, user_id: userId, due_date: t.date, days_out: t.days_out, key: t.key,
    title: t.title, category: t.category, description: t.description,
    steps: t.steps.map(s => ({ text: s, done: false })), evergreen: t.evergreen, rushed: t.rushed, done: false,
  }));
}

export function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const el = document.createElement('script');
    el.src = src; el.onload = resolve; el.onerror = () => reject(new Error(`Couldn't load ${src}`));
    document.head.appendChild(el);
  });
}

export async function createStore() {
  let cfg = null;
  try {
    const r = await fetch('/.netlify/functions/config', { cache: 'no-store' });
    if (r.ok && (r.headers.get('content-type') || '').includes('json')) cfg = await r.json();
  } catch { /* not on Netlify */ }
  if (cfg?.supabaseUrl && cfg?.supabaseAnonKey) {
    await loadScript('vendor/supabase.js');
    const { createClient } = window.supabase;
    return new SupabaseStore(cfg, createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, detectSessionInUrl: true } }));
  }
  return new DemoStore();
}

// ======================================================================
class SupabaseStore {
  constructor(cfg, sb) { this.cfg = cfg; this.sb = sb; this.demo = false; this.profile = null; }

  async fn(name, { method = 'POST', body } = {}) {
    const { data } = await this.sb.auth.getSession();
    const res = await fetch(`/.netlify/functions/${name}`, {
      method,
      headers: { 'content-type': 'application/json', ...(data.session ? { authorization: `Bearer ${data.session.access_token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'Something went wrong.');
    return out;
  }
  t(res) { if (res.error) throw new Error(res.error.message); return res.data; }

  // ---------- auth ----------
  async session() { return (await this.sb.auth.getSession()).data.session; }
  onAuth(cb) { this.sb.auth.onAuthStateChange((event, session) => cb(event, session)); }
  async signUp({ email, password, username }) {
    const ok = this.t(await this.sb.rpc('username_available', { name: username }));
    if (!ok) throw new Error('That username is taken.');
    const res = this.t(await this.sb.auth.signUp({
      email, password,
      options: { data: { username, timezone: tz() }, emailRedirectTo: `${location.origin}/?flow=confirmed` },
    }));
    return { needsConfirm: !res.session };
  }
  async signIn(identifier, password) {
    if (identifier.includes('@')) {
      const r = await this.sb.auth.signInWithPassword({ email: identifier.trim(), password });
      if (r.error) throw new Error('That email and password don’t match.');
      return;
    }
    const s = await this.fn('login-username', { body: { username: identifier, password } });
    this.t(await this.sb.auth.setSession(s));
  }
  async signOut() { this.profile = null; await this.sb.auth.signOut(); }
  async resetPassword(email) {
    this.t(await this.sb.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/?flow=set-password` }));
  }
  async updatePassword(password) { this.t(await this.sb.auth.updateUser({ password })); }

  // ---------- profile ----------
  async loadProfile() {
    const s = await this.session(); if (!s) return null;
    this.profile = this.t(await this.sb.from('profiles').select('*').eq('id', s.user.id).single());
    if (this.profile.timezone !== tz()) {
      await this.sb.from('profiles').update({ timezone: tz() }).eq('id', s.user.id);
      this.profile.timezone = tz();
    }
    if (!this.profile.crm_synced) this.fn('crm-sync').catch(() => {});
    return this.profile;
  }

  // ---------- projects ----------
  async listProjects() { return this.t(await this.sb.from('projects').select('*').order('release_date')); }
  async createProject({ title, release_type, release_date }) {
    const plan = generatePlan(localToday(), release_date);
    const s = await this.session();
    const project = this.t(await this.sb.from('projects').insert({
      user_id: s.user.id, title, release_type, release_date, plan_start: plan.planStart,
    }).select().single());
    this.t(await this.sb.from('tasks').insert(planToRows(project.id, s.user.id, plan)));
    return { project, plan };
  }
  async updateProject(id, fields, shiftDays = 0) {
    const p = this.t(await this.sb.from('projects').update(fields).eq('id', id).select().single());
    if (shiftDays) {
      const tasks = await this.listTasks(id);
      for (const t of tasks) await this.sb.from('tasks').update({ due_date: addDays(t.due_date, shiftDays) }).eq('id', t.id);
    }
    return p;
  }
  async deleteProject(id) { this.t(await this.sb.from('projects').delete().eq('id', id)); }

  // ---------- tasks ----------
  async listTasks(projectId) { return this.t(await this.sb.from('tasks').select('*').eq('project_id', projectId).order('due_date').order('created_at')); }
  async getTask(id) { return this.t(await this.sb.from('tasks').select('*').eq('id', id).single()); }
  async updateTask(id, fields) { return this.t(await this.sb.from('tasks').update(fields).eq('id', id).select().single()); }
  async deleteTask(id) { this.t(await this.sb.from('tasks').delete().eq('id', id)); }
  async addTask(task) {
    const s = await this.session();
    return this.t(await this.sb.from('tasks').insert({ ...task, user_id: s.user.id }).select().single());
  }
  async addTasks(rows) {
    const s = await this.session();
    return this.t(await this.sb.from('tasks').insert(rows.map(r => ({ ...r, user_id: s.user.id }))).select());
  }
  async todayTasks() {
    return this.t(await this.sb.from('tasks').select('*, projects(title)').eq('due_date', localToday()).order('created_at'));
  }

  // ---------- billing / push / admin ----------
  async checkout(plan) { location.href = (await this.fn('checkout', { body: { plan } })).url; }
  async portal() { location.href = (await this.fn('portal')).url; }
  vapidKey() { return this.cfg.vapidPublicKey; }
  async savePush(subscription) { return this.fn('push-subscribe', { body: { subscription, timezone: tz() } }); }
  async removePush(endpoint) { return this.fn('push-subscribe', { method: 'DELETE', body: { endpoint } }); }
  async testPush() { return this.fn('push-subscribe', { method: 'PUT', body: {} }); }
  async adminUsers() { return (await this.fn('admin', { method: 'GET' })).users; }
  async adminInvite(data) { return this.fn('admin', { body: data }); }
  async adminSetComped(id, comped) { return this.fn('admin', { method: 'PATCH', body: { id, comped } }); }
}

// ======================================================================
const KEY = 'rollout-preview-v1';
class DemoStore {
  constructor() {
    this.demo = true;
    this.cfg = { prices: { monthly: '$4.99/month', annual: '$50/year' } };
    this.listeners = [];
    try { this.db = JSON.parse(localStorage.getItem(KEY)) || null; } catch { this.db = null; }
    if (!this.db) this.db = { session: null, profile: null, projects: [], tasks: [], users: [] };
  }
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.db)); } catch { /* storage blocked */ } }
  emit(e) { this.listeners.forEach(cb => cb(e, this.db.session)); }

  async session() { return this.db.session; }
  onAuth(cb) { this.listeners.push(cb); }
  async signUp({ email, username }) { this._login(email, username); return { needsConfirm: false }; }
  async signIn(identifier) {
    const email = identifier.includes('@') ? identifier : `${identifier}@example.com`;
    this._login(email, identifier.split('@')[0]);
  }
  _login(email, username) {
    const isOwner = /allen\.halas@gmail\.com/i.test(email);
    this.db.session = { user: { id: 'demo-user', email } };
    this.db.profile = { id: 'demo-user', email, username: isOwner ? 'allen' : username, is_admin: true, comped: true,
      subscription_status: 'none', plan: null, timezone: tz(), created_at: new Date().toISOString() };
    if (!this.db.projects.length) this._seed();
    if (!this.db.users.length) this.db.users = [
      { id: 'u1', email: 'beta.tester@example.com', username: 'betatester', comped: true, is_admin: false, subscription_status: 'none', created_at: new Date().toISOString() },
      { id: 'u2', email: 'paid.artist@example.com', username: 'paidartist', comped: false, is_admin: false, subscription_status: 'active', plan: 'monthly', created_at: new Date().toISOString() },
    ];
    this.save(); this.emit('SIGNED_IN');
  }
  _seed() {
    const today = localToday();
    const p1 = this._makeProject('Gold Rush (Single)', 'Single', addDays(today, 62), addDays(today, -6));
    this.db.tasks.filter(t => t.project_id === p1.project.id && t.due_date < today).forEach(t => { t.done = true; });
    this._makeProject('Late Bloomer EP', 'EP', addDays(today, 120), today);
  }
  _makeProject(title, release_type, release_date, start) {
    const plan = generatePlan(start, release_date);
    const project = { id: uid(), user_id: 'demo-user', title, release_type, release_date, plan_start: plan.planStart, created_at: new Date().toISOString() };
    this.db.projects.push(project);
    planToRows(project.id, 'demo-user', plan).forEach(r => this.db.tasks.push({ ...r, id: uid(), notes: '', created_at: new Date().toISOString() }));
    return { project, plan };
  }
  async signOut() { this.db.session = null; this.save(); this.emit('SIGNED_OUT'); }
  async resetPassword() {}
  async updatePassword() {}
  async loadProfile() { return this.db.session ? (this.profile = this.db.profile) : null; }

  async listProjects() { return [...this.db.projects].sort((a, b) => a.release_date.localeCompare(b.release_date)); }
  async createProject({ title, release_type, release_date }) {
    const r = this._makeProject(title, release_type, release_date, localToday()); this.save(); return r;
  }
  async updateProject(id, fields, shiftDays = 0) {
    const p = this.db.projects.find(x => x.id === id); Object.assign(p, fields);
    if (shiftDays) this.db.tasks.filter(t => t.project_id === id).forEach(t => { t.due_date = addDays(t.due_date, shiftDays); });
    this.save(); return p;
  }
  async deleteProject(id) {
    this.db.projects = this.db.projects.filter(p => p.id !== id);
    this.db.tasks = this.db.tasks.filter(t => t.project_id !== id); this.save();
  }
  async listTasks(pid) {
    return this.db.tasks.filter(t => t.project_id === pid).sort((a, b) => a.due_date.localeCompare(b.due_date) || (a.created_at || '').localeCompare(b.created_at || ''));
  }
  async getTask(id) { const t = this.db.tasks.find(x => x.id === id); if (!t) throw new Error('Task not found.'); return { ...t }; }
  async updateTask(id, fields) { const t = this.db.tasks.find(x => x.id === id); Object.assign(t, fields); this.save(); return { ...t }; }
  async deleteTask(id) { this.db.tasks = this.db.tasks.filter(t => t.id !== id); this.save(); }
  async addTask(task) { const t = { ...task, id: uid(), created_at: new Date().toISOString() }; this.db.tasks.push(t); this.save(); return t; }
  async addTasks(rows) { return Promise.all(rows.map(r => this.addTask(r))); }
  async todayTasks() {
    const d = localToday();
    return this.db.tasks.filter(t => t.due_date === d).map(t => ({ ...t, projects: { title: this.db.projects.find(p => p.id === t.project_id)?.title } }));
  }

  async checkout() { throw new Error('Preview mode: billing turns on once Stripe is connected on Netlify.'); }
  async portal() { throw new Error('Preview mode: billing turns on once Stripe is connected on Netlify.'); }
  vapidKey() { return ''; }
  async savePush() {} async removePush() {}
  async testPush() { throw new Error('Preview mode: push notifications work once the app is deployed to Netlify.'); }
  async adminUsers() { return this.db.users; }
  async adminInvite({ email, username }) {
    const u = { id: uid(), email, username: username || email.split('@')[0], comped: true, is_admin: false, subscription_status: 'none', created_at: new Date().toISOString() };
    this.db.users.unshift(u); this.save(); return { ok: true, user: u, method: 'preview' };
  }
  async adminSetComped(id, comped) { const u = this.db.users.find(x => x.id === id); if (u) u.comped = comped; this.save(); return { ok: true }; }
}

export { diffDays };
