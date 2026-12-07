import { useEffect, useRef, useState } from 'react';
import type { Book } from '../../types/book';
import { loadRecommendations, type BookRecommendation } from '../../services/library';

type RecommendationsProps = {
  userId: string;
  books: Book[];
  libraryLoading: boolean;
  onOpenBook: (book: Book) => void;
  onAddToWantToRead: (book: Book) => Promise<void>;
};

export function Recommendations({ userId, books, libraryLoading, onOpenBook, onAddToWantToRead }: RecommendationsProps) {
  const [items, setItems] = useState<BookRecommendation[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [addingId, setAddingId] = useState<string | null>(null);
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

  async function addBook(book: Book) {
    setAddingId(book.id);
    const currentItems = items;
    const currentItemIds = currentItems.map((item) => item.book.id);
    try {
      try {
        await onAddToWantToRead(book);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not save this recommendation. Try again.');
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
                <button className="small-button" type="button" disabled={addingId === book.id} onClick={() => void addBook(book)}>{addingId === book.id ? 'Adding…' : 'Want to read'}</button>
              </div>
            </article>)}</div>}
  </section>;
}
