import { env, json } from './_lib/util.mjs';

// Public, non-secret settings the browser needs.
export default async () =>
  json({
    supabaseUrl: env('SUPABASE_URL', ''),
    supabaseAnonKey: env('SUPABASE_ANON_KEY', ''),
    vapidPublicKey: env('VAPID_PUBLIC_KEY', ''),
    prices: { monthly: env('PRICE_LABEL_MONTHLY', '$4.99/month'), annual: env('PRICE_LABEL_ANNUAL', '$50/year') },
    trialDays: Number(env('TRIAL_DAYS', '0')),
  });
