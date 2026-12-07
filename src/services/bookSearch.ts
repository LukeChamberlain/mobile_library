import { supabase } from '../lib/supabase';
import type { Book } from '../types/book';
import { deduplicateBooks, isCollectionOrSpecialEdition, searchGoogleBooks } from './googleBooks';
import { catalogBookColumns, mapCatalogRecommendation } from './library';

export type SearchGroup = { title: string; books: Book[] };

type SearchResponse = { groups: SearchGroup[]; notice: string };
type CachedSearchResponse = SearchResponse & { cachedAt: number };
const SEARCH_CACHE_PREFIX = 'blue-ribbon-search:v1:';
const SEARCH_CACHE_TTL = 15 * 60 * 1000;

function searchCacheKey(query: string): string {
  return `${SEARCH_CACHE_PREFIX}${query.trim().toLocaleLowerCase().replace(/\s+/g, ' ')}`;
}

function readSearchCache(query: string): SearchResponse | null {
  try {
    const raw = sessionStorage.getItem(searchCacheKey(query));
    if (!raw) return null;
    const cached = JSON.parse(raw) as CachedSearchResponse;
    if (!cached.cachedAt || Date.now() - cached.cachedAt > SEARCH_CACHE_TTL || !Array.isArray(cached.groups)) {
      sessionStorage.removeItem(searchCacheKey(query));
      return null;
    }
    return { groups: cached.groups, notice: cached.notice ?? '' };
  } catch {
    return null;
  }
}

function writeSearchCache(query: string, response: SearchResponse): void {
  if (response.notice) return;
  try {
    sessionStorage.setItem(searchCacheKey(query), JSON.stringify({ ...response, cachedAt: Date.now() } satisfies CachedSearchResponse));
  } catch {
    // Caching is optional; private browsing and full storage should not break search.
  }
}

function titleKey(title: string) {
  return title.toLowerCase().replace(/\s*[(\[][^)\]]*(?:#\s*\d+|book\s+(?:\d+|one|two|three|four|five)\b)[^)\]]*[)\]]\s*$/i, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^(the|a|an)\s+/, '');
}

function eligible(book: Book) {
  return book.title.trim() && book.thumbnail && book.authors.some(author => author.trim())
    && !isCollectionOrSpecialEdition(book.title, book.googleBooks?.subtitle);
}

async function catalogTitles(query: string) {
  if (!supabase) return [];
  const escaped = query.replace(/[\\%_]/g, '\\$&');
  const { data, error } = await supabase.from('books').select(catalogBookColumns)
    .ilike('title', '%' + escaped + '%').order('google_ratings_count', { ascending: false, nullsFirst: false }).limit(60);
  if (error) throw error;
  return (data ?? []).map(mapCatalogRecommendation).filter(eligible);
}

async function similarBooks(seed: Book): Promise<Book[]> {
  if (!supabase) throw new Error('Catalog unavailable');
  const description = seed.synopsisSource === `google_books:${seed.id}` ? seed.description : undefined;
  const result = await supabase.functions.invoke<{ hits: { google_books_id: string; similarity: number }[] }>('embed-books', {
    body: { action: 'similar_books', book_id: seed.id, description },
  });
  if (result.error || !Array.isArray(result.data?.hits)) throw new Error('Vector search unavailable');
  const ids = result.data.hits.filter(hit => hit.similarity > 0).map(hit => hit.google_books_id);
  if (!ids.length) return [];
  const { data, error } = await supabase.from('books').select(catalogBookColumns).in('google_books_id', ids);
  if (error) throw error;
  const byId = new Map((data ?? []).map(row => [row.google_books_id, mapCatalogRecommendation(row)]));
  return ids.flatMap(id => {
    const book = byId.get(id);
    return book && eligible(book) ? [book] : [];
  });
}

async function semanticBooks(query: string): Promise<Book[]> {
  if (!supabase) throw new Error('Catalog unavailable');
  const result = await supabase.functions.invoke<{ hits: { google_books_id: string; similarity: number }[] }>('embed-books', {
    body: { action: 'semantic_search', query, match_count: 30 },
  });
  if (result.error || !Array.isArray(result.data?.hits)) throw new Error('Semantic search unavailable');
  const ids = result.data.hits.filter((hit) => hit.similarity > 0).map((hit) => hit.google_books_id);
  if (!ids.length) return [];
  const { data, error } = await supabase.from('books').select(catalogBookColumns).in('google_books_id', ids);
  if (error) throw error;
  const byId = new Map((data ?? []).map((row) => [row.google_books_id, mapCatalogRecommendation(row)]));
  return ids.flatMap((id) => {
    const book = byId.get(id);
    return book && eligible(book) ? [book] : [];
  });
}

export async function searchBooks(query: string): Promise<SearchResponse> {
  const cached = readSearchCache(query);
  if (cached) return cached;

  const [local, google] = await Promise.allSettled([catalogTitles(query), searchGoogleBooks(query)]);
  const catalog = local.status === 'fulfilled' ? local.value : [];
  const external = google.status === 'fulfilled' ? google.value.books : [];
  const all = deduplicateBooks([...catalog, ...external]);
  if (!all.length && google.status === 'rejected') throw google.reason;
  const key = titleKey(query);
  const seed = all.find(book => titleKey(book.title) === key);
  if (!seed) {
    let semantic: Book[] = [];
    let notice = '';
    try {
      semantic = await semanticBooks(query);
    } catch {
      notice = 'Semantic search is unavailable right now.';
    }
    const normalResults = deduplicateBooks([...external, ...catalog]);
    if (semantic.length) {
      const semanticIds = new Set(semantic.map((book) => book.id));
      const remaining = normalResults.filter((book) => !semanticIds.has(book.id));
      const response = {
        groups: [
          { title: 'Closest matches', books: deduplicateBooks(semantic).slice(0, 12) },
          ...(remaining.length ? [{ title: 'Other search results', books: remaining }] : []),
        ],
        notice,
      };
      writeSearchCache(query, response);
      return response;
    }
    const response = {
      groups: normalResults.length ? [{ title: 'Search results', books: normalResults }] : [],
      notice: normalResults.length ? notice : 'No individual books matched your search.',
    };
    writeSearchCache(query, response);
    return response;
  }

  let related: Book[] = [];
  let notice = '';
  try {
    related = await similarBooks(seed);
  } catch {
    notice = 'Similar books are unavailable right now.';
  }
  const seen = new Set<string>();
  function firstAppearance(book: Book) {
    const work = JSON.stringify([titleKey(book.title), book.authors.map(a => a.trim().toLowerCase()).sort()]);
    if (seen.has(work)) return false;
    seen.add(work);
    return true;
  }
  firstAppearance(seed);
  const groups = [{ title: 'Title match', books: [seed] }];
  const neighbors: Book[] = [];
  for (const book of related) {
    if (firstAppearance(book)) neighbors.push(book);
    if (neighbors.length === 12) break;
  }
  if (neighbors.length) groups.push({ title: 'Similar to “' + seed.title + '”', books: neighbors });
  const other = deduplicateBooks([...external, ...catalog]).filter(firstAppearance);
  if (other.length) groups.push({ title: 'Other search results', books: other });
  const response = { groups, notice };
  writeSearchCache(query, response);
  return response;
}
