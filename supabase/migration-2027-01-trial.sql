-- 90-Day Rollout: 7-day free trial (already applied to the live database on 2027-01-01)
alter table public.profiles add column if not exists trial_ends_at timestamptz;
alter table public.profiles alter column trial_ends_at set default (now() + interval '7 days');
-- (protect_profile_columns also locks trial_ends_at; see schema.sql)

-- Run once, right after the new app version is live:
-- gives accounts that never paid a fresh 7-day trial starting now.
-- update public.profiles set trial_ends_at = now() + interval '7 days'
--  where trial_ends_at is null and comped = false and is_admin = false and subscription_status = 'none';
