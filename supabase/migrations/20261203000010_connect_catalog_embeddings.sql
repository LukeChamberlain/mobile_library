-- Run after migration 09. Both helpers expose book IDs, never raw vectors.
create or replace function public.pending_book_descriptions(p_after text default null)
returns table (google_books_id text)
language sql stable security definer set search_path = ''
as $$
  select b.google_books_id
  from public.books b
  where (select auth.uid()) is not null
    and (p_after is null or b.google_books_id > p_after)
    and (b.description ~ '[^[:space:]]' or b.wikidata_description ~ '[^[:space:]]')
    and not exists (
      select 1 from public.book_description_embeddings e
      where e.google_books_id = b.google_books_id and e.model_name = 'Supabase/gte-small'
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
