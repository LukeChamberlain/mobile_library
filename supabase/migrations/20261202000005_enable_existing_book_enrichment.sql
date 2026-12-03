alter table public.books
  add column if not exists metadata_updated_at timestamptz;

grant update (
  description,
  cover_url,
  categories,
  wikidata_id,
  wikidata_description,
  wikidata_authors,
  wikidata_genres,
  publication_date,
  wikidata_url,
  subtitle,
  publisher,
  published_date_text,
  published_year,
  page_count,
  language_code,
  print_type,
  google_average_rating,
  google_ratings_count,
  isbn_10,
  isbn_13,
  preview_url,
  info_url,
  canonical_url,
  openlibrary_subjects,
  metadata_updated_at
) on public.books to authenticated;

create policy "Signed-in users can enrich book metadata"
on public.books for update to authenticated
using (true)
with check (true);
