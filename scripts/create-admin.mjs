// Creates (or upgrades) your owner account: free access + admin tools.
//
// Usage (from the project folder, after `npm install`):
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/create-admin.mjs you@email.com "your-password" yourusername
//
// The password is passed on the command line so it never gets committed to the repo.
// Supabase requires at least 6 characters.
import { createClient } from '@supabase/supabase-js';

const [email, password, username = 'allen'] = process.argv.slice(2);
if (!email || !password) {
  console.error('Usage: node scripts/create-admin.mjs <email> <password> [username]');
  process.exit(1);
}
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

let userId;
const { data: created, error } = await db.auth.admin.createUser({
  email, password, email_confirm: true, user_metadata: { username },
});
if (error) {
  if (!/already|registered|exists/i.test(error.message)) { console.error(error.message); process.exit(1); }
  const { data: existing } = await db.from('profiles').select('id').eq('email', email).single();
  userId = existing.id;
  await db.auth.admin.updateUserById(userId, { password });
  console.log('Account already existed — password updated.');
} else {
  userId = created.user.id;
}
const { error: upErr } = await db.from('profiles').update({ comped: true, is_admin: true }).eq('id', userId);
if (upErr) { console.error(upErr.message); process.exit(1); }
console.log(`Done. ${email} has free access and admin tools.`);
