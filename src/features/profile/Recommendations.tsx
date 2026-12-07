import { useEffect, useRef, useState } from 'react';
import type { Book, ReadingStatus } from '../../types/book';
import type { CustomShelf } from '../../services/shelves';
import { loadRecommendations, type BookRecommendation } from '../../services/library';
import { BookReviewForm } from './BookReviewForm';

type RecommendationsProps = {
  userId: string;
  books: Book[];
  libraryLoading: boolean;
  onOpenBook: (book: Book) => void;
  customShelves: CustomShelf[];
  assigningBookId: string | null;
  onAssignToShelf: (book: Book, target: { type: 'status'; status: ReadingStatus } | { type: 'custom'; shelfId: string }, throwOnError?: boolean) => Promise<void>;
  onSaveReview: (bookId: string, review: NonNullable<Book['review']>) => Promise<void>;
};

const READING_SHELVES: Array<{ id: ReadingStatus; label: string }> = [
  { id: 'want_to_read', label: 'Want to read' },
  { id: 'reading', label: 'Currently reading' },
  { id: 'read', label: 'Read' },
  { id: 'did_not_finish', label: 'Did not finish' },
];

function getCurrentShelves(book: Book, library: Book[], customShelves: CustomShelf[]): string[] {
  const savedBook = library.find((item) => item.id === book.id);
  return [
    ...(savedBook && savedBook.status !== 'custom'
      ? [READING_SHELVES.find((shelf) => shelf.id === (savedBook.status ?? 'want_to_read'))?.label ?? 'Want to read']
      : []),
    ...customShelves.filter((shelf) => shelf.books.some((shelfBook) => shelfBook.id === book.id)).map((shelf) => shelf.name),
  ];
}

function RecommendationShelfPicker({
  book,
  library,
  customShelves,
  disabled,
  onAssign,
}: {
  book: Book;
  library: Book[];
  customShelves: CustomShelf[];
  disabled: boolean;
  onAssign: RecommendationsProps['onAssignToShelf'];
}) {
  const [busy, setBusy] = useState(false);
  const [selectedValue, setSelectedValue] = useState('');
  const shelves = getCurrentShelves(book, library, customShelves);
  const summary = shelves.length ? `On: ${shelves.join(' · ')}` : 'Choose a shelf…';

  async function choose(value: string) {
    if (!value) return;
    setSelectedValue(value);
    setBusy(true);
    try {
      if (value.startsWith('status:')) {
        await onAssign(book, { type: 'status', status: value.slice(7) as ReadingStatus }, true);
      } else if (value.startsWith('custom:')) {
        await onAssign(book, { type: 'custom', shelfId: value.slice(7) }, true);
      }
    } finally {
      setBusy(false);
      setSelectedValue('');
    }
  }

  return <select
    className="result-shelf-picker recommendation-shelf-picker"
    aria-label={`${book.title}: ${shelves.length ? `currently on ${shelves.join(', ')}` : 'not on a shelf yet'}. Choose a shelf.`}
    title={shelves.length ? `Currently on: ${shelves.join(', ')}` : 'Not on a shelf yet'}
    value={selectedValue}
    disabled={disabled || busy}
    onChange={(event) => void choose(event.target.value)}
  >
    <option value="" disabled>{busy ? 'Adding…' : summary}</option>
    <optgroup label="Reading shelves">
      {READING_SHELVES.map((shelf) => <option key={shelf.id} value={`status:${shelf.id}`}>{shelf.label}</option>)}
    </optgroup>
    {customShelves.length > 0 && <optgroup label="My custom shelves">
      {customShelves.map((shelf) => <option key={shelf.id} value={`custom:${shelf.id}`}>{shelf.name}</option>)}
    </optgroup>}
  </select>;
}

export function Recommendations({ userId, books, libraryLoading, onOpenBook, customShelves, assigningBookId, onAssignToShelf, onSaveReview }: RecommendationsProps) {
  const [items, setItems] = useState<BookRecommendation[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [addingId, setAddingId] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [refreshRequest, setRefreshRequest] = useState(0);
  const seenBookIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (libraryLoading) return;
    let active = true;
    const hasRatings = books.some((book) => (book.rating ?? 0) >= 4);
    if (!hasRatings) {
      seenBookIds.current.clear();
      setItems([]);
      setError('');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    void loadRecommendations(books, 8, [...seenBookIds.current])
      .then((recommendations) => {
        if (!active) return;
        for (const recommendation of recommendations) seenBookIds.current.add(recommendation.book.id);
        setItems(recommendations);
      })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Could not load recommendations.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [libraryLoading, refreshRequest, userId]);

  async function addBook(book: Book, target: { type: 'status'; status: ReadingStatus } | { type: 'custom'; shelfId: string }) {
    setAddingId(book.id);
    const currentItems = items;
    const currentItemIds = currentItems.map((item) => item.book.id);
    try {
      try {
        await onAssignToShelf(book, target, true);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not save this recommendation. Try again.');
        return;
      }

      // Keep a book marked Read visible so its review can be completed right
      // from this list. Other shelf choices keep the existing one-for-one
      // replacement behavior.
      if (target.type === 'status' && target.status === 'read') {
        setReviewingId(book.id);
        return;
      }
      setItems((current) => current.filter((item) => item.book.id !== book.id));

      // Keep the remaining seven visible and fetch only one new match. Include
      // the saved book in the temporary library so it cannot be recommended
      // straight back to the user during this request.
      const libraryWithSavedBook = books.some((item) => item.id === book.id)
        ? books
        : [...books, { ...book, status: 'want_to_read' as const }];
      try {
        const replacements = await loadRecommendations(
          libraryWithSavedBook,
          1,
          [...seenBookIds.current, ...currentItemIds],
        );
        if (replacements.length) {
          seenBookIds.current.add(replacements[0].book.id);
          setItems((current) => [...current, replacements[0]].slice(-8));
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'The replacement recommendation could not load.');
      }
    } finally {
      setAddingId(null);
    }
  }

  async function saveReview(bookId: string, review: NonNullable<Book['review']>) {
    await onSaveReview(bookId, review);
    setReviewingId(null);
    const itemIds = items.map((item) => item.book.id);
    setItems((current) => current.filter((item) => item.book.id !== bookId));
    try {
      const savedBook = books.find((book) => book.id === bookId);
      const replacements = await loadRecommendations(
        savedBook ? [...books.filter((book) => book.id !== bookId), { ...savedBook, status: 'read' as const, review }] : books,
        1,
        [...seenBookIds.current, ...itemIds],
      );
      if (replacements.length) {
        seenBookIds.current.add(replacements[0].book.id);
        setItems((current) => [...current, replacements[0]].slice(-8));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The replacement recommendation could not load.');
    }
  }

  const hasRatings = books.some((book) => (book.rating ?? 0) >= 4);

  return <section className="profile-card recommendations-card" aria-labelledby="recommendations-title">
    <div className="profile-card-heading">
      <div><p className="eyebrow">PICKS FOR YOUR TASTE</p><h2 id="recommendations-title">Recommendations</h2></div>
      <div className="recommendations-heading-actions">
        {items.length > 0 && <span className="count">{items.length} {items.length === 1 ? 'pick' : 'picks'}</span>}
        <button
          className="text-button recommendation-refresh-button"
          type="button"
          disabled={libraryLoading || loading || !hasRatings}
          onClick={() => setRefreshRequest((current) => current + 1)}
          aria-label="Refresh recommendations"
        >{loading ? 'Refreshing…' : '↻ Refresh'}</button>
      </div>
    </div>
    {libraryLoading || loading ? <p className="empty-state">Finding books with a similar feel…</p>
      : error ? <p className="notice" role="status">{error}</p>
        : !hasRatings ? <p className="empty-state">Rate a few books on your Read shelf and Blue Ribbon will look for similar subjects and story details in the catalog.</p>
          : !items.length ? <p className="empty-state">{seenBookIds.current.size ? 'You’ve seen all the current matches. Add more books or update your ratings to find new picks.' : 'Your rated books are saved. As the catalog grows, more close matches will show up here.'}</p>
            : <div className="recommendation-grid">{items.map(({ book, matchCount, matches }) => <article className="recommendation-book-card" key={book.id}>
              {book.thumbnail
                ? <img src={book.thumbnail} alt={`Cover of ${book.title}`} loading="lazy" />
                : <div className="recommendation-cover-placeholder" aria-hidden="true">BR</div>}
              <div className="recommendation-book-copy">
                <h3>{book.title}</h3>
                <p>{book.authors.join(', ')}</p>
                <div className="recommendation-match-details" title={matches.join(', ')}>
                  <strong>{matchCount} {matchCount === 1 ? 'taste match' : 'taste matches'}</strong>
                  <span>{matches.slice(0, 4).join(' · ') || 'Based on your reading profile'}</span>
                </div>
              </div>
              <div className="recommendation-book-actions">
                <button className="text-button" type="button" onClick={() => onOpenBook(book)}>Overview</button>
                <RecommendationShelfPicker
                  book={book}
                  library={books}
                  customShelves={customShelves}
                  disabled={addingId === book.id || assigningBookId !== null}
                  onAssign={async (selectedBook, target) => addBook(selectedBook, target)}
                />
              </div>
              {reviewingId === book.id && <div className="recommendation-review"><BookReviewForm
                book={books.find((savedBook) => savedBook.id === book.id) ?? { ...book, status: 'read' }}
                onSave={saveReview}
                openByDefault
              /></div>}
            </article>)}</div>}
  </section>;
}
