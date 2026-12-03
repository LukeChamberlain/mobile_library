import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { withSupabase } from 'npm:@supabase/server@^1';

const model = new Supabase.ai.Session('gte-small');
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

const handleRequest = withSupabase({ auth: 'user' }, async (request, { supabaseAdmin }) => {
  try {
    const body = await request.json() as { book_ids?: unknown };
    const bookIds = Array.isArray(body.book_ids)
      ? [...new Set(body.book_ids.filter((id): id is string => typeof id === 'string').map((id) => id.trim()).filter(Boolean))]
      : [];

    if (!bookIds.length || bookIds.length > 8) {
      return jsonResponse({ error: 'Send between 1 and 8 catalog book IDs per request.' }, 400);
    }

    const { data: books, error: booksError } = await supabaseAdmin
      .from('books')
      .select('google_books_id, title, authors, description, wikidata_description')
      .in('google_books_id', bookIds);
    if (booksError) throw booksError;

    const { data: existing, error: existingError } = await supabaseAdmin
      .from('book_description_embeddings')
      .select('google_books_id, model_name, description_hash')
      .in('google_books_id', bookIds);
    if (existingError) throw existingError;

    const existingById = new Map((existing ?? []).map((row) => [row.google_books_id, row]));
    const rows: Array<{
      google_books_id: string;
      model_name: string;
      description_hash: string;
      embedding: number[];
      updated_at: string;
    }> = [];
    let skippedNoDescription = 0;
    let unchanged = 0;

    for (const book of books ?? []) {
      const plotDescription = [book.description, book.wikidata_description]
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value))
        .filter((value, index, values) => values.indexOf(value) === index)
        .join('\n\n');

      if (!plotDescription) {
        skippedNoDescription += 1;
        continue;
      }

      const descriptionText = `${plotDescription.slice(0, 2600)}\n\nTitle: ${book.title}\nAuthors: ${(book.authors ?? []).join(', ')}`;
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(descriptionText));
      const descriptionHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      const saved = existingById.get(book.google_books_id);
      if (saved?.model_name === 'Supabase/gte-small' && saved.description_hash === descriptionHash) {
        unchanged += 1;
        continue;
      }

      const modelOutput = await model.run(descriptionText, { mean_pool: true, normalize: true });
      const embedding = Array.from(modelOutput as ArrayLike<number>);
      if (embedding.length !== 384) throw new Error(`Expected a 384-value embedding, received ${embedding.length}.`);

      rows.push({
        google_books_id: book.google_books_id,
        model_name: 'Supabase/gte-small',
        description_hash: descriptionHash,
        embedding,
        updated_at: new Date().toISOString(),
      });
    }

    if (rows.length) {
      const { error: saveError } = await supabaseAdmin
        .from('book_description_embeddings')
        .upsert(rows, { onConflict: 'google_books_id' });
      if (saveError) throw saveError;
    }

    return jsonResponse({
      requested: bookIds.length,
      embedded: rows.length,
      unchanged,
      skippedNoDescription,
      notFound: bookIds.length - (books?.length ?? 0),
    });
  } catch (error) {
    console.error('Book embedding failed:', error);
    return jsonResponse({ error: error instanceof Error ? error.message : 'Could not generate book embeddings.' }, 500);
  }
});

Deno.serve((request) => request.method === 'OPTIONS'
  ? new Response('ok', { headers: corsHeaders })
  : handleRequest(request));
