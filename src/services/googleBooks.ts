import { canonicalIsbn } from './isbn';
import type { Book, GoogleBooksResponse } from '../types/book';

const GOOGLE_BOOKS_API_KEY = import.meta.env.VITE_GOOGLE_BOOKS_API_KEY;

// Keep brief catalog labels out of plot search. The database uses the same rule.
function volumeSynopsis(id: string, text?: string): Pick<Book, 'description' | 'synopsisSource'> {
  const description = text?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!description || description.split(' ').length < 12) return {};
  return { description, synopsisSource: `google_books:${id}` };
}

type SearchCandidate = {
  book: Book;
  seriesId?: string;
  orderNumber?: number;
  originalIndex: number;
};

const COLLECTION_PATTERN = /\b(?:trilog(?:y|ies)|box(?:ed)?\s*set|boxset|omnibus|collection\s+edition|collection\s+(?:set|bundle)|(?:complete|entire|full)\s+(?:(?:book\s+)?series|collection)|\d+\s*[- ]\s*books?\s+(?:bundle|collection|set)|\d+\s+books?\s+(?:(?:collection|box)\s+)?set|collection\s+\d+\s+books?\s+(?:set|bundle)|series\s+\d+\s+books?\s+(?:collection\s+)?set|collection\s+of\s+(?:\d+\s+)?books?|multi[- ]volume\s+set|books?\s+\d+\s*[-–&]\s*\d+)\b/i;
const SPECIAL_EDITION_PATTERN = /\b(?:special|collector'?s?|deluxe|anniversary|limited|illustrated|annotated|gift|signed|revised|expanded|definitive|enhanced|autographed)\s+(?:collector'?s?\s+)?edition\b|\b(?:signed|autographed)(?:\s+(?:copy|volume|edition))?\s*$/i;

export function isCollectionOrSpecialEdition(title: string, subtitle: string | undefined, seriesTypes: string[] = []): boolean {
  const text = `${title} ${subtitle ?? ''}`;
  const normalizedSeriesTypes = seriesTypes.map((type) => type.toLowerCase().replace(/[_-]+/g, ' '));
  return COLLECTION_PATTERN.test(text)
    || SPECIAL_EDITION_PATTERN.test(text)
    || normalizedSeriesTypes.some((type) => /collection|omnibus|box\s*set|bundle/.test(type));
}

export function deduplicateBooks(books: Book[]): Book[] {
  const seen = new Set<string>();
  return books.filter((book) => {
    const normalizedTitle = book.title.toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const normalizedAuthors = book.authors
      .map((author) => author.toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim())
      .sort()
      .join('|');
    const key = `${normalizedTitle}::${normalizedAuthors}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function orderSeriesResults(candidates: SearchCandidate[]): Book[] {
  const groups = new Map<string, SearchCandidate[]>();
  for (const candidate of candidates) {
    if (!candidate.seriesId) continue;
    const group = groups.get(candidate.seriesId) ?? [];
    group.push(candidate);
    groups.set(candidate.seriesId, group);
  }

  const emitted = new Set<string>();
  return candidates.flatMap((candidate) => {
    if (!candidate.seriesId) return [candidate.book];
    const group = groups.get(candidate.seriesId) ?? [];
    if (group.length < 2) return [candidate.book];
    if (emitted.has(candidate.seriesId)) return [];

    emitted.add(candidate.seriesId);
    return [...group]
      .sort((a, b) => {
        // Google Books can use 0 for a prequel; place numbered main-series books first.
        const aIsNumbered = a.orderNumber !== undefined && a.orderNumber > 0;
        const bIsNumbered = b.orderNumber !== undefined && b.orderNumber > 0;
        if (aIsNumbered && bIsNumbered) return a.orderNumber! - b.orderNumber!;
        if (a.orderNumber === 0 && bIsNumbered) return 1;
        if (b.orderNumber === 0 && aIsNumbered) return -1;
        return a.originalIndex - b.originalIndex;
      })
      .map(({ book }) => book);
  });
}

export async function searchGoogleBooks(query: string, options?: { exactIsbn?: boolean }): Promise<{ books: Book[]; resultCount: number }> {
  return searchGoogleBooksPage(query, 0, options);
}

export async function searchGoogleBooksPage(query: string, startIndex: number, options?: { exactIsbn?: boolean }): Promise<{ books: Book[]; resultCount: number }> {
  if (!GOOGLE_BOOKS_API_KEY) {
    throw new Error('Add your Google Books API key to .env.local to enable search.');
  }

  // Google Books allows up to 40 results; fetch more so filtering doesn't hide series volumes.
  const params = new URLSearchParams({ q: query, maxResults: '40', startIndex: String(startIndex), printType: 'books', key: GOOGLE_BOOKS_API_KEY });
  const response = await fetch(`https://www.googleapis.com/books/v1/volumes?${params}`);
  if (!response.ok) {
    if (response.status === 429) throw new Error('Google Books is rate-limiting requests. Your ISBN progress is saved; wait a bit, then resume.');
    if (response.status === 403) throw new Error('Google Books rejected the request. Check the API key and its quota in Google Cloud, then resume.');
    throw new Error(`Google Books search failed (${response.status}). Your ISBN progress is saved; try again later.`);
  }

  const data = (await response.json()) as GoogleBooksResponse;
  const items = data.items ?? [];
  const isbnQuery = /^isbn:(.*)$/i.exec(query.trim());
  const expectedIsbn = canonicalIsbn(isbnQuery?.[1]);
  const exactIsbnImport = Boolean(isbnQuery && options?.exactIsbn);
  const candidates = items.flatMap(({ id, volumeInfo }, originalIndex): SearchCandidate[] => {
    const hasMatchingIsbn = Boolean(volumeInfo?.industryIdentifiers?.some(
      entry => (entry.type === 'ISBN_10' || entry.type === 'ISBN_13') && canonicalIsbn(entry.identifier) === expectedIsbn,
    ));
    // Normal search requires an identifier match. Google occasionally omits
    // identifiers from an otherwise valid ISBN lookup, so an exact import can
    // trust the first result returned for the ISBN query.
    if (isbnQuery && (!expectedIsbn || (!hasMatchingIsbn && (!exactIsbnImport || originalIndex !== 0)))) return [];
    const title = volumeInfo?.title?.trim();
    const authors = volumeInfo?.authors?.filter((author) => author.trim());
    const cover = volumeInfo?.imageLinks?.thumbnail ?? volumeInfo?.imageLinks?.smallThumbnail;
    const seriesEntries = volumeInfo?.seriesInfo?.volumeSeries ?? [];
    const bookTypes = seriesEntries.map((series) => series.seriesBookType ?? '');

    if (!title || (!exactIsbnImport && !authors?.length) || (!exactIsbnImport && !cover)
      || isCollectionOrSpecialEdition(title, volumeInfo?.subtitle, bookTypes)) return [];

    return [{
      book: {
        id,
        title,
        authors: authors ?? [],
        ...volumeSynopsis(id, volumeInfo?.description),
        thumbnail: cover?.replace('http://', 'https://'),
        categories: volumeInfo?.categories ?? [],
        googleBooks: {
          subtitle: volumeInfo?.subtitle,
          publisher: volumeInfo?.publisher,
          publishedDate: volumeInfo?.publishedDate,
          pageCount: volumeInfo?.pageCount,
          categories: volumeInfo?.categories ?? [],
          language: volumeInfo?.language,
          printType: volumeInfo?.printType,
          averageRating: volumeInfo?.averageRating,
          ratingsCount: volumeInfo?.ratingsCount,
          industryIdentifiers: (volumeInfo?.industryIdentifiers ?? []).flatMap(({ type, identifier }) =>
            type && identifier ? [{ type, identifier }] : []),
          previewLink: volumeInfo?.previewLink,
          infoLink: volumeInfo?.infoLink,
          canonicalVolumeLink: volumeInfo?.canonicalVolumeLink,
          rawVolumeInfo: volumeInfo ? { ...volumeInfo } : undefined,
        },
      },
      seriesId: seriesEntries.find((series) => series.seriesId)?.seriesId,
      orderNumber: seriesEntries.find((series) => series.seriesId)?.orderNumber,
      originalIndex,
    }];
  });

  return { books: deduplicateBooks(orderSeriesResults(candidates)), resultCount: data.totalItems ?? items.length };
}

export async function getGoogleBookById(id: string): Promise<Book | null> {
  if (!GOOGLE_BOOKS_API_KEY) {
    throw new Error('Add your Google Books API key to .env.local to enrich saved books.');
  }
  const response = await fetch(`https://www.googleapis.com/books/v1/volumes/${encodeURIComponent(id)}?key=${GOOGLE_BOOKS_API_KEY}`);
  if (!response.ok) throw new Error(`Google Books could not load volume ${id} (${response.status}).`);
  type VolumeInfo = NonNullable<GoogleBooksResponse['items']>[number]['volumeInfo'];
  const volume = await response.json() as {
    id?: string;
    volumeInfo?: VolumeInfo;
  };
  const info = volume.volumeInfo;
  const title = info?.title?.trim();
  if (!title || volume.id !== id) return null;
  if (!info) return null;
  const authors = (info.authors ?? []).filter((author) => author.trim());
  const identifiers = (info.industryIdentifiers ?? []).flatMap(({ type, identifier }) =>
    type && identifier ? [{ type, identifier }] : []);
  const cover = info.imageLinks?.thumbnail ?? info.imageLinks?.smallThumbnail;

  return {
    id,
    title,
    authors,
    ...volumeSynopsis(id, info.description),
    thumbnail: cover?.replace('http://', 'https://'),
    categories: info.categories ?? [],
    googleBooks: {
      subtitle: info.subtitle,
      publisher: info.publisher,
      publishedDate: info.publishedDate,
      pageCount: info.pageCount,
      categories: info.categories ?? [],
      language: info.language,
      printType: info.printType,
      averageRating: info.averageRating,
      ratingsCount: info.ratingsCount,
      industryIdentifiers: identifiers,
      previewLink: info.previewLink,
      infoLink: info.infoLink,
      canonicalVolumeLink: info.canonicalVolumeLink,
      rawVolumeInfo: info ? { ...info } : undefined,
    },
  };
}
