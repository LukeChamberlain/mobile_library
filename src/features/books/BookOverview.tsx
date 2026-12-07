import type { Book, ReadingStatus } from '../../types/book';

type BookOverviewProps = {
  book: Book;
  readingShelf: ReadingStatus | null;
  customShelves: string[];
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

export function BookOverview({ book, readingShelf, customShelves, saved, saving, error, onBack, onSave }: BookOverviewProps) {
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

          {error && <p className="notice" role="status">{error}</p>}
          {book.googleBooks && <dl className="overview-facts">
            {book.googleBooks.publisher && <><dt>Publisher</dt><dd>{book.googleBooks.publisher}</dd></>}
            {book.googleBooks.publishedDate && <><dt>Published</dt><dd>{book.googleBooks.publishedDate}</dd></>}
            {book.googleBooks.pageCount && <><dt>Pages</dt><dd>{book.googleBooks.pageCount.toLocaleString()}</dd></>}
            {book.googleBooks.categories.length > 0 && <><dt>Categories</dt><dd>{book.googleBooks.categories.join(', ')}</dd></>}
          </dl>}
          <button className="primary-button save-book-button" onClick={onSave} disabled={saved || saving}>{saving ? 'Saving…' : saved ? 'In your library' : 'Add to my library'}</button>
        </div>
      </article>
    </section>
  );
}
