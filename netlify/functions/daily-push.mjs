import webpush from 'web-push';
import { env, admin, hasAccess } from './_lib/util.mjs';

// Runs every 15 minutes. Anyone whose local time is in the 8:00 hour and hasn't been
// notified today gets a push linking to today's task.
export const config = { schedule: '*/15 * * * *' };

const SEND_HOUR = 8;

function localParts(tz) {
  try {
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
    const p = Object.fromEntries(f.formatToParts(new Date()).map(x => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
  } catch {
    return localParts('America/Chicago');
  }
}

export default async () => {
  webpush.setVapidDetails(env('VAPID_SUBJECT', 'mailto:hello@example.com'), env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY'));
  const db = admin();

  const due = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('push_subscriptions').select('*').range(from, from + 999);
    if (error) { console.error(error); break; }
    for (const s of data) {
      const { date, hour } = localParts(s.timezone);
      if (hour === SEND_HOUR && s.last_sent_date !== date) due.push({ ...s, localDate: date });
    }
    if (data.length < 1000) break;
  }
  if (!due.length) return new Response('nothing due');

  const byUser = {};
  for (const s of due) (byUser[s.user_id] ||= []).push(s);

  let sent = 0;
  for (const [userId, subs] of Object.entries(byUser)) {
    const localDate = subs[0].localDate;
    const { data: profile } = await db.from('profiles').select('*').eq('id', userId).single();
    const markSent = () => db.from('push_subscriptions').update({ last_sent_date: localDate }).in('id', subs.map(s => s.id));
    if (!hasAccess(profile)) { await markSent(); continue; }

    const { data: tasks } = await db.from('tasks')
      .select('id, title, done, projects(title)')
      .eq('user_id', userId).eq('due_date', localDate).eq('done', false);
    if (!tasks?.length) { await markSent(); continue; }

    const payload = tasks.length === 1
      ? { title: `Today: ${tasks[0].title}`, body: `${tasks[0].projects?.title || 'Your release'} — a new task is ready.`, url: `/#/task/${tasks[0].id}` }
      : { title: `${tasks.length} new tasks today`, body: tasks.map(t => t.projects?.title).filter(Boolean).join(', '), url: '/#/today' };

    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 6 * 3600 });
        sent++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) await db.from('push_subscriptions').delete().eq('id', s.id);
        else console.error('push failed', e.statusCode, e.body);
      }
    }
    await markSent();
  }
  return new Response(`sent ${sent}`);
};
