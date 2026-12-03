import { supabase } from '../lib/supabase';

type EmbeddingCounts = {
  embedded: number;
  unchanged: number;
  skippedNoDescription: number;
  notFound: number;
};

async function readFailure(response: Response): Promise<string> {
  const body = await response.text().catch(() => '');
  let detail = body;
  try {
    const payload = JSON.parse(body);
    detail = [payload?.code, payload?.message, payload?.error]
      .filter((part) => typeof part === 'string').join(' · ');
  } catch { /* Some gateway responses are plain text. */ }
  if (detail.trimStart().startsWith('<')) detail = response.statusText;
  return [`HTTP ${response.status}`, detail.trim().slice(0, 350)].filter(Boolean).join(' — ');
}

export async function embedCatalogBook(id: string, shouldStop = () => false): Promise<EmbeddingCounts | null> {
  if (!supabase) throw new Error('Connect to Supabase to prepare descriptions.');
  for (let attempt = 0; ; attempt++) {
    if (shouldStop()) return null;
    const { data, error, response } = await supabase.functions.invoke<EmbeddingCounts>('embed-books', {
      body: { book_ids: [id] },
    });
    if (!error) {
      if (!data || [data.embedded, data.unchanged, data.notFound, data.skippedNoDescription]
        .some(count => !Number.isInteger(count) || count < 0)) {
        throw new Error(`Unexpected embedding result for book ${id}.`);
      }
      return data;
    }
    const http = response ?? (error.context instanceof Response ? error.context : undefined);
    const retryable = http ? [408, 429, 502, 503, 504, 546].includes(http.status) : error.name === 'FunctionsFetchError';
    const retryAfter = http?.headers.get('Retry-After');
    const seconds = retryAfter ? Number(retryAfter) : NaN;
    const delay = Number.isFinite(seconds) ? seconds * 1000 : retryAfter ? Date.parse(retryAfter) - Date.now() : 0;
    if (!retryable || attempt >= 2 || delay > 30000) {
      const reason = http ? await readFailure(http) : error.message;
      throw new Error(`Book ${id}: ${reason}${delay > 30000 ? ' Try again after ' + retryAfter + ' (Retry-After).' : ''}`);
    }
    await new Promise(resolve => setTimeout(resolve, Math.max(1500 * 2 ** attempt, delay || 0)));
  }
}
