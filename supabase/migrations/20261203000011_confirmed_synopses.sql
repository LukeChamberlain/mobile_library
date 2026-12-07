-- Run once before deploying the synopsis-aware website and embed-books function.
begin;
alter table public.books add column if not exists synopsis text;
alter table public.books add column if not exists synopsis_source text generated always as
  (case when synopsis is not null then 'google_books:' || google_books_id end) stored;
alter table public.books add column if not exists synopsis_hash text generated always as
  (md5('synopsis-v1:' || synopsis)) stored;

-- Both imports and legacy recovery extract only the matched volume's own description.
create or replace function public.volume_synopsis(info jsonb) returns text
language sql immutable strict set search_path = '' as $$
  select case when cardinality(string_to_array(cleaned, ' ')) >= 12 then cleaned end
  from (select btrim(regexp_replace(regexp_replace(info->>'description',
    '<[^>]+>', ' ', 'g'), '[[:space:]]+', ' ', 'g')) as cleaned) normalized
  where jsonb_typeof(info->'description') = 'string'
$$;
create or replace function public.save_volume_synopses(volumes jsonb)
returns void language sql security definer set search_path = '' as $$
  update public.books b set synopsis = public.volume_synopsis(v.volume_info)
  from jsonb_to_recordset(volumes) as v(id text, volume_info jsonb, full_volume boolean)
  where (select auth.uid()) is not null and b.google_books_id = v.id
    and jsonb_typeof(v.volume_info->'title') = 'string'
    and (v.full_volume or public.volume_synopsis(v.volume_info) is not null)
    and b.synopsis is distinct from public.volume_synopsis(v.volume_info);

  insert into public.book_source_records (
    google_books_id, source_name, external_id, source_url, payload, fetched_at
  )
  select v.id, 'google_books', v.id,
    'https://books.google.com/books?id=' || v.id,
    v.volume_info, now()
  from jsonb_to_recordset(volumes) as v(id text, volume_info jsonb, full_volume boolean)
  join public.books b on b.google_books_id = v.id
  where (select auth.uid()) is not null
    and jsonb_typeof(v.volume_info->'title') = 'string'
  on conflict (google_books_id, source_name, external_id) do update
  set source_url = excluded.source_url,
      payload = excluded.payload,
      fetched_at = excluded.fetched_at
$$;
revoke all on function public.save_volume_synopses(jsonb) from public, anon;
grant execute on function public.save_volume_synopses(jsonb) to authenticated;

update public.books b set synopsis = public.volume_synopsis(s.payload)
from public.book_source_records s
where s.google_books_id = b.google_books_id and s.external_id = b.google_books_id
  and s.source_name = 'google_books' and not (s.payload ? 'id')
  and s.payload ?| array['industryIdentifiers','infoLink','canonicalVolumeLink','imageLinks']
  and public.volume_synopsis(s.payload) is not null and b.synopsis is null;
create or replace function public.pending_book_descriptions(p_after text default null)
returns table (google_books_id text)
language sql stable security definer set search_path = ''
as $$
  select b.google_books_id
  from public.books b
  where (select auth.uid()) is not null
    and (p_after is null or b.google_books_id > p_after)
    and b.synopsis_hash is not null
    and not exists (
      select 1 from public.book_description_embeddings e
      where e.google_books_id = b.google_books_id and e.description_hash = b.synopsis_hash and e.model_name = 'Supabase/gte-small'
    )
  order by b.google_books_id
  limit 8
$$;

create or replace function public.match_my_rated_books(p_exclude_book_ids text[] default '{}')
returns table (google_books_id text, seed_id text, similarity double precision)
language sql stable security definer set search_path = ''
as $$
  with my_library as (
    select u.google_books_id, u.rating from public.user_books u
    where u.user_id = (select auth.uid())
  ), excluded as (
    select array(select l.google_books_id from my_library l)
      || coalesce(p_exclude_book_ids, '{}'::text[]) as ids
  ), matches as (
    select hit.google_books_id, seed.google_books_id as seed_id,
      hit.similarity * (seed.rating / 5.0) as similarity
    from my_library seed
    join public.book_description_embeddings e using (google_books_id)
    join public.books source on source.google_books_id = e.google_books_id and source.synopsis_hash = e.description_hash
    cross join excluded
    cross join lateral public.match_books_by_description(e.embedding, 32, excluded.ids) hit
    where seed.rating >= 4 and e.model_name = 'Supabase/gte-small' and hit.similarity > 0
  ), best as (
    select distinct on (m.google_books_id) m.*
    from matches m order by m.google_books_id, m.similarity desc, m.seed_id
  )
  select b.* from best b order by b.similarity desc, b.google_books_id limit 48
$$;

revoke all on function public.pending_book_descriptions(text), public.match_my_rated_books(text[]) from public, anon;
grant execute on function public.pending_book_descriptions(text), public.match_my_rated_books(text[]) to authenticated;

create or replace function public.match_books_by_description(
  p_query_embedding extensions.vector(384), p_match_count integer default 20,
  p_exclude_book_ids text[] default '{}'::text[])
returns table (google_books_id text, similarity double precision)
language sql stable security definer set search_path = '' as $$
  select e.google_books_id, 1 - (e.embedding operator(extensions.<=>) p_query_embedding)
  from public.book_description_embeddings e
  join public.books b on b.google_books_id = e.google_books_id and e.description_hash = b.synopsis_hash
  where (select auth.uid()) is not null and e.model_name = 'Supabase/gte-small'
    and not (e.google_books_id = any(coalesce(p_exclude_book_ids, '{}'::text[])))
  order by e.embedding operator(extensions.<=>) p_query_embedding
  limit greatest(1, least(coalesce(p_match_count, 20), 50))
$$;
-- A slow worker may finish after a newer synopsis arrived. Serialize the final write
-- against edits to the book and discard results for an obsolete version.
create or replace function public.guard_synopsis_embedding() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.books b where b.google_books_id = new.google_books_id
    and b.synopsis_hash = new.description_hash for share;
  if not found then return null; end if;
  return new;
end $$;
drop trigger if exists guard_synopsis_embedding on public.book_description_embeddings;
create trigger guard_synopsis_embedding before insert or update on public.book_description_embeddings
for each row execute function public.guard_synopsis_embedding();
commit;
