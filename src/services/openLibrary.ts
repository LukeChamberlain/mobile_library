import type { Book } from '../types/book';
import { canonicalIsbn } from './isbn';

export type OpenLibraryMatch = {
  version: 2;
  key: string;
  subject?: string[];
  pages?: number;
  published?: string;
  publisher?: string[];
};

function normalize(value: string) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export async function findOpenLibraryMatch(book: Book): Promise<OpenLibraryMatch | null> {
  const isbn = book.googleBooks?.industryIdentifiers
    .filter(entry => entry.type === 'ISBN_13' || entry.type === 'ISBN_10')
    .map(entry => canonicalIsbn(entry.identifier)).find(Boolean);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 4500);
  async function read(path: string) {
    const response = await fetch('https://openlibrary.org' + path, { signal: controller.signal });
    if (!response.ok) return null;
    return response.json();
  }
  try {
    if (isbn) {
      const edition = await read('/isbn/' + isbn + '.json');
      if (!edition || !/^\/books\/OL\d+M$/.test(edition.key) ||
        ![...(edition.isbn_13 ?? []), ...(edition.isbn_10 ?? [])].some(id => canonicalIsbn(id) === isbn)) return null;
      const match: OpenLibraryMatch = { version: 2, key: edition.key, published: edition.publish_date,
        publisher: edition.publishers, pages: Number.isInteger(edition.number_of_pages) && edition.number_of_pages > 0
          ? edition.number_of_pages : undefined };
      const workKey = edition.works?.[0]?.key;
      if (/^\/works\/OL\d+W$/.test(workKey)) {
        const work = await read(workKey + '.json').catch(() => null);
        match.subject = work?.subjects;
      }
      return match;
    }
    const params = new URLSearchParams({ title: book.title, author: book.authors[0] ?? '',
      fields: 'key,title,author_name,subject', limit: '5' });
    const data = await read('/search.json?' + params);
    const matches = (data?.docs ?? []).filter((doc: { title: string; author_name?: string[] }) =>
      doc.title && normalize(doc.title) === normalize(book.title) &&
      doc.author_name?.some(name => book.authors.some(author => normalize(author) === normalize(name))));
    return matches.length === 1 ? { version: 2, key: matches[0].key, subject: matches[0].subject } : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
  }
}
