import { json, getCaller, siteUrl, syncToSheet, crmRecord } from './_lib/util.mjs';

// Admin-only.
// GET                                   -> list users
// POST  { email, username, password? }  -> invite a free beta tester (email invite, or set a temp password)
// PATCH { id, comped }                  -> turn free access on/off for a user
export default async (req) => {
  const caller = await getCaller(req);
  if (!caller?.profile?.is_admin) return json({ error: 'Admins only.' }, 403);
  const { db } = caller;

  if (req.method === 'GET') {
    const { data, error } = await db.from('profiles')
      .select('id, email, username, comped, is_admin, subscription_status, plan, trial_ends_at, created_at')
      .order('created_at', { ascending: false }).limit(1000);
    if (error) return json({ error: error.message }, 500);
    return json({ users: data });
  }

  if (req.method === 'POST') {
    const { email, username, password } = await req.json().catch(() => ({}));
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) return json({ error: 'Enter a valid email.' }, 400);
    const meta = { username: (username || email.split('@')[0]).trim() };
    let userId;
    if (password) {
      if (password.length < 6) return json({ error: 'Temp password must be at least 6 characters.' }, 400);
      const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: meta });
      if (error) return json({ error: error.message }, 400);
      userId = data.user.id;
    } else {
      const { data, error } = await db.auth.admin.inviteUserByEmail(email, { data: meta, redirectTo: `${siteUrl()}/?flow=set-password` });
      if (error) return json({ error: error.message }, 400);
      userId = data.user.id;
    }
    const { data: profile } = await db.from('profiles').update({ comped: true }).eq('id', userId).select().single();
    if (profile) {
      await syncToSheet(crmRecord(profile, { source: 'beta invite' }));
      await db.from('profiles').update({ crm_synced: true }).eq('id', userId);
    }
    return json({ ok: true, user: profile, method: password ? 'password' : 'email' });
  }

  if (req.method === 'PATCH') {
    const { id, comped } = await req.json().catch(() => ({}));
    const { data, error } = await db.from('profiles').update({ comped: !!comped }).eq('id', id).select().single();
    if (error) return json({ error: error.message }, 400);
    await syncToSheet(crmRecord(data));
    return json({ ok: true, user: data });
  }
  return json({ error: 'Method not allowed' }, 405);
};
