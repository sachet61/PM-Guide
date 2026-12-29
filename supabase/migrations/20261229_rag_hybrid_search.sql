-- =============================================================================
-- JCG PM Command — Phase 3 Additive Migration: Hybrid RAG (Postgres FTS + pgvector)
-- Run once in Supabase SQL Editor when ready to enable multi-week RAG search.
-- Safe & non-breaking: does not alter any existing tables or active queries.
-- =============================================================================

create extension if not exists pg_trgm;
create extension if not exists vector;

-- -----------------------------------------------------------------------------
-- 1. Knowledge Chunks Table (WhatsApp history, daily summaries, blockers, SOPs)
-- -----------------------------------------------------------------------------
create table if not exists public.pm_knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  source_type text not null check (source_type in ('whatsapp', 'daily_summary', 'blocker', 'sop')),
  source_id text not null,
  site_id uuid references public.sites(id) on delete set null,
  log_date date,
  content text not null,
  tsv tsvector generated always as (to_tsvector('simple', coalesce(content, ''))) stored,
  embedding vector(768),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_type, source_id)
);

-- Fast keyword / fuzzy / semantic indexes
create index if not exists idx_pm_knowledge_tsv
  on public.pm_knowledge_chunks using gin (tsv);

create index if not exists idx_pm_knowledge_trgm
  on public.pm_knowledge_chunks using gin (content gin_trgm_ops);

create index if not exists idx_pm_knowledge_site_date
  on public.pm_knowledge_chunks (site_id, log_date desc);

create index if not exists idx_pm_knowledge_embedding_hnsw
  on public.pm_knowledge_chunks using hnsw (embedding vector_cosine_ops);

-- -----------------------------------------------------------------------------
-- 2. Row-Level Security (Matches existing JCG PM Command policy)
-- -----------------------------------------------------------------------------
alter table public.pm_knowledge_chunks enable row level security;

drop policy if exists "Authenticated full access on pm_knowledge_chunks" on public.pm_knowledge_chunks;
create policy "Authenticated full access on pm_knowledge_chunks"
  on public.pm_knowledge_chunks
  for all
  to authenticated
  using (true)
  with check (true);

-- -----------------------------------------------------------------------------
-- 3. Bounded Hybrid Search RPC (Combines Semantic Cosine + FTS + Trigram)
-- -----------------------------------------------------------------------------
create or replace function public.match_pm_context(
  query_text text,
  query_embedding vector(768) default null,
  filter_site_id uuid default null,
  match_count int default 8
)
returns table (
  id uuid,
  source_type text,
  source_id text,
  site_id uuid,
  log_date date,
  content text,
  score double precision
)
language sql
stable
as $$
  with clean as (
    select
      nullif(trim(coalesce(query_text, '')), '') as q_text,
      least(greatest(coalesce(match_count, 8), 1), 10) as lim
  ),
  scored as (
    select
      k.id,
      k.source_type,
      k.source_id,
      k.site_id,
      k.log_date,
      k.content,
      (
        case
          when query_embedding is not null and k.embedding is not null
            then (1.0 - (k.embedding <=> query_embedding)) * 0.65
          else 0.0
        end
        +
        case
          when c.q_text is not null
            then ts_rank_cd(k.tsv, websearch_to_tsquery('simple', c.q_text)) * 0.25
               + similarity(k.content, c.q_text) * 0.20
          else 0.0
        end
      )::double precision as score
    from public.pm_knowledge_chunks k
    cross join clean c
    where (filter_site_id is null or k.site_id = filter_site_id)
      and (
        (query_embedding is not null and k.embedding is not null)
        or (
          c.q_text is not null
          and (
            k.tsv @@ websearch_to_tsquery('simple', c.q_text)
            or k.content % c.q_text
            or k.content ilike '%' || c.q_text || '%'
          )
        )
      )
  )
  select id, source_type, source_id, site_id, log_date, content, score
  from scored
  where score > 0.05
  order by score desc, log_date desc nulls last
  limit (select lim from clean);
$$;

revoke all on function public.match_pm_context(text, vector, uuid, int) from public, anon;
grant execute on function public.match_pm_context(text, vector, uuid, int) to authenticated, service_role;

