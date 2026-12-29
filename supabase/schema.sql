-- =============================================================================
-- JCG PM Command — Supabase PostgreSQL Schema & Seed Data
-- Run this script once in your Supabase SQL Editor (Project -> SQL Editor).
-- =============================================================================

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. Sites (15 active residential construction sites across 4 engineers)
-- -----------------------------------------------------------------------------
create table if not exists public.sites (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  engineer_name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 2. Daily Routine Checks (16 time-blocked PM routine items per day)
-- -----------------------------------------------------------------------------
create table if not exists public.daily_routine_checks (
  id uuid primary key default gen_random_uuid(),
  log_date date not null,
  block_name text not null,
  item_key text not null,
  completed boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (log_date, item_key)
);

-- -----------------------------------------------------------------------------
-- 3. PM Daily Summaries (3 auto-saving narrative logs per day)
-- -----------------------------------------------------------------------------
create table if not exists public.pm_daily_summaries (
  id uuid primary key default gen_random_uuid(),
  log_date date unique not null,
  general_log text not null default '',
  ceo_simon_sync_notes text not null default '',
  tomorrow_priorities text not null default '',
  updated_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 4. PM Site Logs (per-day, per-site checklist + logs)
-- -----------------------------------------------------------------------------
create table if not exists public.pm_site_logs (
  id uuid primary key default gen_random_uuid(),
  log_date date not null,
  site_id uuid not null references public.sites(id) on delete cascade,
  focus_tag text not null default 'Normal' check (focus_tag in ('Normal', 'Dhalan', 'Mobilization', 'Testing', 'Blocked')),
  morning_ok boolean not null default false,
  tech_drawing_ok boolean not null default false,
  client_updated boolean not null default false,
  erp_dsr_ok boolean not null default false,
  bill_stock_ok boolean not null default false,
  tomorrow_ordered boolean not null default false,
  pm_log_note text not null default '',
  audit_or_transfer_note text not null default '',
  updated_at timestamptz not null default now(),
  unique (log_date, site_id)
);

-- -----------------------------------------------------------------------------
-- 5. Blockers (persistent carry-forward log across all sites)
-- -----------------------------------------------------------------------------
create table if not exists public.blockers (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites(id) on delete cascade,
  category text not null check (category in ('Drawing', 'Material', 'Machine', 'Safety', 'Client', 'Neighbor', 'General')),
  title text not null,
  assigned_to text not null default '',
  due_date date,
  status text not null default 'Open' check (status in ('Open', 'In Progress', 'Resolved')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

-- -----------------------------------------------------------------------------
-- 6. Site Hold Points (HP-01 to HP-12 mandatory SOP inspections)
-- -----------------------------------------------------------------------------
create table if not exists public.site_hold_points (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites(id) on delete cascade,
  hp_code text not null,
  floor_or_stage text not null default 'General',
  status text not null default 'Pending' check (status in ('Pending', 'Inspected', 'Approved')),
  checklist_json jsonb not null default '{}'::jsonb,
  photos_verified boolean not null default false,
  pm_notes text not null default '',
  approved_at date,
  updated_at timestamptz not null default now(),
  unique (site_id, hp_code, floor_or_stage)
);

-- -----------------------------------------------------------------------------
-- 7. Site Curing & De-shuttering Timers
-- -----------------------------------------------------------------------------
create table if not exists public.site_curing_timers (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites(id) on delete cascade,
  element_type text not null check (element_type in ('Slab', 'Staircase', 'Column/Beam', 'Wall/Plaster', 'Beam-Wall Joint')),
  element_label text not null,
  cast_or_start_date date not null,
  deshutter_days int not null default 0,
  curing_days int not null default 0,
  completed boolean not null default false,
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 8. Site Milestones (22 Major Milestones per site)
-- -----------------------------------------------------------------------------
create table if not exists public.site_milestones (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites(id) on delete cascade,
  milestone_order int not null,
  milestone_name text not null,
  target_date date,
  completed_date date,
  status text not null default 'Pending' check (status in ('Pending', 'In Progress', 'Done')),
  unique (site_id, milestone_order)
);

-- -----------------------------------------------------------------------------
-- 9. WhatsApp Notification Inbox (MacroDroid batched ingestion queue)
-- -----------------------------------------------------------------------------
create table if not exists public.whatsapp_inbox (
  id uuid primary key default gen_random_uuid(),
  dedupe_key text unique not null,
  sender text not null default '',
  group_name text not null default '',
  message_text text not null,
  received_at timestamptz not null default now(),
  status text not null default 'Pending' check (status in ('Pending', 'Processed', 'Applied', 'Dismissed', 'Failed')),
  ai_site_id uuid references public.sites(id) on delete set null,
  ai_site_name text not null default '',
  ai_priority text not null default 'Normal' check (ai_priority in ('High', 'Normal', 'Low')),
  ai_summary text not null default '',
  ai_watchout text not null default '',
  ai_draft_reply text not null default '',
  ai_actions_json jsonb not null default '[]'::jsonb,
  attempts int not null default 0,
  last_error text not null default '',
  processed_at timestamptz,
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Indexes for fast day / site queries
-- -----------------------------------------------------------------------------
create index if not exists idx_daily_routine_date on public.daily_routine_checks (log_date);
create index if not exists idx_pm_site_logs_date on public.pm_site_logs (log_date);
create index if not exists idx_pm_site_logs_site on public.pm_site_logs (site_id, log_date desc);
create index if not exists idx_blockers_status on public.blockers (status, site_id);
create index if not exists idx_site_hold_points_site on public.site_hold_points (site_id, hp_code);
create index if not exists idx_site_curing_timers_active on public.site_curing_timers (completed, site_id);
create index if not exists idx_site_milestones_site on public.site_milestones (site_id, milestone_order);
create index if not exists idx_whatsapp_inbox_status on public.whatsapp_inbox (status, received_at asc);
create index if not exists idx_whatsapp_inbox_processed on public.whatsapp_inbox (processed_at desc);

-- -----------------------------------------------------------------------------
-- Row-Level Security (Personal authenticated PM access only)
-- Adjust policies if you later invite multiple PMs or engineers.
-- -----------------------------------------------------------------------------
alter table public.sites enable row level security;
alter table public.daily_routine_checks enable row level security;
alter table public.pm_daily_summaries enable row level security;
alter table public.pm_site_logs enable row level security;
alter table public.blockers enable row level security;
alter table public.site_hold_points enable row level security;
alter table public.site_curing_timers enable row level security;
alter table public.site_milestones enable row level security;
alter table public.whatsapp_inbox enable row level security;

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'sites',
    'daily_routine_checks',
    'pm_daily_summaries',
    'pm_site_logs',
    'blockers',
    'site_hold_points',
    'site_curing_timers',
    'site_milestones',
    'whatsapp_inbox'
  ] loop
    execute format('drop policy if exists "Authenticated full access on %I" on public.%I;', tbl, tbl);
    execute format(
      'create policy "Authenticated full access on %I" on public.%I for all to authenticated using (true) with check (true);',
      tbl,
      tbl
    );
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Seed: 15 Active Sites
-- -----------------------------------------------------------------------------
insert into public.sites (name, engineer_name, is_active) values
  -- Prabin R.
  ('Kaushaltar', 'Prabin R.', true),
  ('Kapan', 'Prabin R.', true),
  ('Makalbari', 'Prabin R.', true),
  ('Nilopul', 'Prabin R.', true),
  -- Rojal
  ('Gatthaghar', 'Rojal', true),
  ('Sallaghari', 'Rojal', true),
  ('Thimi', 'Rojal', true),
  ('Godawari', 'Rojal', true),
  -- Basu
  ('Halchowk', 'Basu', true),
  ('Naikap', 'Basu', true),
  ('Loha Chowk', 'Basu', true),
  ('Nakhipot', 'Basu', true),
  ('Bhaisepati', 'Basu', true),
  -- Milan
  ('Khumaltar', 'Milan', true),
  ('Thamel', 'Milan', true)
on conflict (name) do update set
  engineer_name = excluded.engineer_name,
  is_active = excluded.is_active;

-- -----------------------------------------------------------------------------
-- Seed: 22 Major Milestones for every site
-- -----------------------------------------------------------------------------
with milestone_templates (milestone_order, milestone_name) as (
  values
    (1,  'Camp setup'),
    (2,  'DPC'),
    (3,  'First Slab'),
    (4,  'Second Slab'),
    (5,  'Third Slab'),
    (6,  'Fourth Slab'),
    (7,  'Roof Slab'),
    (8,  'Brick works Complete'),
    (9,  'Plaster + Kora Masino + Compound Wall'),
    (10, 'Waterproof Complete'),
    (11, 'Tiles & Granites Complete'),
    (12, 'Metal Complete'),
    (13, 'Door installation complete'),
    (14, 'Window installation complete'),
    (15, 'Plumbing complete'),
    (16, 'Electrical complete'),
    (17, 'Furniture complete'),
    (18, 'False ceiling complete'),
    (19, 'Paint Complete'),
    (20, 'Other Final Fittings (Solar, Parquet, SPC, Toughened glass, water vessel)'),
    (21, 'Final cleaning Complete'),
    (22, 'Handover')
)
insert into public.site_milestones (site_id, milestone_order, milestone_name, status)
select s.id, m.milestone_order, m.milestone_name, 'Pending'
from public.sites s
cross join milestone_templates m
on conflict (site_id, milestone_order) do nothing;
