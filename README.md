# 90-Day Rollout — setup guide

A daily release planner for independent artists. Static front end on Netlify, Netlify Functions for the server bits, Supabase for accounts and data, Stripe for billing, web push for 8 AM reminders and a Google Sheet as the CRM.

Opened without a backend (or locally with no keys), the app runs in **preview mode**: data is kept in the browser and billing, email and push are switched off.

```
public/                  the app (HTML, CSS, JS, icons, service worker)
  js/task-library.js     every task, its ideal timing and its checklist  <- edit tasks here
  js/planner.js          the workback scheduling engine
netlify/functions/       checkout, stripe-webhook, portal, daily-push (every 15 min),
                         push-subscribe, admin, login-username, crm-sync, config
supabase/schema.sql      database tables + security rules
google-apps-script/      Code.gs for the CRM sheet
scripts/                 create-admin, generate-vapid, test-planner
```

## 1. Supabase (accounts + database), about 10 min
1. Create a free project at supabase.com.
2. SQL Editor > New query > paste all of `supabase/schema.sql` > Run.
3. Authentication > URL Configuration: set **Site URL** to your Netlify URL and add it under Redirect URLs as `https://YOUR-SITE.netlify.app/**`.
4. Authentication > Providers > Email: keep it on. "Confirm email" is your choice; the app handles both.
5. Project Settings > API: copy the **Project URL**, the **anon** key and the **service_role** key.
6. Optional: Authentication > SMTP, so invite and reset emails come from your own address. Supabase's built-in sender has low hourly limits.

## 2. Stripe (payments)
1. Products > Add product "90-Day Rollout" with two recurring prices: **$4.99 monthly** and **$50 yearly**. Copy both price IDs (`price_...`).
2. Settings > Payment methods: turn on **Cash App Pay**, Apple Pay, Google Pay and Link. Checkout shows every method you turn on.
3. Settings > Billing > Customer portal: turn it on (lets users cancel, switch plans and update their card).
4. Developers > Webhooks > Add endpoint: `https://YOUR-SITE.netlify.app/.netlify/functions/stripe-webhook`
   Events: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`. Copy the signing secret (`whsec_...`).

**PayPal and Venmo:** Stripe only offers PayPal to businesses in Europe, and doesn't offer Venmo, so a US Stripe account can't take them through this checkout. Adding them means a second integration (PayPal Subscriptions) and keeping two billing systems in sync. Cash App Pay works through Stripe now.

## 3. Push notification keys
```
npm install
npm run vapid
```
Copy the two printed keys.

## 4. Google Sheet CRM
Follow the steps at the top of `google-apps-script/Code.gs`: create the sheet, paste the script, set a `SECRET` script property, deploy it as a web app (Execute as: Me, Access: Anyone) and copy the URL. Every sign-up, beta invite and plan change upserts a row by email.

## 5. Netlify
1. Put this folder in a GitHub repo and import it in Netlify (or drag-and-drop deploy with the Netlify CLI: `netlify deploy --prod`). No build command is needed; publish directory is `public` (already set in `netlify.toml`).
2. Site settings > Environment variables:

| Variable | Value |
|---|---|
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_ANON_KEY` | anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role key (secret) |
| `STRIPE_SECRET_KEY` | `sk_live_...` (or `sk_test_...` while testing) |
| `STRIPE_WEBHOOK_SECRET` | `whsec_...` |
| `STRIPE_PRICE_MONTHLY` | monthly price ID |
| `STRIPE_PRICE_ANNUAL` | annual price ID |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | from step 3 |
| `VAPID_SUBJECT` | `mailto:you@yourdomain.com` |
| `GOOGLE_SHEET_WEBHOOK_URL` | Apps Script web app URL |
| `GOOGLE_SHEET_SECRET` | same value as the script's `SECRET` |
| `TRIAL_DAYS` | optional, e.g. `7` |

3. Redeploy after adding variables. `daily-push` is a scheduled function and starts running automatically on the published site.

## 6. Your owner account
```
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/create-admin.mjs allen.halas@gmail.com "YOUR-PASSWORD" allen
```
This creates the account (or updates it if it exists) with free access and the Admin tab. Supabase requires passwords of at least 6 characters. Because this account can hand out free access, use a strong one.

## Beta testers
Admin tab > Invite a beta tester. Leave the password blank to send an invite email (they set their own password), or set a temporary password and share it yourself. The "Free" checkbox turns free access on or off for anyone.

## Notifications
- Each device turns reminders on from Account > Daily reminders.
- The scheduler runs every 15 minutes and sends to anyone whose local time is in the 8:00 hour, once per day, linking to that day's task (or to the Today screen if they have tasks in several projects).
- **iPhone:** web push only works after the user adds the app to their Home Screen (Share > Add to Home Screen, iOS 16.4+). The app shows this instruction.

## Editing the plan
Tasks live in `public/js/task-library.js`. Each has `ideal` (best number of days before release), `latest` (closest to release it still works), `pri` (1-10, low ones get dropped first on short timelines) and a checklist. Order rules (for example, cover art before distribution upload) are in `AFTER` in `planner.js`. Run `npm test` to check plans from 0 to 120 days.

## Local development
`npm install -g netlify-cli`, add the variables to a `.env` file, then `netlify dev`.
