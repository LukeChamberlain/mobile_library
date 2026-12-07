import { clearLegacyLibrary, loadLegacyLibrary } from '../lib/libraryStorage';
import { supabase } from '../lib/supabase';
import { getGoogleBookById } from './googleBooks';
import { findOpenLibraryMatch, type OpenLibraryMatch } from './openLibrary';
import { findWikidataDetails } from './wikidata';
import { getWikipediaSummary, type WikipediaSummary } from './wikipedia';
import type { Book, BookReview, BookShelfStatus, ReadingStatus, WikidataBookDetails } from '../types/book';

type BookRecord = {
  google_books_id: string;
  title: string;
  authors: string[];
  synopsis: string | null;
  synopsis_source: string | null;
  cover_url: string | null;
  categories: string[];
  wikidata_id: string | null;
  wikidata_description: string | null;
  wikidata_authors: string[];
  wikidata_genres: string[];
  publication_date: string | null;
  wikidata_url: string | null;
  subtitle: string | null;
  publisher: string | null;
  published_date_text: string | null;
  published_year: number | null;
  page_count: number | null;
  language_code: string | null;
  print_type: string | null;
  google_average_rating: number | null;
  google_ratings_count: number | null;
  isbn_10: string | null;
  isbn_13: string | null;
  preview_url: string | null;
  info_url: string | null;
  canonical_url: string | null;
  openlibrary_subjects: string[];
  metadata_updated_at: string | null;
};

type UserBookRecord = {
  google_books_id: string;
  status: BookShelfStatus;
  rating: number | null;
  liked_themes: string[];
  disliked_themes: string[];
  liked_aspects: string[];
  disliked_aspects: string[];
  author_preference: 'yes' | 'no' | 'maybe' | null;
  review_text: string | null;
  books: BookRecord | null;
};

type CatalogRecommendationRecord = Pick<BookRecord,
  'google_books_id' | 'title' | 'authors' | 'synopsis' | 'synopsis_source' | 'cover_url' | 'categories' | 'wikidata_id' |
  'wikidata_description' | 'wikidata_authors' | 'wikidata_genres' | 'publication_date' | 'wikidata_url' |
  'subtitle' | 'publisher' | 'published_date_text' | 'published_year' | 'page_count' | 'language_code' |
  'print_type' | 'google_average_rating' | 'google_ratings_count' | 'isbn_10' | 'isbn_13' | 'preview_url' |
  'info_url' | 'canonical_url' | 'openlibrary_subjects' | 'metadata_updated_at'>;

export type BookRecommendation = {
  book: Book;
  score: number;
  descriptionScore: number;
  matchCount: number;
  matches: string[];
};

function requireSupabase() {
  if (!supabase) throw new Error('Connect your Supabase project before saving books.');
  return supabase;
}

async function saveVolumeSynopses(client: NonNullable<typeof supabase>, books: Book[], fullVolume = false) {
  const volumes = books.flatMap(book => book.googleBooks?.rawVolumeInfo
    ? [{ id: book.id, volume_info: book.googleBooks.rawVolumeInfo, full_volume: fullVolume }]
    : []);
  if (!volumes.length) return;
  const { error } = await client.rpc('save_volume_synopses', { volumes });
  if (error) throw error;
}

async function requestBookEmbeddings(googleBooksIds: string[]): Promise<void> {
  if (!googleBooksIds.length) return;
  const client = requireSupabase();
  for (let start = 0; start < googleBooksIds.length; start += 8) {
    const { error } = await client.functions.invoke('embed-books', {
      body: { book_ids: googleBooksIds.slice(start, start + 8) },
    });
    if (error) throw error;
  }
}

function normalizedTag(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
}

async function saveTags(
  client: NonNullable<typeof supabase>,
  userId: string,
  googleBooksId: string,
  tagType: 'genre' | 'subject',
  sourceName: 'google_books' | 'open_library' | 'wikidata',
  values: string[],
): Promise<void> {
  const names = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
  if (!names.length) return;

  const tagRows = names.map((name) => ({
    tag_type: tagType,
    name,
    normalized_name: normalizedTag(name),
  }));
  const { error: upsertError } = await client.from('book_tags').upsert(tagRows, {
    onConflict: 'tag_type,normalized_name',
    ignoreDuplicates: true,
  });
  if (upsertError) throw upsertError;

  const { data: savedTags, error: lookupError } = await client.from('book_tags')
    .select('id, normalized_name')
    .eq('tag_type', tagType)
    .in('normalized_name', tagRows.map((tag) => tag.normalized_name));
  if (lookupError) throw lookupError;

  const assignmentRows = (savedTags ?? []).map((tag) => ({
    google_books_id: googleBooksId,
    book_tag_id: tag.id,
    source_name: sourceName,
    confidence: 1,
    verified: sourceName === 'wikidata',
    created_by: userId,
  }));
  if (!assignmentRows.length) return;
  const { error: assignmentError } = await client.from('book_tag_assignments').upsert(assignmentRows, {
    onConflict: 'google_books_id,book_tag_id,source_name,created_by',
    ignoreDuplicates: true,
  });
  if (assignmentError) throw assignmentError;
}

async function getCachedOpenLibraryRecord(
  client: NonNullable<typeof supabase>,
  googleBooksId: string,
): Promise<OpenLibraryMatch | null> {
  const { data, error } = await client.from('book_source_records')
    .select('payload')
    .eq('google_books_id', googleBooksId)
    .eq('source_name', 'open_library')
    .contains('payload', { version: 2 })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.payload as OpenLibraryMatch | null ?? null;
}

async function addBookToCatalog(
  client: NonNullable<typeof supabase>,
  userId: string,
  book: Book,
  details?: WikidataBookDetails,
  wikipediaSummary?: WikipediaSummary,
  updateExisting = false,
): Promise<void> {
  const google = book.googleBooks;
  const cachedOpenLibrary = await getCachedOpenLibraryRecord(client, book.id);
  const openLibrary = cachedOpenLibrary ?? await findOpenLibraryMatch(book);
  const openLibrarySubjects = openLibrary?.subject ?? [];
  const isbn10 = google?.industryIdentifiers.find((item) => item.type === 'ISBN_10')?.identifier;
  const isbn13 = google?.industryIdentifiers.find((item) => item.type === 'ISBN_13')?.identifier;
  const publishedDate = google?.publishedDate ?? openLibrary?.published;
  const year = publishedDate?.match(/\b(1[0-9]{3}|20[0-9]{2})\b/)?.[0];
  const googleSourcePayload = google?.rawVolumeInfo ?? {
    id: book.id,
    title: book.title,
    authors: book.authors,
    description: book.description,
    categories: book.categories ?? [],
  };

  const catalogData = {
    google_books_id: book.id,
    title: book.title,
    subtitle: google?.subtitle ?? null,
    authors: book.authors,
    description: book.description ?? null,
    cover_url: book.thumbnail ?? null,
    categories: google?.categories ?? book.categories ?? [],
    wikidata_id: details?.id ?? null,
    wikidata_description: details?.description ?? null,
    wikidata_authors: details?.authors ?? [],
    wikidata_genres: details?.genres ?? [],
    publication_date: details?.publicationDate ?? null,
    wikidata_url: details?.entityUrl ?? null,
    publisher: google?.publisher ?? openLibrary?.publisher?.[0] ?? null,
    published_date_text: publishedDate ?? null,
    published_year: year ? Number(year) : null,
    page_count: google?.pageCount && google.pageCount > 0 ? google.pageCount : openLibrary?.pages ?? null,
    language_code: google?.language ?? null,
    print_type: google?.printType ?? null,
    google_average_rating: google?.averageRating ?? null,
    google_ratings_count: google?.ratingsCount ?? null,
    isbn_10: isbn10 ?? null,
    isbn_13: isbn13 ?? null,
    preview_url: google?.previewLink ?? null,
    info_url: google?.infoLink ?? null,
    canonical_url: google?.canonicalVolumeLink ?? null,
    openlibrary_subjects: openLibrarySubjects,
    metadata_updated_at: new Date().toISOString(),
  };
  const { google_books_id: _id, title: _title, authors: _authors, ...metadataUpdates } = catalogData;
  const { error } = updateExisting
    ? await client.from('books').update(metadataUpdates).eq('google_books_id', book.id)
    : await client.from('books').upsert(catalogData, {
      onConflict: 'google_books_id',
      ignoreDuplicates: true,
    });
  if (error) throw error;

  await saveVolumeSynopses(client, [book], updateExisting);

  const sourceRecords = [{
    google_books_id: book.id,
    source_name: 'google_books',
    external_id: book.id,
    source_url: google?.canonicalVolumeLink ?? google?.infoLink ?? `https://books.google.com/books?id=${encodeURIComponent(book.id)}`,
    payload: googleSourcePayload,
  }];
  if (openLibrary?.key) {
    sourceRecords.push({
      google_books_id: book.id,
      source_name: 'open_library',
      external_id: openLibrary.key,
      source_url: `https://openlibrary.org${openLibrary.key}`,
      payload: openLibrary,
    });
  }
  if (details) {
    sourceRecords.push({
      google_books_id: book.id,
      source_name: 'wikidata',
      external_id: details.id,
      source_url: details.entityUrl,
      payload: details,
    });
  }
  if (wikipediaSummary) {
    sourceRecords.push({
      google_books_id: book.id,
      source_name: 'wikipedia',
      external_id: wikipediaSummary.title,
      source_url: wikipediaSummary.url,
      payload: wikipediaSummary,
    });
  }
  const { error: sourceError } = await client.from('book_source_records').upsert(sourceRecords, {
    onConflict: 'google_books_id,source_name,external_id',
    ignoreDuplicates: true,
  });
  if (sourceError) throw sourceError;

  await Promise.all([
    saveTags(client, userId, book.id, 'subject', 'google_books', google?.categories ?? book.categories ?? []),
    saveTags(client, userId, book.id, 'subject', 'open_library', openLibrarySubjects),
    saveTags(client, userId, book.id, 'genre', 'wikidata', details?.genres ?? []),
  ]);
  try {
    await requestBookEmbeddings([book.id]);
  } catch (error) {
    console.warn(`Book saved without a description embedding (${book.id}).`, error);
  }
}

export async function loadCatalogBookIds(googleBooksIds: string[]): Promise<Set<string>> {
  if (!googleBooksIds.length) return new Set();
  const { data, error } = await requireSupabase()
    .from('books')
    .select('google_books_id')
    .in('google_books_id', googleBooksIds);
  if (error) throw error;
  return new Set((data ?? []).map((row) => row.google_books_id as string));
}

/** Saves a Google Books page in a few database requests, without per-book source lookups. */
export async function importBooksToCatalogBatch(userId: string, books: Book[]): Promise<void> {
  if (!books.length) return;
  const client = requireSupabase();
  const catalogRows = books.map((book) => {
    const google = book.googleBooks;
    const isbn10 = google?.industryIdentifiers.find((item) => item.type === 'ISBN_10')?.identifier;
    const isbn13 = google?.industryIdentifiers.find((item) => item.type === 'ISBN_13')?.identifier;
    const publishedDate = google?.publishedDate;
    const year = publishedDate?.match(/\b(1[0-9]{3}|20[0-9]{2})\b/)?.[0];
    return {
      google_books_id: book.id,
      title: book.title,
      subtitle: google?.subtitle ?? null,
      authors: book.authors,
      description: book.description ?? null,
      cover_url: book.thumbnail ?? null,
      categories: google?.categories ?? book.categories ?? [],
      publisher: google?.publisher ?? null,
      published_date_text: publishedDate ?? null,
      published_year: year ? Number(year) : null,
      page_count: google?.pageCount && google.pageCount > 0 ? google.pageCount : null,
      language_code: google?.language ?? null,
      print_type: google?.printType ?? null,
      google_average_rating: google?.averageRating ?? null,
      google_ratings_count: google?.ratingsCount ?? null,
      isbn_10: isbn10 ?? null,
      isbn_13: isbn13 ?? null,
      preview_url: google?.previewLink ?? null,
      info_url: google?.infoLink ?? null,
      canonical_url: google?.canonicalVolumeLink ?? null,
      metadata_updated_at: new Date().toISOString(),
    };
  });
  const { error: booksError } = await client.from('books').upsert(catalogRows, {
    onConflict: 'google_books_id',
    ignoreDuplicates: true,
  });
  if (booksError) throw booksError;
  await saveVolumeSynopses(client, books);
  try {
    await requestBookEmbeddings(books.map((book) => book.id));
  } catch (error) {
    console.warn('ISBN import saved; some book descriptions could not be embedded yet.', error);
  }

  const sourceRows = books.map((book) => ({
    google_books_id: book.id,
    source_name: 'google_books',
    external_id: book.id,
    source_url: book.googleBooks?.canonicalVolumeLink ?? book.googleBooks?.infoLink ?? `https://books.google.com/books?id=${encodeURIComponent(book.id)}`,
    payload: book.googleBooks?.rawVolumeInfo ?? {
      id: book.id,
      title: book.title,
      authors: book.authors,
      description: book.description,
      categories: book.categories ?? [],
    },
  }));
  const { error: sourceError } = await client.from('book_source_records').upsert(sourceRows, {
    onConflict: 'google_books_id,source_name,external_id',
    ignoreDuplicates: true,
  });
  if (sourceError) throw sourceError;

  const tagNames = [...new Set(books.flatMap((book) => book.googleBooks?.categories ?? book.categories ?? []).map((name) => name.trim()).filter(Boolean))];
  if (!tagNames.length) return;
  const tagRows = tagNames.map((name) => ({ tag_type: 'subject', name, normalized_name: normalizedTag(name) }));
  const { error: tagsError } = await client.from('book_tags').upsert(tagRows, {
    onConflict: 'tag_type,normalized_name',
    ignoreDuplicates: true,
  });
  if (tagsError) throw tagsError;

  const normalizedNames = tagRows.map((tag) => tag.normalized_name);
  const { data: savedTags, error: lookupError } = await client.from('book_tags')
    .select('id, normalized_name')
    .eq('tag_type', 'subject')
    .in('normalized_name', normalizedNames);
  if (lookupError) throw lookupError;

  const tagIdByName = new Map((savedTags ?? []).map((tag) => [tag.normalized_name as string, tag.id as string]));
  const assignmentRows = books.flatMap((book) => [...new Set((book.googleBooks?.categories ?? book.categories ?? []).map(normalizedTag))]
    .flatMap((normalizedName) => {
      const tagId = tagIdByName.get(normalizedName);
      return tagId ? [{
        google_books_id: book.id,
        book_tag_id: tagId,
        source_name: 'google_books',
        confidence: 1,
        verified: false,
        created_by: userId,
      }] : [];
    }));
  if (!assignmentRows.length) return;
  const { error: assignmentsError } = await client.from('book_tag_assignments').upsert(assignmentRows, {
    onConflict: 'google_books_id,book_tag_id,source_name,created_by',
    ignoreDuplicates: true,
  });
  if (assignmentsError) throw assignmentsError;
}

export async function addBookToLibrary(
  userId: string,
  book: Book,
  details?: WikidataBookDetails,
  status: ReadingStatus = 'want_to_read',
  wikipediaSummary?: WikipediaSummary,
): Promise<void> {
  const client = requireSupabase();
  await addBookToCatalog(client, userId, book, details, wikipediaSummary);

  const { error } = await client.from('user_books').upsert({
    user_id: userId,
    google_books_id: book.id,
    status,
  }, {
    onConflict: 'user_id,google_books_id',
    ignoreDuplicates: true,
  });
  if (error) throw error;
}

export async function enrichSavedBook(userId: string, savedBook: Book): Promise<Book> {
  const client = requireSupabase();
  const freshBook = await getGoogleBookById(savedBook.id);
  if (!freshBook) throw new Error(`Google Books no longer has a record for “${savedBook.title}”.`);

  let details: WikidataBookDetails | undefined;
  try { details = (await findWikidataDetails(freshBook)) ?? undefined; } catch { /* optional source */ }
  let wikipediaSummary: WikipediaSummary | undefined;
  try {
    const articleTitle = details?.wikipediaTitle;
    if (articleTitle) wikipediaSummary = (await getWikipediaSummary(articleTitle)) ?? undefined;
  } catch { /* optional source */ }

  const enrichedBook = { ...freshBook, status: savedBook.status, wikidata: details };
  await addBookToCatalog(client, userId, enrichedBook, details, wikipediaSummary, true);
  return { ...enrichedBook, metadataUpdatedAt: new Date().toISOString() };
}

export async function removeBookFromLibrary(userId: string, googleBooksId: string): Promise<void> {
  const { error } = await requireSupabase()
    .from('user_books')
    .delete()
    .eq('user_id', userId)
    .eq('google_books_id', googleBooksId);
  if (error) throw error;
}

export async function updateBookStatus(_userId: string, googleBooksId: string, status: ReadingStatus): Promise<void> {
  const { error } = await requireSupabase().rpc('move_book_to_shelf', {
    p_google_books_id: googleBooksId,
    p_reading_status: status,
    p_shelf_id: null,
  });
  if (error) throw error;
}

export async function updateBookRating(userId: string, googleBooksId: string, rating: number | null): Promise<void> {
  const { error } = await requireSupabase()
    .from('user_books')
    .update({ rating })
    .eq('user_id', userId)
    .eq('google_books_id', googleBooksId);
  if (error) throw error;
}

export async function saveBookReview(userId: string, googleBooksId: string, review: BookReview): Promise<void> {
  const { error } = await requireSupabase()
    .from('user_books')
    .update({
      liked_themes: review.likedThemes,
      disliked_themes: review.dislikedThemes,
      liked_aspects: review.likedAspects,
      disliked_aspects: review.dislikedAspects,
      author_preference: review.authorPreference,
      review_text: review.note?.trim() || null,
    })
    .eq('user_id', userId)
    .eq('google_books_id', googleBooksId);
  if (error) throw error;
}

function recommendationCategoryTokens(categories: string[]): Set<string> {
  const broad = new Set(['fiction', 'nonfiction', 'general', 'books', 'juvenile', 'literature', 'english', 'language']);
  return new Set(categories
    .flatMap((category) => category.toLocaleLowerCase().split(/[\/>,;|]+/))
    .flatMap((segment) => segment.split(/[^\p{L}\p{N}]+/u))
    .filter((word) => word.length > 2 && !broad.has(word)));
}

function recommendationDescriptionTerms(description: string | undefined): Set<string> {
  const stopWords = new Set(['about', 'after', 'again', 'also', 'been', 'before', 'being', 'between', 'could', 'every', 'from', 'have', 'into', 'just', 'more', 'most', 'over', 'their', 'there', 'these', 'they', 'this', 'through', 'under', 'until', 'upon', 'very', 'when', 'where', 'which', 'while', 'will', 'with', 'would', 'your', 'them', 'than', 'that', 'then', 'what', 'were', 'your', 'book', 'story', 'novel', 'author']);
  return new Set((description ?? '').slice(0, 2600).toLocaleLowerCase().match(/[\p{L}]{4,}/gu)?.filter((word) => !stopWords.has(word)) ?? []);
}

export const catalogBookColumns = 'google_books_id,title,authors,synopsis,synopsis_source,cover_url,categories,wikidata_id,wikidata_description,wikidata_authors,wikidata_genres,publication_date,wikidata_url,subtitle,publisher,published_date_text,published_year,page_count,language_code,print_type,google_average_rating,google_ratings_count,isbn_10,isbn_13,preview_url,info_url,canonical_url,openlibrary_subjects,metadata_updated_at';

export function mapCatalogRecommendation(row: CatalogRecommendationRecord): Book {
  return {
    id: row.google_books_id,
    title: row.title,
    authors: row.authors ?? [],
    description: row.synopsis ?? undefined,
    synopsisSource: row.synopsis_source ?? undefined,
    thumbnail: row.cover_url ?? undefined,
    categories: [...new Set([
      ...(row.categories ?? []),
      ...(row.openlibrary_subjects ?? []),
      ...(row.wikidata_genres ?? []),
    ])],
    metadataUpdatedAt: row.metadata_updated_at ?? undefined,
    googleBooks: {
      subtitle: row.subtitle ?? undefined,
      publisher: row.publisher ?? undefined,
      publishedDate: row.published_date_text ?? undefined,
      pageCount: row.page_count ?? undefined,
      categories: row.categories ?? [],
      language: row.language_code ?? undefined,
      printType: row.print_type ?? undefined,
      averageRating: row.google_average_rating ?? undefined,
      ratingsCount: row.google_ratings_count ?? undefined,
      industryIdentifiers: [
        ...(row.isbn_10 ? [{ type: 'ISBN_10', identifier: row.isbn_10 }] : []),
        ...(row.isbn_13 ? [{ type: 'ISBN_13', identifier: row.isbn_13 }] : []),
      ],
      previewLink: row.preview_url ?? undefined,
      infoLink: row.info_url ?? undefined,
      canonicalVolumeLink: row.canonical_url ?? undefined,
    },
    wikidata: row.wikidata_id ? {
      id: row.wikidata_id,
      title: row.title,
      description: row.wikidata_description ?? undefined,
      authors: row.wikidata_authors ?? [],
      genres: row.wikidata_genres ?? [],
      publicationDate: row.publication_date ?? undefined,
      entityUrl: row.wikidata_url ?? `https://www.wikidata.org/wiki/${row.wikidata_id}`,
    } : undefined,
  };
}

export async function loadRecommendations(library: Book[], limit = 8, excludeIds: string[] = []): Promise<BookRecommendation[]> {
  const client = requireSupabase();
  const liked = library.filter((book) => (book.rating ?? 0) >= 4);
  if (!liked.length) return [];

  const userBookIds = new Set(library.map((book) => book.id));
  const interestWeights = new Map<string, number>();
  const subjectPreferences = new Map<string, { label: string; weight: number }>();
  const authorPreferences = new Map<string, { label: string; weight: number }>();
  const likedThemes = new Map<string, number>();
  const dislikedThemes = new Map<string, number>();
  const likedAspects = new Map<string, number>();
  const dislikedAspects = new Map<string, number>();
  for (const seed of liked) {
    const ratingWeight = (seed.rating ?? 4) / 5;
    for (const category of seed.categories ?? []) {
      const clean = category.trim();
      if (!clean) continue;
      interestWeights.set(clean, (interestWeights.get(clean) ?? 0) + ratingWeight);
      for (const token of recommendationCategoryTokens([clean])) {
        const preference = subjectPreferences.get(token) ?? { label: token, weight: 0 };
        preference.weight += ratingWeight;
        subjectPreferences.set(token, preference);
      }
    }
    const authorWeight = seed.review?.authorPreference === 'no' ? -2.5
      : seed.review?.authorPreference === 'yes' ? 2.5
        : seed.review?.authorPreference === 'maybe' ? 0.5 : 0.75;
    for (const author of seed.authors) {
      const key = normalizedTag(author);
      const preference = authorPreferences.get(key) ?? { label: author.trim(), weight: 0 };
      preference.weight += ratingWeight * authorWeight;
      authorPreferences.set(key, preference);
    }
    for (const theme of seed.review?.likedThemes ?? []) likedThemes.set(normalizedTag(theme), (likedThemes.get(normalizedTag(theme)) ?? 0) + ratingWeight);
    for (const theme of seed.review?.dislikedThemes ?? []) dislikedThemes.set(normalizedTag(theme), (dislikedThemes.get(normalizedTag(theme)) ?? 0) + ratingWeight);
    for (const aspect of seed.review?.likedAspects ?? []) likedAspects.set(normalizedTag(aspect), (likedAspects.get(normalizedTag(aspect)) ?? 0) + ratingWeight);
    for (const aspect of seed.review?.dislikedAspects ?? []) dislikedAspects.set(normalizedTag(aspect), (dislikedAspects.get(normalizedTag(aspect)) ?? 0) + ratingWeight);
  }
  const selectedCategories = [...interestWeights.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([category]) => category);
  const authorsToQuery = [...new Set(liked.flatMap((book) => book.authors))].slice(0, 8);
  const columns = catalogBookColumns;
  let records: CatalogRecommendationRecord[] = [];
  type PlotMatch = { google_books_id: string; seed_id: string; similarity: number };
  const vectorResult = await client.rpc('match_my_rated_books', { p_exclude_book_ids: excludeIds });
  if (vectorResult.error) console.warn('Vector search unavailable; using catalog matches.', vectorResult.error.message);
  const plotMatches = new Map(((vectorResult.data ?? []) as PlotMatch[]).map(row => [row.google_books_id, row]));
  if (plotMatches.size) {
    const hits = await client.from('books').select(columns).in('google_books_id', [...plotMatches.keys()]);
    if (hits.error) throw hits.error;
    records.push(...((hits.data ?? []) as unknown as CatalogRecommendationRecord[]));
  }
  const likedTitles = new Map(liked.map(book => [book.id, book.title]));

  const authorQueries = authorsToQuery.map((author) => client.from('books')
    .select(columns)
    .contains('authors', [author])
    .limit(100));
  const categoryQueries = selectedCategories.map((category) => client.from('books')
      .select(columns)
      .contains('categories', [category])
      .limit(100));
  if (categoryQueries.length || authorQueries.length) {
    const targetedResults = await Promise.all([...categoryQueries, ...authorQueries]);
    for (const result of targetedResults) {
      if (result.error) throw result.error;
      records.push(...((result.data ?? []) as unknown as CatalogRecommendationRecord[]));
    }
  }

  const { data: popularBooks, error: popularBooksError } = await client.from('books').select(columns)
    .order('google_ratings_count', { ascending: false, nullsFirst: false })
    .limit(300);
  if (popularBooksError) throw popularBooksError;
  records.push(...((popularBooks ?? []) as unknown as CatalogRecommendationRecord[]));

  const excludedIds = new Set(excludeIds);
  const unique = new Map(records
    .filter((row) => !userBookIds.has(row.google_books_id) && !excludedIds.has(row.google_books_id))
    .map((row) => [row.google_books_id, row]));
  const candidates = [...unique.values()].map(mapCatalogRecommendation);
  const seeds = liked.map((book) => ({
    book,
    categories: recommendationCategoryTokens([...(book.categories ?? []), ...(book.wikidata?.genres ?? [])]),
    terms: recommendationDescriptionTerms(book.synopsisSource ? book.description : undefined),
  }));

  const rankedRecommendations = candidates.map((candidate) => {
    const categories = recommendationCategoryTokens(candidate.categories ?? []);
    const descriptionText = candidate.description ?? '';
    const terms = recommendationDescriptionTerms(descriptionText);
    const searchableText = `${candidate.title} ${descriptionText} ${(candidate.categories ?? []).join(' ')}`.toLocaleLowerCase();
    let score = 0;
    const matches: string[] = [];
    const candidateAuthors = new Set(candidate.authors.map(normalizedTag));
    for (const [author, preference] of authorPreferences) {
      if (!candidateAuthors.has(author) || Math.abs(preference.weight) < 0.1) continue;
      score += Math.sign(preference.weight) * Math.min(Math.abs(preference.weight), 3) * 3;
      if (preference.weight > 0) matches.push(`Author: ${preference.label}`);
    }
    for (const [theme, weight] of likedThemes) {
      if (searchableText.includes(theme)) {
        score += Math.min(weight, 4) * 2.5;
        matches.push(`Theme: ${theme}`);
      }
    }
    for (const [theme, weight] of dislikedThemes) {
      if (searchableText.includes(theme)) score -= Math.min(weight, 4) * 3;
    }
    for (const [aspect, weight] of likedAspects) {
      const aspectTerms = recommendationDescriptionTerms(aspect);
      const overlap = [...aspectTerms].filter((term) => terms.has(term)).length;
      const coverage = aspectTerms.size ? overlap / aspectTerms.size : 0;
      if (coverage >= 0.3) {
        score += Math.min(weight, 4) * 1.8 * coverage;
        matches.push(`Story: ${aspect}`);
      }
    }
    for (const [aspect, weight] of dislikedAspects) {
      const aspectTerms = recommendationDescriptionTerms(aspect);
      const overlap = [...aspectTerms].filter((term) => terms.has(term)).length;
      const coverage = aspectTerms.size ? overlap / aspectTerms.size : 0;
      if (coverage >= 0.3) score -= Math.min(weight, 4) * 2.2 * coverage;
    }
    for (const [subject, preference] of subjectPreferences) {
      if (!categories.has(subject)) continue;
      score += Math.min(preference.weight, 4) * 1.2;
      matches.push(`Subject: ${subject}`);
    }

    const descriptionMatches = seeds.map((seed) => {
      const overlap = [...seed.terms].filter((term) => terms.has(term)).length;
      const similarity = overlap / Math.sqrt(Math.max(1, seed.terms.size * terms.size));
      return { book: seed.book, similarity: similarity * ((seed.book.rating ?? 4) / 5) };
    }).sort((a, b) => b.similarity - a.similarity);
    const descriptionScore = descriptionMatches.slice(0, 3).reduce(
      (total, match, index) => total + match.similarity * (1 / (index + 1)),
      0,
    ) / 1.8333333333333333;
    const vectorHit = plotMatches.get(candidate.id);
    if (vectorHit) {
      const title = likedTitles.get(vectorHit.seed_id);
      matches.unshift(title ? `Similar description to “${title}”` : 'Similar description to a book you rated highly');
    } else if (descriptionScore >= 0.05 && descriptionMatches[0]) {
      matches.unshift(`Similar plot to “${descriptionMatches[0].book.title}”`);
    }

    for (const seed of seeds) {
      const categoryOverlap = [...seed.categories].filter((term) => categories.has(term)).length;
      const categoryScore = categoryOverlap / Math.sqrt(Math.max(1, seed.categories.size * categories.size));
      if (categoryScore > 0.15) score += categoryScore * ((seed.book.rating ?? 4) / 5) * 1.5;
    }
    return {
      book: candidate,
      score,
      descriptionScore: vectorHit?.similarity ?? descriptionScore,
      // Keep reader preferences bounded so plot similarity carries most of the weight.
      rankingScore: 0.90 * (vectorHit?.similarity ?? descriptionScore) + 0.10 * Math.tanh(score / 8),
      vectorMatch: Boolean(vectorHit),
      matchCount: matches.length,
      matches,
    };
  }).filter((recommendation) => recommendation.score > 0 || recommendation.descriptionScore > 0)
    .sort((a, b) => Number(b.vectorMatch) - Number(a.vectorMatch) || b.rankingScore - a.rankingScore || b.score - a.score || b.matchCount - a.matchCount);
  if (!rankedRecommendations.length) return [];

  return rankedRecommendations.slice(0, limit);
}

export async function loadUserLibrary(userId: string): Promise<Book[]> {
  const client = requireSupabase();
  const legacyBooks = loadLegacyLibrary();

  // Bring books saved by the previous browser-only version into the signed-in user's account.
  if (legacyBooks.length) {
    await Promise.all(legacyBooks.map((book) => addBookToLibrary(userId, book)));
    clearLegacyLibrary();
  }

  const { data, error } = await client
    .from('user_books')
    .select('google_books_id, status, rating, liked_themes, disliked_themes, liked_aspects, disliked_aspects, author_preference, review_text, books!inner(google_books_id, title, authors, synopsis, synopsis_source, cover_url, categories, wikidata_id, wikidata_description, wikidata_authors, wikidata_genres, publication_date, wikidata_url, subtitle, publisher, published_date_text, published_year, page_count, language_code, print_type, google_average_rating, google_ratings_count, isbn_10, isbn_13, preview_url, info_url, canonical_url, openlibrary_subjects, metadata_updated_at)')
    .eq('user_id', userId)
    .order('added_at', { ascending: false });

  if (error) throw error;

  return ((data ?? []) as unknown as UserBookRecord[]).flatMap(({ books, status, rating, liked_themes, disliked_themes, liked_aspects, disliked_aspects, author_preference, review_text }) => {
    if (!books) return [];
    return [{
      id: books.google_books_id,
      title: books.title,
      authors: books.authors ?? [],
      status,
      rating: rating ?? undefined,
      review: (liked_themes?.length || disliked_themes?.length || liked_aspects?.length || disliked_aspects?.length || author_preference || review_text) ? {
        likedThemes: liked_themes ?? [],
        dislikedThemes: disliked_themes ?? [],
        likedAspects: liked_aspects ?? [],
        dislikedAspects: disliked_aspects ?? [],
        authorPreference: author_preference ?? null,
        note: review_text ?? undefined,
      } : undefined,
      description: books.synopsis ?? undefined,
      synopsisSource: books.synopsis_source ?? undefined,
      thumbnail: books.cover_url ?? undefined,
      categories: books.categories ?? [],
      metadataUpdatedAt: books.metadata_updated_at ?? undefined,
      googleBooks: {
        subtitle: books.subtitle ?? undefined,
        publisher: books.publisher ?? undefined,
        publishedDate: books.published_date_text ?? undefined,
        pageCount: books.page_count ?? undefined,
        categories: books.categories ?? [],
        language: books.language_code ?? undefined,
        printType: books.print_type ?? undefined,
        averageRating: books.google_average_rating ?? undefined,
        ratingsCount: books.google_ratings_count ?? undefined,
        industryIdentifiers: [
          ...(books.isbn_10 ? [{ type: 'ISBN_10', identifier: books.isbn_10 }] : []),
          ...(books.isbn_13 ? [{ type: 'ISBN_13', identifier: books.isbn_13 }] : []),
        ],
        previewLink: books.preview_url ?? undefined,
        infoLink: books.info_url ?? undefined,
        canonicalVolumeLink: books.canonical_url ?? undefined,
      },
      wikidata: books.wikidata_id ? {
        id: books.wikidata_id,
        title: books.title,
        description: books.wikidata_description ?? undefined,
        authors: books.wikidata_authors ?? [],
        genres: books.wikidata_genres ?? [],
        publicationDate: books.publication_date ?? undefined,
        entityUrl: books.wikidata_url ?? `https://www.wikidata.org/wiki/${books.wikidata_id}`,
      } : undefined,
    }];
  });
}
