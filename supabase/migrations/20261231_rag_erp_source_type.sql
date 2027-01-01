-- =============================================================================
-- JCG PM Command — Additive Migration: Add 'erp' Source Type to Hybrid RAG
-- Run once in Supabase SQL Editor. Safe & non-breaking: preserves all rows,
-- indexes, and Row-Level Security policies.
-- =============================================================================

-- 1. Allow 'erp' alongside existing RAG source types
do $$
declare
  c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'public.pm_knowledge_chunks'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%source_type%'
  loop
    execute format('alter table public.pm_knowledge_chunks drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.pm_knowledge_chunks
  add constraint pm_knowledge_chunks_source_type_check
  check (source_type in ('whatsapp', 'daily_summary', 'blocker', 'sop', 'erp'));

-- 2. Widen match_pm_context result clamp from 10 to 20 chunks for cross-site queries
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
      least(greatest(coalesce(match_count, 8), 1), 20) as lim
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
