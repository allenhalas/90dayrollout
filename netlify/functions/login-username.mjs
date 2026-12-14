import { json, admin, anon } from './_lib/util.mjs';

// POST { username, password } -> { access_token, refresh_token }
// Lets people log in with their username without ever exposing anyone's email to the browser.
export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const { username, password } = await req.json().catch(() => ({}));
  const fail = () => json({ error: 'That username and password don’t match.' }, 401);
  if (!username || !password) return fail();

  const { data: profile } = await admin().from('profiles').select('email').ilike('username', username.trim().replace(/[\\%_]/g, (c) => '\\' + c)).maybeSingle();
  if (!profile) { await new Promise(r => setTimeout(r, 400)); return fail(); }

  const { data, error } = await anon().auth.signInWithPassword({ email: profile.email, password });
  if (error || !data.session) return fail();
  return json({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
};
