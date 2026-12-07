import { canonicalIsbn } from '../../services/isbn';
import { useRef, useState } from 'react';
import type { Book } from '../../types/book';
import { importBooksToCatalogBatch, loadCatalogBookIds } from '../../services/library';
import { searchGoogleBooks } from '../../services/googleBooks';

type IsbnItem = { isbn: string; corrected: boolean };
type IsbnJob = {
  fileName: string;
  items: IsbnItem[];
  skipped: number;
  duplicates: number;
  corrected: number;
  cursor: number;
  found: number;
  unmatched: number;
  added: number;
};

const CHECKPOINT_SIZE = 25;
const JOB_STORAGE_PREFIX = 'blue-ribbon-isbn-import:';

function repairedIsbn13(value: string): string | null {
  const digits = value.replace(/[-\s]/g, '').toUpperCase();
  if (!/^(?:978|979)\d{10}$/.test(digits)) return null;
  const firstTwelve = digits.slice(0, 12);
  const sum = [...firstTwelve].reduce(
    (total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3),
    0,
  );
  return `${firstTwelve}${(10 - (sum % 10)) % 10}`;
}

function parseIsbnFile(contents: string, repairCheckDigits: boolean) {
  const tokens = contents.replace(/^\uFEFF/, '').split(/[\s,;]+/).map((token) =>
    token.replace(/^ISBN(?:-1[03])?:?/i, '').replace(/^["']|["']$/g, '').toUpperCase()).filter(Boolean);
  const items = new Map<string, IsbnItem>();
  let skipped = 0;
  let duplicates = 0;
  let corrected = 0;
  for (const token of tokens) {
    let isbn = canonicalIsbn(token);
    const repaired = !isbn && repairCheckDigits ? repairedIsbn13(token) : null;
    if (repaired) {
      isbn = repaired;
      corrected += 1;
    }
    if (!isbn) {
      skipped += 1;
      continue;
    }
    if (items.has(isbn)) {
      duplicates += 1;
      continue;
    }
    items.set(isbn, { isbn, corrected: Boolean(repaired) });
  }

  return { items: [...items.values()], skipped, duplicates, corrected };
}

function getJob(userId: string): IsbnJob | null {
  try {
    const saved = localStorage.getItem(`${JOB_STORAGE_PREFIX}${userId}`);
    return saved ? JSON.parse(saved) as IsbnJob : null;
  } catch {
    return null;
  }
}

function pause(milliseconds: number) {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

export function IsbnFileImport({ userId }: { userId: string }) {
  const [job, setJob] = useState<IsbnJob | null>(() => getJob(userId));
  const [running, setRunning] = useState(false);
  const [liveChecked, setLiveChecked] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [repairCheckDigits, setRepairCheckDigits] = useState(true);
  const stopRequested = useRef(false);

  function saveJob(nextJob: IsbnJob) {
    setJob(nextJob);
    try { localStorage.setItem(`${JOB_STORAGE_PREFIX}${userId}`, JSON.stringify(nextJob)); } catch { /* current run can still finish */ }
  }

  async function loadFile(file: File | undefined) {
    if (!file) return;
    setError('');
    setNotice('');
    try {
      const parsed = parseIsbnFile(await file.text(), repairCheckDigits);
      if (!parsed.items.length) {
        setError('No valid ISBN-10 or ISBN-13 values were found in that file.');
        return;
      }
      const nextJob: IsbnJob = {
        fileName: file.name,
        ...parsed,
        cursor: 0,
        found: 0,
        unmatched: 0,
        added: 0,
      };
      saveJob(nextJob);
      setNotice(`Loaded ${parsed.items.length.toLocaleString()} unique ISBNs. Importing them now…`);
      void runImport(nextJob);
    } catch {
      setError('Could not read that file. Choose a plain text or CSV file with one ISBN per row.');
    }
  }

  async function searchWithRateRetry(isbn: string) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await searchGoogleBooks(`isbn:${isbn}`, { exactIsbn: true });
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : '';
        if (!message.includes('rate-limiting') || attempt >= 4) throw cause;
        await pause(2000 * (2 ** attempt));
      }
    }
  }

  async function runImport(startJob: IsbnJob | null = job) {
    if (!startJob || running || startJob.cursor >= startJob.items.length) return;
    stopRequested.current = false;
    setRunning(true);
    setError('');
    setNotice('');
    setLiveChecked(startJob.cursor);
    let currentJob = startJob;
    let pendingRequests = 0;
    let pendingUnmatched = 0;
    let pendingMatched = 0;
    const pendingBooks: Book[] = [];

    async function checkpoint() {
      if (!pendingRequests) return;
      const uniqueBooks = [...new Map(pendingBooks.map((book) => [book.id, book])).values()];
      let added = 0;
      if (uniqueBooks.length) {
        const existingIds = await loadCatalogBookIds(uniqueBooks.map((book) => book.id));
        added = uniqueBooks.filter((book) => !existingIds.has(book.id)).length;
        await importBooksToCatalogBatch(userId, uniqueBooks);
      }
      currentJob = {
        ...currentJob,
        cursor: currentJob.cursor + pendingRequests,
        found: currentJob.found + pendingMatched,
        unmatched: currentJob.unmatched + pendingUnmatched,
        added: currentJob.added + added,
      };
      saveJob(currentJob);
      pendingRequests = 0;
      pendingUnmatched = 0;
      pendingMatched = 0;
      pendingBooks.length = 0;
    }

    try {
      while (currentJob.cursor + pendingRequests < currentJob.items.length && !stopRequested.current) {
        const item = currentJob.items[currentJob.cursor + pendingRequests];
        const result = await searchWithRateRetry(item.isbn);
        const book = result.books[0];
        if (book) {
          pendingBooks.push(book);
          pendingMatched += 1;
        } else {
          pendingUnmatched += 1;
        }
        pendingRequests += 1;
        setLiveChecked(currentJob.cursor + pendingRequests);
        if (pendingRequests >= CHECKPOINT_SIZE) await checkpoint();
        if (!stopRequested.current && currentJob.cursor + pendingRequests < currentJob.items.length) await pause(250);
      }
      await checkpoint();
      setNotice(stopRequested.current
        ? `Paused after checking ${currentJob.cursor.toLocaleString()} ISBNs. Resume whenever you are ready.`
        : `Finished all ${currentJob.cursor.toLocaleString()} ISBNs. Found ${currentJob.found.toLocaleString()} book matches; ${currentJob.added.toLocaleString()} new books are now in the shared catalog.`);
    } catch (cause) {
      try { await checkpoint(); } catch { /* the last saved checkpoint remains safe to retry */ }
      setError(cause instanceof Error ? cause.message : 'The ISBN import stopped unexpectedly.');
      setNotice(`Progress is saved at ${currentJob.cursor.toLocaleString()} of ${currentJob.items.length.toLocaleString()}. Resume after checking the Google Books connection or quota.`);
    } finally {
      setRunning(false);
    }
  }

  function clearJob() {
    if (running) return;
    localStorage.removeItem(`${JOB_STORAGE_PREFIX}${userId}`);
    setJob(null);
    setNotice('Saved ISBN list removed from this browser.');
    setError('');
  }

  const remaining = job ? job.items.length - job.cursor : 0;
  const complete = Boolean(job && remaining === 0);
  const displayedCursor = running ? liveChecked : job?.cursor ?? 0;

  return <section className="profile-card isbn-import-card" aria-labelledby="isbn-import-title">
    <div className="profile-card-heading">
      <div><p className="eyebrow">YOUR ISBN LIST</p><h2 id="isbn-import-title">Upload ISBNs</h2></div>
      {job && <span className="count">{job.items.length.toLocaleString()} unique</span>}
    </div>
    <p className="isbn-import-intro">Choose your .txt or .csv file and Blue Ribbon will look up and add every ISBN automatically. Progress saves in this browser while the import runs.</p>
    <div className="isbn-import-controls">
      <label className="field-label" htmlFor="isbn-file">Choose one ISBN document</label>
      <input id="isbn-file" type="file" accept=".txt,.csv,text/plain,text/csv" disabled={running} onChange={(event) => { void loadFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
      <label className="checkbox-label">
        <input type="checkbox" checked={repairCheckDigits} disabled={running} onChange={(event) => setRepairCheckDigits(event.target.checked)} />
        Repair invalid ISBN-13 check digits
      </label>
      <small className="import-option-note">The first 12 digits stay the same. Blue Ribbon recalculates only the final check digit.</small>
      {job && !running && <button className="remove-button" type="button" onClick={clearJob}>Clear saved list</button>}
    </div>
    {job && <>
      <div className="isbn-import-summary">
        <span><strong>{job.fileName}</strong></span>
        <span>{job.items.length.toLocaleString()} unique ISBNs to try</span>
        {job.corrected > 0 && <span>{job.corrected.toLocaleString()} ISBN-13 check digits recalculated</span>}
        {job.duplicates > 0 && <span>{job.duplicates.toLocaleString()} duplicate entries removed</span>}
        {job.skipped > 0 && <span>{job.skipped.toLocaleString()} invalid or unsupported entries skipped</span>}
      </div>
      {!running && <button className="primary-button isbn-resume-button" type="button" onClick={() => void runImport()} disabled={complete}>
        {complete ? 'ISBN list complete' : `Resume ${remaining.toLocaleString()} remaining ISBNs`}
      </button>}
      {running && <div className="isbn-running-row">
        <span>Looking up {displayedCursor.toLocaleString()} of {job.items.length.toLocaleString()} ISBNs…</span>
        <button className="small-button" type="button" onClick={() => { stopRequested.current = true; }}>Pause</button>
      </div>}
      <div className="isbn-import-progress" role="status">
        <div><strong>{displayedCursor.toLocaleString()} / {job.items.length.toLocaleString()}</strong><span>ISBNs checked</span></div>
        <div><strong>{job.found.toLocaleString()}</strong><span>matches</span></div>
        <div><strong>{job.added.toLocaleString()}</strong><span>new catalog books</span></div>
        <div><strong>{job.unmatched.toLocaleString()}</strong><span>no complete match</span></div>
      </div>
    </>}
    {error && <p className="notice" role="alert">{error}</p>}
    {notice && <p className="profile-notice" role="status">{notice}</p>}
    <p className="import-footnote">Each ISBN uses one Google Books search. Exact ISBN results are accepted even when Google leaves out a cover or author. Collection editions are still skipped. Books save automatically in small database batches and go to the shared catalog, not your personal shelf. If Google’s daily quota runs out, wait for it to reset and choose resume.</p>
  </section>;
}
