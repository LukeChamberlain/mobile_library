# Supabase setup for profiles

The website stores optional profile photos in a public Supabase Storage bucket. Anyone with a photo's URL can view it; the upload policy only lets a signed-in user upload into their own user-ID folder.

## Save books to user accounts

In Supabase, open **SQL Editor** and run `supabase/migrations/20261117000001_create_book_library.sql`, then run `supabase/migrations/20261117000002_add_wikidata_book_details.sql`. The first creates a shared book catalog and a `user_books` table that links each book to the signed-in user's library. The second adds fields for Wikidata descriptions, authors, genres, publication dates, and source links. Row Level Security restricts each user's library links to that user. Books already saved by the older browser-only version are copied into the first signed-in user's library when the website next loads.

## Profile and reading shelves

Run `supabase/migrations/20261201000003_add_profile_shelves.sql` after the two book-library migrations. It enables changing reading status and creates private custom shelves for each account. The profile page stores display name and bio in Supabase Auth user metadata, and custom shelf contents in the database. Profile photos use the avatar bucket described below.

## Rich book metadata and source tracking

After the library, Wikidata, and shelf migrations, run `supabase/migrations/20261202000004_add_book_metadata_catalog.sql`. It adds comparison fields such as publisher, publication year, page count, language, ISBNs, and Google Books ratings. When a reader saves a book, the app records the Google Books volume data and makes one on-demand Open Library lookup (ISBN first when available); it caches source records, stores Open Library subjects, and saves available Wikidata genres and Wikipedia summaries. Failed optional lookups do not prevent the book from being saved. The migration also creates shared tag tables for sourced genres and subjects plus future theme, tone, pacing, setting, conflict, and trope labels.

Run `supabase/migrations/20261202000005_enable_existing_book_enrichment.sql` after migration `20261202000004`. It adds a metadata timestamp and limited update access so the profile's **Enrich up to 20 books** action can fill details for older library entries in small batches. The backfill checks Google Books by volume ID, then caches available Open Library, Wikidata, and Wikipedia data. It waits between books to avoid sending a burst of public API requests.

Run `supabase/migrations/20261202000006_enable_book_ratings.sql` after the book metadata migrations. It allows readers to save their own 1–5 star ratings. The profile uses 4–5 star books to make an early recommendation list from shared catalog subjects and plot descriptions.

Run `supabase/migrations/20261202000007_add_structured_book_reviews.sql` after migration `20261202000006`. It stores optional review choices for liked and disliked themes, liked and disliked story aspects, author preference, and an optional written note. Recommendations use these choices alongside the star rating.

Run `supabase/migrations/20261203000008_enforce_one_shelf_per_account.sql` after migration `20261202000007`. It ties each custom-shelf placement to the signed-in account and enforces one shelf per account and book. Moving a book to another reading or custom shelf automatically removes its previous placement. If a book already appears on multiple custom shelves, the migration keeps one existing placement.

## Add vector search for book descriptions

After the shelf migration, run `supabase/migrations/20261203000009_add_book_description_embeddings.sql`. This enables Supabase's `pgvector` extension, adds one 384-dimension embedding slot per catalog book, and creates a similarity-search function. The table is write-protected from normal signed-in browser clients; the server-side embedding step will write vectors with a privileged key. This migration only prepares storage and search. Book descriptions will not be vector-searchable until embeddings are generated and the recommendation code is connected to this function. The initial model is `Supabase/gte-small`, shown in Supabase's [pgvector guide](https://supabase.com/docs/guides/database/extensions/pgvector).

To generate vectors when books are saved or imported, deploy `supabase/functions/embed-books/index.ts` as an Edge Function named `embed-books`. In the Supabase Dashboard, open **Edge Functions → Deploy a new function → Via Editor**, create the function, and paste in that file's code. Leave the gateway's JWT verification enabled; the function also verifies that the caller is signed in with `@supabase/server`. The website invokes it after saving a catalog book and after each ISBN import batch. It uses Supabase's built-in `gte-small` inference model, so no external embedding API key is needed. This does not backfill books already in the catalog; that requires a separate one-time batch step.

## Import an ISBN list

After migrations `20261202000004` and `20261202000005` are in place, sign in and open your profile. Under **Upload ISBNs**, choose a `.txt` or `.csv` file. The site reads the list, removes duplicates, recalculates ISBN-13 check digits when needed, and automatically looks up every supported ISBN in Google Books. It saves records to the shared `books` catalog, not your personal shelf.

The import checkpoints every 25 lookups in your browser, so you can pause or resume after a connection problem. Google Books uses one request per ISBN; if its daily quota runs out, wait for the quota to reset and resume. The import saves Google Books details, categories, and source data in batches. It skips per-book Open Library, Wikidata, and Wikipedia lookups to keep a large import from creating thousands of additional requests. It uses the existing `VITE_GOOGLE_BOOKS_API_KEY` from `.env.local`; never put a Supabase service-role key in the website.

## Create the avatar bucket

In Supabase, open **SQL Editor** and run `supabase/migrations/20261117000000_create_avatars_bucket.sql`. This creates the `avatars` bucket and restricts uploads to JPG, PNG, and WebP files up to 2 MB.

## Enforce password requirements

In the Supabase dashboard, open the project's **Authentication** settings and set the password minimum length to **9**. Select the option requiring **lowercase letters, uppercase letters, numbers, and symbols**. The website also checks these rules and requires the confirmation field to match, while Supabase enforces the password strength when creating an account.

## Google profile information

Google sign-in requests the `openid`, `email`, and `profile` scopes. In Google Auth Platform, make sure `openid`, `userinfo.email`, and `userinfo.profile` are enabled in **Data Access**. Supabase returns the account's name, email, and profile photo when Google provides them.
