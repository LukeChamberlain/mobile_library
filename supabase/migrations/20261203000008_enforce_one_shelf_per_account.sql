alter table public.user_books
  drop constraint if exists user_books_status_check,
  add constraint user_books_status_check
    check (status in ('want_to_read', 'reading', 'read', 'did_not_finish', 'custom'));

alter table public.book_shelf_books
  add column if not exists user_id uuid;

update public.book_shelf_books as links
set user_id = shelves.user_id
from public.book_shelves as shelves
where shelves.id = links.shelf_id
  and links.user_id is null;

delete from public.book_shelf_books as links
where not exists (
  select 1
  from public.user_books as user_book
  where user_book.user_id = links.user_id
    and user_book.google_books_id = links.google_books_id
);

with ranked_links as (
  select ctid,
         row_number() over (
           partition by user_id, google_books_id
           order by added_at asc, shelf_id asc
         ) as position
  from public.book_shelf_books
)
delete from public.book_shelf_books as links
using ranked_links
where links.ctid = ranked_links.ctid
  and ranked_links.position > 1;

alter table public.book_shelf_books
  alter column user_id set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'book_shelf_books_user_book_fkey'
      and conrelid = 'public.book_shelf_books'::regclass
  ) then
    alter table public.book_shelf_books
      add constraint book_shelf_books_user_book_fkey
      foreign key (user_id, google_books_id)
      references public.user_books(user_id, google_books_id)
      on delete cascade;
  end if;
end;
$$;

create unique index if not exists book_shelf_books_one_shelf_per_user_book_idx
  on public.book_shelf_books(user_id, google_books_id);

update public.user_books as user_book
set status = 'custom'
where exists (
  select 1
  from public.book_shelf_books as shelf_book
  where shelf_book.user_id = user_book.user_id
    and shelf_book.google_books_id = user_book.google_books_id
);

drop policy if exists "Users can view books on their own custom shelves" on public.book_shelf_books;
drop policy if exists "Users can add books to their own custom shelves" on public.book_shelf_books;
drop policy if exists "Users can remove books from their own custom shelves" on public.book_shelf_books;
drop policy if exists "Users can view their own custom shelf books" on public.book_shelf_books;

create policy "Users can view their own custom shelf books"
on public.book_shelf_books for select to authenticated
using ((select auth.uid()) = user_id);

revoke insert, delete on public.book_shelf_books from authenticated;
grant select on public.book_shelf_books to authenticated;
revoke delete on public.book_shelves from authenticated;
revoke update (status) on public.user_books from authenticated;

create or replace function public.move_book_to_shelf(
  p_google_books_id text,
  p_reading_status text default null,
  p_shelf_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then
    raise exception 'Sign in before moving a book to a shelf.';
  end if;

  if (p_reading_status is null) = (p_shelf_id is null) then
    raise exception 'Choose one reading shelf or one custom shelf.';
  end if;

  perform 1
  from public.user_books
  where user_id = current_user_id
    and google_books_id = p_google_books_id
  for update;
  if not found then
    raise exception 'This book is not saved to your account.';
  end if;

  if p_shelf_id is not null then
    if not exists (
      select 1 from public.book_shelves
      where id = p_shelf_id and user_id = current_user_id
    ) then
      raise exception 'That shelf does not belong to your account.';
    end if;

    delete from public.book_shelf_books
    where user_id = current_user_id
      and google_books_id = p_google_books_id;

    insert into public.book_shelf_books(user_id, shelf_id, google_books_id)
    values (current_user_id, p_shelf_id, p_google_books_id);

    update public.user_books
    set status = 'custom'
    where user_id = current_user_id
      and google_books_id = p_google_books_id;
  else
    if p_reading_status not in ('want_to_read', 'reading', 'read', 'did_not_finish') then
      raise exception 'Choose a valid reading shelf.';
    end if;

    delete from public.book_shelf_books
    where user_id = current_user_id
      and google_books_id = p_google_books_id;

    update public.user_books
    set status = p_reading_status
    where user_id = current_user_id
      and google_books_id = p_google_books_id;
  end if;
end;
$$;

create or replace function public.delete_custom_book_shelf(p_shelf_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then
    raise exception 'Sign in before deleting a shelf.';
  end if;

  if not exists (
    select 1 from public.book_shelves
    where id = p_shelf_id and user_id = current_user_id
  ) then
    raise exception 'That shelf does not belong to your account.';
  end if;

  update public.user_books as user_book
  set status = 'want_to_read'
  where user_book.user_id = current_user_id
    and user_book.status = 'custom'
    and exists (
      select 1 from public.book_shelf_books as shelf_book
      where shelf_book.user_id = current_user_id
        and shelf_book.shelf_id = p_shelf_id
        and shelf_book.google_books_id = user_book.google_books_id
    );

  delete from public.book_shelves
  where id = p_shelf_id and user_id = current_user_id;
end;
$$;

revoke all on function public.move_book_to_shelf(text, text, uuid) from public;
revoke all on function public.delete_custom_book_shelf(uuid) from public;
grant execute on function public.move_book_to_shelf(text, text, uuid) to authenticated;
grant execute on function public.delete_custom_book_shelf(uuid) to authenticated;
