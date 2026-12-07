-- Semantic search should only use confirmed Google Books synopses.
-- Older Wikidata descriptions remain in the database for historical records,
-- but they are no longer eligible for embedding or recommendation search.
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
      select 1
      from public.book_description_embeddings e
      where e.google_books_id = b.google_books_id
        and e.description_hash = b.synopsis_hash
        and e.model_name = 'Supabase/gte-small'
    )
  order by b.google_books_id
  limit 8
$$;

revoke all on function public.pending_book_descriptions(text) from public, anon;
grant execute on function public.pending_book_descriptions(text) to authenticated;
