import { useState } from 'react';
import type { CustomShelf } from '../../services/shelves';
import type { Book, ReadingStatus } from '../../types/book';

type BookSectionProps = {
  title: string;
  books: Book[];
  library: Book[];
  onAdd?: (book: Book) => void;
  onRemove?: (id: string) => void;
  onSelect?: (book: Book) => void;
  customShelves?: CustomShelf[];
  onAssignToShelf?: (book: Book, target: { type: 'status'; status: ReadingStatus } | { type: 'custom'; shelfId: string }) => Promise<void>;
  assigningBookId?: string | null;
  showCount?: boolean;
  disableActions?: boolean;
};

const READING_SHELVES: Array<{ id: ReadingStatus; label: string }> = [
  { id: 'want_to_read', label: 'Want to read' },
  { id: 'reading', label: 'Currently reading' },
  { id: 'read', label: 'Read' },
  { id: 'did_not_finish', label: 'Did not finish' },
];

function ShelfPicker({
  book,
  shelves,
  currentShelves,
  disabled,
  onAssign,
}: {
  book: Book;
  shelves: CustomShelf[];
  currentShelves: string[];
  disabled: boolean;
  onAssign: NonNullable<BookSectionProps['onAssignToShelf']>;
}) {
  const [busy, setBusy] = useState(false);
  const [selectedValue, setSelectedValue] = useState('');
  const currentShelfSummary = currentShelves.length
    ? `On: ${currentShelves.join(' · ')}`
    : 'Choose a shelf…';
  async function choose(value: string) {
    if (!value) return;
    setSelectedValue(value);
    setBusy(true);
    try {
      if (value.startsWith('status:')) {
        await onAssign(book, { type: 'status', status: value.slice(7) as ReadingStatus });
      } else if (value.startsWith('custom:')) {
        await onAssign(book, { type: 'custom', shelfId: value.slice(7) });
      }
    } finally {
      setBusy(false);
      setSelectedValue('');
    }
  }

  return (
    <select
      className="result-shelf-picker"
      aria-label={`${book.title}: ${currentShelves.length ? `currently on ${currentShelves.join(', ')}` : 'not on a shelf yet'}. Choose a shelf to add or move it.`}
      title={currentShelves.length ? `Currently on: ${currentShelves.join(', ')}` : 'Not on a shelf yet'}
      value={selectedValue}
      disabled={disabled || busy}
      onChange={(event) => void choose(event.target.value)}
    >
      <option value="" disabled>{busy ? 'Adding…' : currentShelfSummary}</option>
      <optgroup label="Reading shelves">
        {READING_SHELVES.map((shelf) => <option key={shelf.id} value={`status:${shelf.id}`}>{shelf.label}</option>)}
      </optgroup>
      {shelves.length > 0 && <optgroup label="My custom shelves">
        {shelves.map((shelf) => <option key={shelf.id} value={`custom:${shelf.id}`}>{shelf.name}</option>)}
      </optgroup>}
    </select>
  );
}

export function BookSection({ title, books, library, onAdd, onRemove, onSelect, customShelves = [], onAssignToShelf, assigningBookId = null, showCount = false, disableActions = false }: BookSectionProps) {
  return (
    <section className="book-section">
      <div className="section-heading">
        <h2>{title}</h2>
        {showCount && <span className="count">{books.length}</span>}
      </div>
      {books.length === 0 ? <p className="empty-state">{showCount ? 'Books you add will appear here.' : 'No books to show.'}</p> : (
        <div className="book-grid">
          {books.map((book) => {
            const savedBook = library.find((item) => item.id === book.id);
            const saved = Boolean(savedBook);
            const currentShelves = [
              ...(savedBook && savedBook.status !== 'custom'
                ? [READING_SHELVES.find((shelf) => shelf.id === (savedBook.status ?? 'want_to_read'))?.label ?? 'Want to read']
                : []),
              ...customShelves.filter((shelf) => shelf.books.some((shelfBook) => shelfBook.id === book.id)).map((shelf) => shelf.name),
            ];
            return (
              <article className="book-card" key={book.id}>
                {book.thumbnail
                  ? <img className="cover" src={book.thumbnail} alt={`Cover of ${book.title}`} loading="lazy" />
                  : <div className="cover placeholder">M</div>}
                <div className="book-info"><h3>{book.title}</h3><p>{book.authors.join(', ')}</p></div>
                {onSelect && <button className="small-button overview-button" onClick={() => onSelect(book)}>Overview</button>}
                {onAssignToShelf && <ShelfPicker book={book} shelves={customShelves} currentShelves={currentShelves} disabled={disableActions || assigningBookId !== null} onAssign={onAssignToShelf} />}
                {onAdd && <button className={`small-button ${saved ? 'saved' : ''}`} onClick={() => onAdd(book)} disabled={saved || disableActions}>{saved ? 'Added' : 'Add'}</button>}
                {onRemove && <button className="remove-button" onClick={() => onRemove(book.id)} disabled={disableActions}>Remove</button>}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
