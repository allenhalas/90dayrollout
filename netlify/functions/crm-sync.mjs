import { json, getCaller, syncToSheet, crmRecord } from './_lib/util.mjs';

// Called by the app after sign-up / first login. Email comes from the verified token, not the request body.
export default async (req) => {
  const caller = await getCaller(req);
  if (!caller?.profile) return json({ error: 'Please log in again.' }, 401);
  if (caller.profile.crm_synced) return json({ ok: true, already: true });
  const ok = await syncToSheet(crmRecord(caller.profile));
  if (ok) await caller.db.from('profiles').update({ crm_synced: true }).eq('id', caller.user.id);
  return json({ ok });
};
