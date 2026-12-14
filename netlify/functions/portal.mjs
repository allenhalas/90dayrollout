import Stripe from 'stripe';
import { env, json, getCaller, siteUrl } from './_lib/util.mjs';

// POST -> { url } for the Stripe customer portal (update card, switch plan, cancel)
export default async (req) => {
  const caller = await getCaller(req);
  if (!caller) return json({ error: 'Please log in again.' }, 401);
  const customer = caller.profile?.stripe_customer_id;
  if (!customer) return json({ error: 'No billing account yet.' }, 400);
  const stripe = new Stripe(env('STRIPE_SECRET_KEY'));
  const s = await stripe.billingPortal.sessions.create({ customer, return_url: `${siteUrl()}/#/account` });
  return json({ url: s.url });
};
