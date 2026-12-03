import type { Book } from '../types/book';

export type OpenLibraryMatch = {
  key?: string;
  title?: string;
  author_name?: string[];
  subject?: string[];
  number_of_pages_median?: number;
  first_publish_year?: number;
  publisher?: string[];
  language?: string[];
  isbn?: string[];
};

type OpenLibrarySearchResponse = { docs?: OpenLibraryMatch[] };

function normalizedTitle(value: string): string {
  return value.toLocaleLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export async function findOpenLibraryMatch(book: Book): Promise<OpenLibraryMatch | null> {
  const metadata = book.googleBooks;
  const isbn = metadata?.industryIdentifiers.find((item) => item.type === 'ISBN_13')?.identifier
    ?? metadata?.industryIdentifiers.find((item) => item.type === 'ISBN_10')?.identifier;
  const params = new URLSearchParams({
    fields: 'key,title,author_name,subject,number_of_pages_median,first_publish_year,publisher,language,isbn',
    limit: isbn ? '1' : '5',
  });

  if (isbn) {
    params.set('isbn', isbn);
  } else {
    params.set('title', book.title);
    if (book.authors[0]) params.set('author', book.authors[0]);
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch(`https://openlibrary.org/search.json?${params}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return null;
    const data = await response.json() as OpenLibrarySearchResponse;
    const docs = data.docs ?? [];
    if (!docs.length) return null;
    if (isbn) return docs[0];
    const target = normalizedTitle(book.title);
    return docs.find((doc) => doc.title && normalizedTitle(doc.title) === target) ?? null;
  } catch {
    // Catalog enrichment must not prevent a reader from saving a book.
    return null;
  } finally {
    window.clearTimeout(timeout);
  }
}
