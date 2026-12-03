import { useEffect, useState, type FormEvent } from 'react';
import type { Book, ReadingStatus } from '../../types/book';
import type { CustomShelf } from '../../services/shelves';
import type { UserProfile } from '../../services/profile';
import { IsbnFileImport } from './IsbnFileImport';
import { CatalogEmbeddings } from './CatalogEmbeddings';
import { BookReviewForm } from './BookReviewForm';

type ProfilePageProps = {
  userId: string;
  profile: UserProfile;
  books: Book[];
  shelves: CustomShelf[];
  loading: boolean;
  savingProfile: boolean;
  notice: string;
  enrichingLibrary: boolean;
  enrichmentProgress: { completed: number; total: number; failed: number } | null;
  onEnrichLibrary: () => void;
  onSaveProfile: (name: string, bio: string, photo: File | null) => Promise<void>;
  onUpdateStatus: (bookId: string, status: ReadingStatus) => void;
  onUpdateRating: (bookId: string, rating: number | null) => void;
  onSaveReview: (bookId: string, review: NonNullable<Book['review']>) => Promise<void>;
  onOpenBook: (book: Book) => void;
  onRemoveBook: (bookId: string) => void;
  onCreateShelf: (name: string, description: string) => Promise<void>;
  onDeleteShelf: (shelfId: string) => void;
  onAddBookToShelf: (shelfId: string, bookId: string) => void;
  onRemoveBookFromShelf: (shelfId: string, bookId: string) => void;
  onBack: () => void;
};

const READING_SHELVES: Array<{ id: ReadingStatus; label: string }> = [
  { id: 'want_to_read', label: 'Want to read' },
  { id: 'reading', label: 'Currently reading' },
  { id: 'read', label: 'Read' },
  { id: 'did_not_finish', label: 'Did not finish' },
];

function BookTile({
  book,
  showStatus,
  onOpen,
  onRemove,
  onStatusChange,
  showRating,
  onRatingChange,
  onSaveReview,
  showReview,
  removeLabel = 'Remove',
}: {
  book: Book;
  showStatus?: boolean;
  showRating?: boolean;
  showReview?: boolean;
  onOpen: () => void;
  onRemove: () => void;
  onStatusChange?: (status: ReadingStatus) => void;
  onRatingChange?: (rating: number | null) => void;
  onSaveReview?: (bookId: string, review: NonNullable<Book['review']>) => Promise<void>;
  removeLabel?: string;
}) {
  return (
    <article className="profile-book-card">
      {book.thumbnail
        ? <img className="profile-book-cover" src={book.thumbnail} alt={`Cover of ${book.title}`} loading="lazy" />
        : <div className="profile-book-cover profile-cover-placeholder" aria-hidden="true">BR</div>}
      <div className="profile-book-info">
        <h3>{book.title}</h3>
        <p>{book.authors.join(', ')}</p>
        {showStatus && onStatusChange && <label className="book-status-control">
          <span className="sr-only">Reading status for {book.title}</span>
          <select value={book.status ?? 'want_to_read'} onChange={(event) => onStatusChange(event.target.value as ReadingStatus)}>
            {READING_SHELVES.map((shelf) => <option key={shelf.id} value={shelf.id}>{shelf.label}</option>)}
          </select>
        </label>}
        {showRating && onRatingChange && <div className="book-rating-control">
          <span>Your rating{book.rating ? ` · ${book.rating}/5` : ''}</span>
          <div role="group" aria-label={`Your rating for ${book.title}`}>
            {[1, 2, 3, 4, 5].map((star) => <button key={star} className={book.rating && book.rating >= star ? 'is-selected' : ''} type="button" aria-label={`${star} star${star === 1 ? '' : 's'}`} aria-pressed={Boolean(book.rating && book.rating >= star)} onClick={() => onRatingChange(star)}>{book.rating && book.rating >= star ? '★' : '☆'}</button>)}
            {book.rating && <button className="clear-rating" type="button" onClick={() => onRatingChange(null)}>Clear</button>}
          </div>
        </div>}
      </div>
      <div className="profile-book-actions">
        <button className="small-button overview-button" onClick={onOpen}>Overview</button>
        <button className="remove-button" onClick={onRemove}>{removeLabel}</button>
      </div>
      {showReview && onSaveReview && <BookReviewForm book={book} onSave={onSaveReview} />}
    </article>
  );
}

function AddBookToShelf({ shelf, books, onAdd }: { shelf: CustomShelf; books: Book[]; onAdd: (bookId: string) => void }) {
  const [selectedId, setSelectedId] = useState('');
  const existingIds = new Set(shelf.books.map((book) => book.id));
  const availableBooks = books.filter((book) => !existingIds.has(book.id));

  if (!availableBooks.length) return <p className="shelf-hint">Add books to your library first, then place them on this shelf.</p>;

  return <form className="add-to-shelf-form" onSubmit={(event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedId) return;
    onAdd(selectedId);
    setSelectedId('');
  }}>
    <label className="sr-only" htmlFor={`add-to-${shelf.id}`}>Choose a library book to add to {shelf.name}</label>
    <select id={`add-to-${shelf.id}`} value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
      <option value="">Add a book from my library…</option>
      {availableBooks.map((book) => <option key={book.id} value={book.id}>{book.title}</option>)}
    </select>
    <button className="small-button" type="submit" disabled={!selectedId}>Add book</button>
  </form>;
}

export function ProfilePage({
  userId,
  profile,
  books,
  shelves,
  loading,
  savingProfile,
  notice,
  enrichingLibrary,
  enrichmentProgress,
  onEnrichLibrary,
  onSaveProfile,
  onUpdateStatus,
  onUpdateRating,
  onSaveReview,
  onOpenBook,
  onRemoveBook,
  onCreateShelf,
  onDeleteShelf,
  onAddBookToShelf,
  onRemoveBookFromShelf,
  onBack,
}: ProfilePageProps) {
  const [displayName, setDisplayName] = useState(profile.name);
  const [bio, setBio] = useState(profile.bio);
  const [photo, setPhoto] = useState<File | null>(null);
  const [activeStatus, setActiveStatus] = useState<ReadingStatus>('want_to_read');
  const [newShelfName, setNewShelfName] = useState('');
  const [newShelfDescription, setNewShelfDescription] = useState('');
  const [shelfError, setShelfError] = useState('');
  const [shelfBusy, setShelfBusy] = useState(false);

  useEffect(() => {
    setDisplayName(profile.name);
    setBio(profile.bio);
  }, [profile.name, profile.bio]);

  const booksForStatus = books.filter((book) => (book.status ?? 'want_to_read') === activeStatus);
  const readCount = books.filter((book) => book.status === 'read').length;
  const readingCount = books.filter((book) => book.status === 'reading').length;
  const wantCount = books.filter((book) => !book.status || book.status === 'want_to_read').length;

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await onSaveProfile(displayName, bio, photo);
      setPhoto(null);
    } catch {
      // The parent displays the save error in the profile notice.
    }
  }

  async function createShelf(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setShelfError('');
    setShelfBusy(true);
    try {
      await onCreateShelf(newShelfName, newShelfDescription);
      setNewShelfName('');
      setNewShelfDescription('');
    } catch (error) {
      setShelfError(error instanceof Error ? error.message : 'Could not create this shelf. Try again.');
    } finally {
      setShelfBusy(false);
    }
  }

  return (
    <section className="profile-page" aria-labelledby="profile-page-title">
      <button className="back-button" onClick={onBack}>← Back to Blue Ribbon</button>

      <header className="profile-hero">
        <div className="profile-hero-copy">
          <p className="eyebrow">YOUR READING HOME</p>
          <h1 id="profile-page-title">{profile.name}’s shelves</h1>
          <p>Keep your reading life in one place. Ratings and a few quick review choices help Blue Ribbon learn what to recommend next.</p>
        </div>
        <div className="profile-stats" aria-label="Reading totals">
          <div><strong>{readCount}</strong><span>Read</span></div>
          <div><strong>{readingCount}</strong><span>Reading</span></div>
          <div><strong>{wantCount}</strong><span>Want to read</span></div>
        </div>
      </header>

      <section className="profile-enrichment-note" aria-labelledby="enrichment-title">
        <div>
          <p className="eyebrow">LIBRARY CARE</p>
          <h2 id="enrichment-title">Fill in your saved book details</h2>
          <p>Check older books for page counts, publication details, subjects, genres, and plot summaries.</p>
          {enrichmentProgress && <p className="enrichment-progress" role="status">
            {enrichingLibrary
              ? `Checked ${enrichmentProgress.completed} of ${enrichmentProgress.total} books${enrichmentProgress.failed ? ` · ${enrichmentProgress.failed} need another try` : ''}`
              : `Finished ${enrichmentProgress.completed} books${enrichmentProgress.failed ? ` · ${enrichmentProgress.failed} could not be enriched` : ' · all available details saved'}`}
          </p>}
        </div>
        <button className="small-button enrichment-button" type="button" onClick={onEnrichLibrary} disabled={enrichingLibrary || loading || books.length === 0}>
          {enrichingLibrary ? 'Checking books…' : 'Enrich up to 20 books'}
        </button>
      </section>

      <IsbnFileImport userId={userId} />
      <CatalogEmbeddings key={userId} />

      <div className="profile-layout">
        <aside className="profile-sidebar">
          <section className="profile-card profile-edit-card">
            <div className="profile-card-heading"><h2>Profile</h2><span className="profile-ribbon-mark">✦</span></div>
            <div className="profile-large-avatar">
              {profile.avatarUrl
                ? <img src={profile.avatarUrl} alt={`${profile.name}'s profile`} />
                : <span>{(displayName.trim()[0] || 'R').toUpperCase()}</span>}
            </div>
            <form className="profile-edit-form" onSubmit={(event) => void saveProfile(event)}>
              <label className="field-label" htmlFor="profile-name">Display name</label>
              <input id="profile-name" value={displayName} maxLength={70} onChange={(event) => setDisplayName(event.target.value)} required />
              <label className="field-label" htmlFor="profile-email">Email</label>
              <input id="profile-email" value={profile.email} readOnly />
              <label className="field-label" htmlFor="profile-bio">About me <span>optional</span></label>
              <textarea id="profile-bio" value={bio} maxLength={240} rows={4} placeholder="What do you love to read?" onChange={(event) => setBio(event.target.value)} />
              <label className="field-label" htmlFor="profile-photo">Profile photo <span>optional</span></label>
              <input id="profile-photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setPhoto(event.target.files?.[0] ?? null)} />
              <small>JPG, PNG, or WebP. Up to 2 MB.</small>
              {photo && <small className="selected-photo">Selected: {photo.name}</small>}
              {notice && <p className="profile-notice" role="status">{notice}</p>}
              <button className="primary-button full-width" disabled={savingProfile}>{savingProfile ? 'Saving…' : 'Save profile'}</button>
            </form>
          </section>

          <section className="profile-recommendation-card">
            <span className="recommendation-star">✦</span>
            <p className="eyebrow">THE BLUE RIBBON DIFFERENCE</p>
            <h2>Recommendations shaped by your taste.</h2>
            <p>Tell us which themes, authors, and story details you like. You can skip the written note and just tap a few choices.</p>
            <button className="text-button" onClick={onBack}>Find a book →</button>
          </section>
        </aside>

        <div className="profile-main-column">
          <section className="profile-card reading-shelves-card">
            <div className="profile-card-heading">
              <div><p className="eyebrow">YOUR LIBRARY</p><h2>Reading shelves</h2></div>
              <span className="count">{books.length} {books.length === 1 ? 'book' : 'books'}</span>
            </div>
            <div className="reading-shelf-tabs" role="tablist" aria-label="Reading shelves">
              {READING_SHELVES.map((shelf) => {
                const count = books.filter((book) => (book.status ?? 'want_to_read') === shelf.id).length;
                return <button
                  key={shelf.id}
                  className={`reading-shelf-tab ${activeStatus === shelf.id ? 'active' : ''}`}
                  role="tab"
                  aria-selected={activeStatus === shelf.id}
                  onClick={() => setActiveStatus(shelf.id)}
                >{shelf.label}<span>{count}</span></button>;
              })}
            </div>
            {loading ? <p className="empty-state">Loading your shelves…</p> : booksForStatus.length ? (
              <div className="profile-book-list">
                {booksForStatus.map((book) => <BookTile
                  key={book.id}
                  book={book}
                  showStatus
                  onStatusChange={(status) => onUpdateStatus(book.id, status)}
                  showRating={activeStatus === 'read'}
                  onRatingChange={(rating) => onUpdateRating(book.id, rating)}
                  showReview={activeStatus === 'read'}
                  onSaveReview={onSaveReview}
                  onOpen={() => onOpenBook(book)}
                  onRemove={() => onRemoveBook(book.id)}
                />)}
              </div>
            ) : <div className="profile-empty-shelf"><span>✦</span><p>No books on this shelf yet.</p><button className="text-button" onClick={onBack}>Search for a book →</button></div>}
          </section>

          <section className="profile-card custom-shelves-card">
            <div className="profile-card-heading">
              <div><p className="eyebrow">MAKE IT YOURS</p><h2>Custom shelves</h2></div>
            </div>
            <form className="create-shelf-form" onSubmit={(event) => void createShelf(event)}>
              <input aria-label="New shelf name" placeholder="Shelf name, like ‘Cozy mysteries’" value={newShelfName} maxLength={40} onChange={(event) => setNewShelfName(event.target.value)} required />
              <input aria-label="Shelf description" placeholder="A short note (optional)" value={newShelfDescription} maxLength={160} onChange={(event) => setNewShelfDescription(event.target.value)} />
              <button className="primary-button" disabled={shelfBusy || !newShelfName.trim()}>{shelfBusy ? 'Creating…' : 'Create shelf'}</button>
            </form>
            {shelfError && <p className="notice" role="status">{shelfError}</p>}
            {shelves.length ? <div className="custom-shelf-list">
              {shelves.map((shelf) => <article className="custom-shelf" key={shelf.id}>
                <div className="custom-shelf-heading">
                  <div><h3>{shelf.name}</h3><p>{shelf.description || 'A shelf curated by you.'}</p></div>
                  <div className="custom-shelf-actions"><span className="count">{shelf.books.length} {shelf.books.length === 1 ? 'book' : 'books'}</span><button className="remove-button" onClick={() => onDeleteShelf(shelf.id)}>Delete shelf</button></div>
                </div>
                <AddBookToShelf shelf={shelf} books={books} onAdd={(bookId) => onAddBookToShelf(shelf.id, bookId)} />
                {shelf.books.length ? <div className="profile-book-list custom-shelf-books">
                  {shelf.books.map((book) => <BookTile key={book.id} book={book} onOpen={() => onOpenBook(book)} onRemove={() => onRemoveBookFromShelf(shelf.id, book.id)} removeLabel="Remove from shelf" />)}
                </div> : <p className="empty-state">This shelf is ready for books from your library.</p>}
              </article>)}
            </div> : <p className="empty-state custom-shelves-empty">Create a shelf for favorites, a reading challenge, or a mood you’re in.</p>}
          </section>
        </div>
      </div>
    </section>
  );
}
