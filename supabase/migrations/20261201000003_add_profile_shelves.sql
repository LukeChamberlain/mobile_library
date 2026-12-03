create table public.book_shelves (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  description text check (char_length(description) <= 160),
  created_at timestamptz not null default now()
);

create unique index book_shelves_user_name_idx
  on public.book_shelves (user_id, lower(name));

create table public.book_shelf_books (
  shelf_id uuid not null references public.book_shelves(id) on delete cascade,
  google_books_id text not null references public.books(google_books_id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (shelf_id, google_books_id)
);

alter table public.book_shelves enable row level security;
alter table public.book_shelf_books enable row level security;

grant select, insert, update, delete on public.book_shelves to authenticated;
grant select, insert, delete on public.book_shelf_books to authenticated;
grant update (status) on public.user_books to authenticated;

create policy "Users can view their own custom shelves"
on public.book_shelves for select to authenticated
using ((select auth.uid()) = user_id);

create policy "Users can create their own custom shelves"
on public.book_shelves for insert to authenticated
with check ((select auth.uid()) = user_id);

create policy "Users can update their own custom shelves"
on public.book_shelves for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "Users can delete their own custom shelves"
on public.book_shelves for delete to authenticated
using ((select auth.uid()) = user_id);

create policy "Users can view books on their own custom shelves"
on public.book_shelf_books for select to authenticated
using (
  exists (
    select 1 from public.book_shelves
    where book_shelves.id = book_shelf_books.shelf_id
      and book_shelves.user_id = (select auth.uid())
  )
);

create policy "Users can add books to their own custom shelves"
on public.book_shelf_books for insert to authenticated
with check (
  exists (
    select 1 from public.book_shelves
    where book_shelves.id = book_shelf_books.shelf_id
      and book_shelves.user_id = (select auth.uid())
  )
);

create policy "Users can remove books from their own custom shelves"
on public.book_shelf_books for delete to authenticated
using (
  exists (
    select 1 from public.book_shelves
    where book_shelves.id = book_shelf_books.shelf_id
      and book_shelves.user_id = (select auth.uid())
  )
);

create policy "Users can update reading status for their own books"
on public.user_books for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);
