-- =============================================================================
-- JCG PM Command — Additive Migration: Soft-Archive Resolved Blockers
-- Run once in Supabase SQL Editor to retain resolved blockers permanently
-- instead of hard-deleting them when clearing the active Blockers list.
-- Safe & non-breaking: nullable column with partial index on active rows.
-- =============================================================================

alter table public.blockers
  add column if not exists archived_at timestamptz;

create index if not exists idx_blockers_archived_at
  on public.blockers (archived_at)
  where archived_at is null;
