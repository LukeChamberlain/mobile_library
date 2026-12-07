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
