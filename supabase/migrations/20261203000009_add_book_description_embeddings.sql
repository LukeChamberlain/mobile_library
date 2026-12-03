create extension if not exists vector with schema extensions;

create table if not exists public.book_description_embeddings (
  google_books_id text primary key
    references public.books(google_books_id) on delete cascade,
  model_name text not null default 'Supabase/gte-small',
  description_hash text not null,
  embedding extensions.vector(384) not null,
  updated_at timestamptz not null default now()
);

alter table public.book_description_embeddings enable row level security;
revoke all on public.book_description_embeddings from anon, authenticated;
grant all on public.book_description_embeddings to service_role;

create index if not exists book_description_embeddings_hnsw_idx
  on public.book_description_embeddings
  using hnsw (embedding extensions.vector_cosine_ops);

create or replace function public.match_books_by_description(
  p_query_embedding extensions.vector(384),
  p_match_count integer default 20,
  p_exclude_book_ids text[] default '{}'::text[]
)
returns table (
  google_books_id text,
  similarity double precision
)
language plpgsql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in before searching book recommendations.';
  end if;

  return query
  select embeddings.google_books_id,
         1 - (embeddings.embedding <=> p_query_embedding) as similarity
  from public.book_description_embeddings as embeddings
  where not (embeddings.google_books_id = any(coalesce(p_exclude_book_ids, '{}'::text[])))
  order by embeddings.embedding <=> p_query_embedding
  limit greatest(1, least(coalesce(p_match_count, 20), 50));
end;
$$;

revoke all on function public.match_books_by_description(extensions.vector, integer, text[]) from public;
grant execute on function public.match_books_by_description(extensions.vector, integer, text[]) to authenticated;
