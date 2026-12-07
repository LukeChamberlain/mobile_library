-- The website requests an embedding immediately after saving a synopsis. This
-- small worker catches rate limits, browser closures, and migrated catalog rows.
begin;
create extension if not exists pg_cron;
create extension if not exists pg_net;

alter table public.books
  add column if not exists synopsis_retry_at timestamptz;

select cron.schedule(
  'blue-ribbon-synopsis-retry',
  '* * * * *',
  $job$
    with settings as materialized (
      select
        (select decrypted_secret from vault.decrypted_secrets where name = 'blue_ribbon_project_url') as project_url,
        (select decrypted_secret from vault.decrypted_secrets where name = 'blue_ribbon_worker_key') as worker_key
    ), due as (
      select b.google_books_id
      from public.books b
      cross join settings s
      where s.project_url is not null
        and s.worker_key is not null
        and b.synopsis_hash is not null
        and (b.synopsis_retry_at is null or b.synopsis_retry_at <= now())
        and not exists (
          select 1
          from public.book_description_embeddings e
          where e.google_books_id = b.google_books_id
            and e.description_hash = b.synopsis_hash
            and e.model_name = 'Supabase/gte-small'
        )
      order by b.synopsis_retry_at nulls first, b.google_books_id
      limit 2
      for update of b skip locked
    ), claimed as (
      update public.books b
      set synopsis_retry_at = now() + interval '10 minutes'
      from due
      where b.google_books_id = due.google_books_id
      returning b.google_books_id
    )
    select net.http_post(
      url := rtrim(s.project_url, '/') || '/functions/v1/embed-books',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', s.worker_key
      ),
      body := jsonb_build_object('book_ids', jsonb_build_array(c.google_books_id)),
      timeout_milliseconds := 45000
    )
    from claimed c
    cross join settings s;
  $job$
);
commit;
