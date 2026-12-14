import Stripe from 'stripe';
import { env, json, getCaller, siteUrl } from './_lib/util.mjs';

// POST { plan: 'monthly' | 'annual' } -> { url } for Stripe Checkout
export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const caller = await getCaller(req);
  if (!caller) return json({ error: 'Please log in again.' }, 401);
  const { plan } = await req.json().catch(() => ({}));
  const price = plan === 'annual' ? env('STRIPE_PRICE_ANNUAL') : env('STRIPE_PRICE_MONTHLY');
  if (!price) return json({ error: 'Billing is not configured yet.' }, 500);

  const stripe = new Stripe(env('STRIPE_SECRET_KEY'));
  const { profile, db, user } = caller;

  let customer = profile.stripe_customer_id;
  if (!customer) {
    const c = await stripe.customers.create({
      email: user.email,
      name: profile.username,
      metadata: { user_id: user.id, username: profile.username },
    });
    customer = c.id;
    await db.from('profiles').update({ stripe_customer_id: customer }).eq('id', user.id);
  }

  const trialDays = Number(env('TRIAL_DAYS', '0'));
  // No payment_method_types: Stripe shows every method you've turned on in the Dashboard
  // (cards, Apple Pay, Google Pay, Link, Cash App Pay) that supports subscriptions.
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer,
    client_reference_id: user.id,
    line_items: [{ price, quantity: 1 }],
    allow_promotion_codes: true,
    subscription_data: {
      metadata: { user_id: user.id, plan: plan === 'annual' ? 'annual' : 'monthly' },
      ...(trialDays > 0 ? { trial_period_days: trialDays } : {}),
    },
    success_url: `${siteUrl()}/#/welcome?checkout=success`,
    cancel_url: `${siteUrl()}/#/subscribe?checkout=cancelled`,
  });
  return json({ url: session.url });
};
