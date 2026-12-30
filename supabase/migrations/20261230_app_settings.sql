-- =============================================================================
-- JCG PM Command — Additive Migration: Persistent Server App Settings
-- Run once in Supabase SQL Editor to persist Gemini API key rotation state
-- (`ai_key_rotation_state`) across Vercel cold starts.
-- Safe & non-breaking: does not alter any existing tables or active queries.
-- =============================================================================

create table if not exists public.app_settings (
  setting_key text primary key,
  setting_value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;

drop policy if exists "Authenticated full access on app_settings" on public.app_settings;
create policy "Authenticated full access on app_settings"
  on public.app_settings
  for all
  to authenticated
  using (true)
  with check (true);

drop policy if exists "Service role full access on app_settings" on public.app_settings;
create policy "Service role full access on app_settings"
  on public.app_settings
  for all
  to service_role
  using (true)
  with check (true);

insert into public.app_settings (setting_key, setting_value, updated_at)
values (
  'ai_key_rotation_state',
  '{"activeIndex":0,"cooldowns":{},"lastRotatedAt":null}'::jsonb,
  now()
)
on conflict (setting_key) do nothing;
