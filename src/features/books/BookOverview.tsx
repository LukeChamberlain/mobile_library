import type { Book, ReadingStatus, WikidataBookDetails } from '../../types/book';

type BookOverviewProps = {
  book: Book;
  readingShelf: ReadingStatus | null;
  customShelves: string[];
  details: WikidataBookDetails | null;
  loading: boolean;
  saved: boolean;
  saving: boolean;
  error: string;
  onBack: () => void;
  onSave: () => void;
};

const READING_SHELF_LABELS: Record<ReadingStatus, string> = {
  want_to_read: 'Want to read',
  reading: 'Currently reading',
  read: 'Read',
  did_not_finish: 'Did not finish',
};

export function BookOverview({ book, readingShelf, customShelves, details, loading, saved, saving, error, onBack, onSave }: BookOverviewProps) {
  return (
    <section className="overview-page" aria-labelledby="overview-title">
      <button className="back-button" onClick={onBack}>← Back to books</button>
      <article className="overview-card">
        <div className="overview-cover-wrap">
          {book.thumbnail
            ? <img className="overview-cover" src={book.thumbnail} alt={`Cover of ${book.title}`} />
            : <div className="cover placeholder overview-cover">M</div>}
        </div>
        <div className="overview-content">
          <p className="eyebrow">BOOK OVERVIEW</p>
          <h1 id="overview-title">{book.title}</h1>
          <p className="overview-search-authors">{book.authors.join(', ')}</p>
          {saved && <section className="book-shelf-membership" aria-label="Shelves containing this book">
            <span className="membership-label">On your shelves</span>
            <div className="membership-chips">
              <span className="membership-chip primary-shelf-chip">{READING_SHELF_LABELS[readingShelf ?? 'want_to_read']}</span>
              {customShelves.map((shelf) => <span className="membership-chip" key={shelf}>{shelf}</span>)}
            </div>
          </section>}

          {book.synopsisSource && book.description && <section aria-labelledby="synopsis-title">
            <h2 id="synopsis-title">Synopsis</h2>
            <p>{book.description}</p>
            <p className="source-note"><a href={`https://books.google.com/books?id=${encodeURIComponent(book.id)}`} target="_blank" rel="noreferrer">View this edition on Google Books</a></p>
          </section>}

          {loading && <p className="overview-state">Looking for book information…</p>}
          {error && <p className="notice" role="status">{error}</p>}
          {!loading && details && (
            <>
              {details.description && <p className="overview-description">{details.description}</p>}
              <dl className="overview-facts">
                <dt>Author{details.authors.length === 1 ? '' : 's'}</dt>
                <dd>{details.authors.length ? details.authors.join(', ') : 'Not listed'}</dd>
                <dt>Genre{details.genres.length === 1 ? '' : 's'}</dt>
                <dd>{details.genres.length ? details.genres.join(', ') : 'Not listed'}</dd>
                <dt>Publication date</dt>
                <dd>{details.publicationDate ?? 'Not listed'}</dd>
              </dl>
              <p className="source-note">Additional details from <a href={details.entityUrl} target="_blank" rel="noreferrer">Wikidata</a>.</p>
            </>
          )}
          {!loading && !details && !error && (
            <p className="overview-state">No confirmed Wikidata match for this book.</p>
          )}
          <button className="primary-button save-book-button" onClick={onSave} disabled={saved || saving}>{saving ? 'Saving…' : saved ? 'In your library' : 'Add to my library'}</button>
        </div>
      </article>
    </section>
  );
}
