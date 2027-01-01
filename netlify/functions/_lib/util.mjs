import { createClient } from '@supabase/supabase-js';

export const env = (k, fallback) => process.env[k] ?? fallback;

export function admin() {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function anon() {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

export const siteUrl = () => env('URL', 'http://localhost:8888'); // Netlify sets URL automatically

/** Returns { user, profile } for the bearer token on the request, or null. */
export async function getCaller(req) {
  const auth = req.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const db = admin();
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) return null;
  const { data: profile } = await db.from('profiles').select('*').eq('id', data.user.id).single();
  return { user: data.user, profile, db };
}

// Paid = full access including exports. Trial = everything except exports, for 7 days, no card.
export const isPaid = (p) =>
  !!p && (p.comped || p.is_admin || ['active', 'trialing'].includes(p.subscription_status));
export const inTrial = (p) =>
  !!p && !isPaid(p) && !!p.trial_ends_at && new Date(p.trial_ends_at) > new Date();
export const hasAccess = (p) => isPaid(p) || inTrial(p);

/** Upsert a row in the Google Sheet CRM via the Apps Script web app. Never throws. */
export async function syncToSheet(record) {
  const url = env('GOOGLE_SHEET_WEBHOOK_URL');
  if (!url) return false;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret: env('GOOGLE_SHEET_SECRET', ''), ...record }),
      signal: AbortSignal.timeout(5000), // never let a slow sheet hold up billing
    });
    return res.ok;
  } catch (e) {
    console.error('CRM sync failed', e);
    return false;
  }
}

export const crmRecord = (p, extra = {}) => ({
  email: p.email,
  username: p.username,
  status: p.comped ? 'comped' : inTrial(p) ? 'trial' : (p.subscription_status === 'none' && p.trial_ends_at ? 'trial ended' : p.subscription_status),
  plan: p.plan || '',
  source: p.comped ? 'beta/comped' : 'signup',
  signed_up: p.created_at,
  ...extra,
});
