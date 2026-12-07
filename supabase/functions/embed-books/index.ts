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

const handleRequest = withSupabase({ auth: ['user', 'none'] }, async (request, { supabase, supabaseAdmin, authMode }) => {
  try {
    const workerKey = Deno.env.get('SYNOPSIS_WORKER_KEY');
    const workerAuthorized = authMode === 'none'
      && Boolean(workerKey)
      && request.headers.get('apikey') === workerKey;
    if (authMode !== 'user' && !workerAuthorized) {
      return jsonResponse({ error: 'Authentication required.' }, 401);
    }
    const body = await request.json() as {
      action?: unknown;
      book_id?: unknown;
      description?: unknown;
      book_ids?: unknown;
      query?: unknown;
      match_count?: unknown;
      exclude_book_ids?: unknown;
    };
    if (body?.action === 'similar_books') {
      const id = body.book_id;
      if (typeof id !== 'string' || !id || id.length > 256) return jsonResponse({ error: 'Invalid book ID.' }, 400);
      if (authMode !== 'user') return jsonResponse({ error: 'Sign in to search.' }, 403);
      const catalog = await supabaseAdmin.from('books').select('synopsis,synopsis_hash')
        .eq('google_books_id', id).maybeSingle();
      if (catalog.error) throw catalog.error;
      let vector;
      if (catalog.data?.synopsis_hash) {
        const saved = await supabaseAdmin.from('book_description_embeddings').select('embedding')
          .eq('google_books_id', id).eq('model_name', 'Supabase/gte-small')
          .eq('description_hash', catalog.data.synopsis_hash).maybeSingle();
        if (saved.error) throw saved.error;
        vector = saved.data?.embedding;
      }
      if (!vector) {
        const input = catalog.data?.synopsis ?? (typeof body.description === 'string' ? body.description.trim() : '');
        if (!input) return jsonResponse({ hits: [] });
        vector = Array.from(await model.run(input.slice(0, 3200), { mean_pool: true, normalize: true }) as ArrayLike<number>);
      }
      const { data, error } = await supabase.rpc('match_books_by_description', {
        p_query_embedding: vector, p_exclude_book_ids: [id], p_match_count: 40,
      });
      if (error) throw error;
      return jsonResponse({ hits: data });
    }
    if (body?.action === 'semantic_search') {
      if (authMode !== 'user') return jsonResponse({ error: 'Sign in to search.' }, 403);
      const query = typeof body.query === 'string' ? body.query.trim() : '';
      if (!query || query.length > 3200) return jsonResponse({ error: 'Enter a search description under 3,200 characters.' }, 400);
      const requestedCount = typeof body.match_count === 'number' && Number.isFinite(body.match_count)
        ? Math.floor(body.match_count)
        : 24;
      const excludeBookIds = Array.isArray(body.exclude_book_ids)
        ? [...new Set(body.exclude_book_ids.filter((id): id is string => typeof id === 'string').map((id) => id.trim()).filter(Boolean))]
        : [];
      const modelOutput = await model.run(`Find books matching this reader request: ${query}`, { mean_pool: true, normalize: true });
      const vector = Array.from(modelOutput as ArrayLike<number>);
      const { data, error } = await supabase.rpc('match_books_by_description', {
        p_query_embedding: vector,
        p_exclude_book_ids: excludeBookIds,
        p_match_count: Math.min(Math.max(requestedCount, 1), 50),
      });
      if (error) throw error;
      return jsonResponse({ hits: data });
    }
    const bookIds = Array.isArray(body.book_ids)
      ? [...new Set(body.book_ids.filter((id): id is string => typeof id === 'string').map((id) => id.trim()).filter(Boolean))]
      : [];

    if (!bookIds.length || bookIds.length > 8) {
      return jsonResponse({ error: 'Send between 1 and 8 catalog book IDs per request.' }, 400);
    }

    const { data: books, error: booksError } = await supabaseAdmin
      .from('books')
      .select('google_books_id, synopsis, synopsis_hash')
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
      const descriptionHash = book.synopsis_hash;
      if (!book.synopsis || !descriptionHash) {
        skippedNoDescription += 1;
        continue;
      }
      const descriptionText = book.synopsis.slice(0, 3200);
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
