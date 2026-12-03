import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { embedCatalogBook } from '../../services/embeddings';

export function CatalogEmbeddings() {
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState('');
  const active = useRef(0);
  const stop = useRef(false);
  useEffect(() => () => { active.current++; }, []);

  async function prepare(all: boolean) {
    if (running || !supabase) return;
    const client = supabase;
    const run = ++active.current;
    stop.current = false;
    setRunning(true);
    setNotice('Looking for books with descriptions…');
    let prepared = 0;
    let skipped = 0;
    let cursor: string | null = null;
    try {
      do {
        const pending = await client.rpc('pending_book_descriptions', { p_after: cursor });
        if (active.current !== run) return;
        if (pending.error) throw new Error(pending.error.message);
        const ids: string[] = (pending.data ?? []).map((row: { google_books_id: string }) => row.google_books_id);
        if (!ids.length) {
          setNotice(`Finished. ${prepared} descriptions prepared this run. ${skipped} skipped.`);
          return;
        }
        if (stop.current) break;
        for (const id of ids) {
          const result = await embedCatalogBook(id, () => active.current !== run || stop.current);
          if (active.current !== run) return;
          if (!result) break;
          prepared += result.embedded + result.unchanged;
          skipped += result.skippedNoDescription + result.notFound;
          cursor = id;
          setNotice(`${prepared} descriptions prepared this run. ${skipped} skipped.`);
        }
      } while (all && !stop.current);
      if (stop.current) setNotice(`Paused. ${prepared} descriptions prepared this run.`);
    } catch (error) {
      if (active.current === run) setNotice(`Stopped after ${prepared} descriptions. ${error instanceof Error ? error.message : 'Could not prepare this batch.'} You can retry here.`);
    } finally {
      if (active.current === run) setRunning(false);
    }
  }

  return <section className="profile-card">
    <h2>Prepare book descriptions</h2>
    <p>Use the descriptions already in your catalog for similar-book recommendations.</p>
    <div className="isbn-import-controls">
      <button type="button" className="small-button" disabled={running} onClick={() => void prepare(false)}>Prepare up to 8</button>
      <button type="button" className="small-button" disabled={running} onClick={() => void prepare(true)}>Prepare remaining books</button>
      {running && <button type="button" className="text-button" onClick={() => { stop.current = true; }}>Pause</button>}
    </div>
    <p role="status">{notice}</p>
  </section>;
}
