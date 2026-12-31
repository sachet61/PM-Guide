-- =============================================================================
-- JCG PM Command — Additive Migration: Jadan ERP Daily Sync & Insights
-- Strictly read-only mirror table. Does NOT modify any existing tables.
-- Run once in Supabase SQL Editor.
-- =============================================================================

create table if not exists public.erp_daily_snapshots (
  id uuid primary key default gen_random_uuid(),
  snapshot_date date not null,
  created_at timestamptz not null default now(),
  summary_markdown text not null default '',
  metrics jsonb not null default '{}'::jsonb,
  action_items jsonb not null default '[]'::jsonb,
  raw_digest jsonb not null default '{}'::jsonb
);

create index if not exists idx_erp_daily_snapshots_date_created
  on public.erp_daily_snapshots (snapshot_date desc, created_at desc);

alter table public.erp_daily_snapshots enable row level security;

-- Client UI may read snapshots when authenticated; writes occur exclusively
-- through server-side /api/erp/sync using SUPABASE_SERVICE_ROLE_KEY.
drop policy if exists "Authenticated read on erp_daily_snapshots" on public.erp_daily_snapshots;
create policy "Authenticated read on erp_daily_snapshots"
  on public.erp_daily_snapshots
  for select
  to authenticated
  using (true);

drop policy if exists "Service role full access on erp_daily_snapshots" on public.erp_daily_snapshots;
create policy "Service role full access on erp_daily_snapshots"
  on public.erp_daily_snapshots
  for all
  to service_role
  using (true)
  with check (true);
