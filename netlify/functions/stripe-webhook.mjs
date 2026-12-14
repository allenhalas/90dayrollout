import Stripe from 'stripe';
import { env, json, admin, syncToSheet, crmRecord } from './_lib/util.mjs';

// Stripe -> Webhook endpoint: https://YOUR-SITE/.netlify/functions/stripe-webhook
// Events: checkout.session.completed, customer.subscription.created,
//         customer.subscription.updated, customer.subscription.deleted
export default async (req) => {
  try {
    return await handle(req);
  } catch (e) {
    // Shown in Stripe's delivery details and in Netlify > Logs > Functions
    console.error('stripe-webhook failed:', e);
    return json({ error: e.message || String(e) }, 500);
  }
};

async function handle(req) {
  for (const k of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
    if (!env(k)) throw new Error(`Missing Netlify environment variable ${k}`);
  }
  const stripe = new Stripe(env('STRIPE_SECRET_KEY'));
  const raw = await req.text();
  let event;
  try {
    event = await stripe.webhooks.constructEventAsync(raw, req.headers.get('stripe-signature'), env('STRIPE_WEBHOOK_SECRET'));
  } catch (e) {
    return json({ error: `Bad signature: ${e.message}` }, 400);
  }

  const db = admin();
  const update = async (match, fields) => {
    let q = db.from('profiles').update(fields);
    q = match.userId ? q.eq('id', match.userId) : q.eq('stripe_customer_id', match.customer);
    const { data, error } = await q.select().maybeSingle();
    if (error) throw new Error(`Supabase update failed: ${error.message}`);
    if (!data) throw new Error(`No profile found for user ${match.userId || '-'} / customer ${match.customer}`);
    await syncToSheet(crmRecord(data));
  };

  // Works with both classic "snapshot" events (object included) and "thin" events
  // (v1.* type names, only an ID included), which Stripe event destinations can send.
  const type = String(event.type || '').replace(/^v1\./, '');
  let obj = event.data?.object;
  if (!obj) {
    const id = event.related_object?.id || '';
    if (id.startsWith('sub_')) obj = await stripe.subscriptions.retrieve(id);
    else if (id.startsWith('cs_')) obj = await stripe.checkout.sessions.retrieve(id);
  }
  if (!obj) return json({ received: true, ignored: type });

  switch (type) {
    case 'checkout.session.completed': {
      if (obj.mode !== 'subscription') break;
      const sub = await stripe.subscriptions.retrieve(obj.subscription);
      await update({ userId: obj.client_reference_id, customer: obj.customer }, subFields(sub, obj.customer));
      break;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      await update({ userId: obj.metadata?.user_id, customer: obj.customer }, subFields(obj, obj.customer));
      break;
    }
  }
  return json({ received: true });
}

function subFields(sub, customer) {
  const interval = sub.items?.data?.[0]?.price?.recurring?.interval;
  const end = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
  return {
    stripe_customer_id: customer,
    subscription_status: sub.status,
    plan: interval === 'year' ? 'annual' : 'monthly',
    current_period_end: end ? new Date(end * 1000).toISOString() : null,
  };
}
