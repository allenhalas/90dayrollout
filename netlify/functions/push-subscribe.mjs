import webpush from 'web-push';
import { env, json, getCaller } from './_lib/util.mjs';

// POST   { subscription, timezone }  -> save this device for 8 AM reminders
// DELETE { endpoint }                -> stop reminders on this device
// PUT    {}                          -> send a test notification to this user's devices
export default async (req) => {
  const caller = await getCaller(req);
  if (!caller) return json({ error: 'Please log in again.' }, 401);
  const { db, user } = caller;
  const body = await req.json().catch(() => ({}));

  if (req.method === 'POST') {
    const s = body.subscription;
    if (!s?.endpoint || !s?.keys?.p256dh || !s?.keys?.auth) return json({ error: 'Invalid subscription' }, 400);
    const { error } = await db.from('push_subscriptions').upsert({
      user_id: user.id, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth,
      timezone: body.timezone || 'America/Chicago',
    }, { onConflict: 'endpoint' });
    if (error) return json({ error: error.message }, 500);
    await db.from('profiles').update({ timezone: body.timezone || 'America/Chicago' }).eq('id', user.id);
    return json({ ok: true });
  }

  if (req.method === 'DELETE') {
    await db.from('push_subscriptions').delete().eq('endpoint', body.endpoint).eq('user_id', user.id);
    return json({ ok: true });
  }

  if (req.method === 'PUT') {
    webpush.setVapidDetails(env('VAPID_SUBJECT', 'mailto:hello@example.com'), env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY'));
    const { data: subs } = await db.from('push_subscriptions').select('*').eq('user_id', user.id);
    let sent = 0;
    for (const s of subs || []) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ title: '90-Day Rollout', body: 'Reminders are on. You’ll hear from us at 8:00 AM.', url: '/#/today' }));
        sent++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) await db.from('push_subscriptions').delete().eq('id', s.id);
      }
    }
    return json({ ok: true, sent });
  }
  return json({ error: 'Method not allowed' }, 405);
};
