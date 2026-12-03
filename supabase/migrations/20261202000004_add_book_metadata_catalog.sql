upalter table public.books
  add column if not exists subtitle text,
  add column if not exists publisher text,
  add column if not exists published_date_text text,
  add column if not exists published_year integer,
  add column if not exists page_count integer check (page_count is null or page_count > 0),
  add column if not exists language_code text,
  add column if not exists print_type text,
  add column if not exists google_average_rating numeric(3, 2),
  add column if not exists google_ratings_count integer,
  add column if not exists isbn_10 text,
  add column if not exists isbn_13 text,
  add column if not exists preview_url text,
  add column if not exists info_url text,
  add column if not exists canonical_url text,
  add column if not exists openlibrary_subjects text[] not null default '{}';

create index if not exists books_published_year_idx on public.books (published_year);
create index if not exists books_page_count_idx on public.books (page_count);
create index if not exists books_isbn_10_idx on public.books (isbn_10);
create index if not exists books_isbn_13_idx on public.books (isbn_13);
create index if not exists books_categories_idx on public.books using gin (categories);
create index if not exists books_openlibrary_subjects_idx on public.books using gin (openlibrary_subjects);

create table public.book_source_records (
  google_books_id text not null references public.books(google_books_id) on delete cascade,
  source_name text not null check (source_name in ('google_books', 'open_library', 'wikidata', 'wikipedia')),
  external_id text not null,
  source_url text,
  payload jsonb not null default '{}'::jsonb,
  fetched_at timestamptz not null default now(),
  primary key (google_books_id, source_name, external_id)
);

alter table public.book_source_records enable row level security;
grant select, insert on public.book_source_records to authenticated;

create policy "Signed-in users can view book sources"
on public.book_source_records for select to authenticated
using (true);

create policy "Signed-in users can record book sources"
on public.book_source_records for insert to authenticated
with check (true);

create table public.book_tags (
  id uuid primary key default gen_random_uuid(),
  tag_type text not null check (tag_type in ('genre', 'theme', 'tone', 'pace', 'setting', 'conflict', 'trope', 'subject')),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  normalized_name text not null,
  created_at timestamptz not null default now(),
  unique (tag_type, normalized_name)
);

create table public.book_tag_assignments (
  id uuid primary key default gen_random_uuid(),
  google_books_id text not null references public.books(google_books_id) on delete cascade,
  book_tag_id uuid not null references public.book_tags(id) on delete cascade,
  source_name text not null check (source_name in ('google_books', 'open_library', 'wikidata', 'wikipedia', 'reader', 'ai_estimate')),
  confidence numeric(4, 3) not null default 1.000 check (confidence between 0 and 1),
  evidence text,
  verified boolean not null default false,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

create unique index book_tag_assignments_user_source_idx
  on public.book_tag_assignments (google_books_id, book_tag_id, source_name, created_by);
create index book_tag_assignments_book_idx on public.book_tag_assignments (google_books_id);
create index book_tag_assignments_tag_idx on public.book_tag_assignments (book_tag_id);

alter table public.book_tags enable row level security;
alter table public.book_tag_assignments enable row level security;

grant select, insert on public.book_tags to authenticated;
grant select, insert on public.book_tag_assignments to authenticated;

create policy "Signed-in users can view book tags"
on public.book_tags for select to authenticated
using (true);

create policy "Signed-in users can add book tags"
on public.book_tags for insert to authenticated
with check (true);

create policy "Signed-in users can view book tag assignments"
on public.book_tag_assignments for select to authenticated
using (true);

create policy "Users can add their own book tag assignments"
on public.book_tag_assignments for insert to authenticated
with check ((select auth.uid()) = created_by);
