import type { Book } from '../types/book';

export type WikipediaSummary = {
  title: string;
  extract: string;
  url: string;
};

type WikipediaResponse = {
  query?: {
    pages?: Record<string, {
      title?: string;
      extract?: string;
      missing?: string;
    }>;
  };
};

type WikipediaSearchResponse = {
  query?: {
    search?: Array<{ title: string }>;
  };
};

function normalizeTitle(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export async function findWikipediaArticleTitle(book: Book): Promise<string | null> {
  const author = book.authors[0];
  const searchText = `intitle:"${book.title}"${author ? ` "${author}"` : ''}`;
  const params = new URLSearchParams({
    action: 'query',
    list: 'search',
    srsearch: searchText,
    srnamespace: '0',
    srlimit: '8',
    format: 'json',
    origin: '*',
  });
  const response = await fetch(`https://en.wikipedia.org/w/api.php?${params.toString()}`);
  if (!response.ok) throw new Error('Wikipedia could not be reached. Try again in a moment.');

  const data = (await response.json()) as WikipediaSearchResponse;
  const normalizedBookTitle = normalizeTitle(book.title);
  const exactPage = (data.query?.search ?? []).find(({ title }) => {
    const mainTitle = title.replace(/\s+\([^)]*\)$/, '');
    return normalizeTitle(mainTitle) === normalizedBookTitle;
  });
  return exactPage?.title ?? null;
}

export async function getWikipediaSummary(title: string): Promise<WikipediaSummary | null> {
  const params = new URLSearchParams({
    action: 'query',
    prop: 'extracts',
    exintro: '1',
    explaintext: '1',
    redirects: '1',
    titles: title,
    format: 'json',
    origin: '*',
  });
  const response = await fetch(`https://en.wikipedia.org/w/api.php?${params.toString()}`);
  if (!response.ok) throw new Error('Wikipedia could not be reached. Try again in a moment.');

  const data = (await response.json()) as WikipediaResponse;
  const page = Object.values(data.query?.pages ?? {})[0];
  const articleTitle = page?.title;
  const extract = page?.extract?.trim();
  if (!articleTitle || !extract || page?.missing !== undefined) return null;

  const articlePath = articleTitle.replace(/ /g, '_');
  return {
    title: articleTitle,
    extract,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(articlePath)}`,
  };
}
