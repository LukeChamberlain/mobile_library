import { useState, type FormEvent } from 'react';
import type { Book, BookReview } from '../../types/book';
import { searchBooks } from '../../services/bookSearch';
import { BookSearchForm } from '../books/BookSearchForm';
import { LIKED_ASPECTS, THEMES } from '../profile/BookReviewForm';

export type EntryQuizAnswer = {
  book: Book;
  review: BookReview;
};

type EntryQuizProps = {
  busy: boolean;
  onComplete: (answers: EntryQuizAnswer[]) => Promise<void>;
  onSkip: () => Promise<void>;
};

const EMPTY_REVIEW: BookReview = {
  likedThemes: [],
  dislikedThemes: [],
  likedAspects: [],
  dislikedAspects: [],
  authorPreference: 'yes',
  note: '',
};

function toggle(values: string[], value: string): string[] {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}

function reviewHasSignal(review: BookReview): boolean {
  return Boolean(review.note?.trim() || review.likedThemes.length || review.likedAspects.length);
}

function ChoiceRow({
  label,
  options,
  values,
  onToggle,
}: {
  label: string;
  options: string[];
  values: string[];
  onToggle: (value: string) => void;
}) {
  return <fieldset className="entry-quiz-choice-group">
    <legend>{label}</legend>
    <div>
      {options.map((option) => <button
        key={option}
        className={`review-choice ${values.includes(option) ? 'selected' : ''}`}
        type="button"
        aria-pressed={values.includes(option)}
        onClick={() => onToggle(option)}
      >{option}</button>)}
    </div>
  </fieldset>;
}

export function EntryQuiz({ busy, onComplete, onSkip }: EntryQuizProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Book[]>([]);
  const [selected, setSelected] = useState<Book[]>([]);
  const [reviews, setReviews] = useState<Record<string, BookReview>>({});
  const [activeId, setActiveId] = useState('');
  const [searching, setSearching] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [error, setError] = useState('');

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setError('');
    try {
      const { groups, notice } = await searchBooks(query.trim());
      const found = groups.flatMap((group) => group.books)
        .filter((book, index, books) => books.findIndex((item) => item.id === book.id) === index)
        .slice(0, 10);
      setResults(found);
      if (!found.length) setError(notice || 'No books matched that search.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not search for that book. Try again.');
    } finally {
      setSearching(false);
    }
  }

  function addBook(book: Book) {
    if (selected.some((item) => item.id === book.id) || selected.length >= 5) return;
    setSelected((current) => [...current, book]);
    setReviews((current) => ({ ...current, [book.id]: { ...EMPTY_REVIEW } }));
    setActiveId(book.id);
  }

  function removeBook(bookId: string) {
    setSelected((current) => current.filter((book) => book.id !== bookId));
    setReviews((current) => {
      const next = { ...current };
      delete next[bookId];
      return next;
    });
    if (activeId === bookId) setActiveId(selected.find((book) => book.id !== bookId)?.id ?? '');
  }

  function updateReview(bookId: string, update: (review: BookReview) => BookReview) {
    setReviews((current) => ({ ...current, [bookId]: update(current[bookId] ?? EMPTY_REVIEW) }));
  }

  async function finish() {
    if (selected.length !== 5) return;
    if (selected.some((book) => !reviewHasSignal(reviews[book.id] ?? EMPTY_REVIEW))) {
      setError('Add at least one favorite theme, favorite aspect, or note for each book.');
      return;
    }
    setError('');
    try {
      await onComplete(selected.map((book) => ({ book, review: reviews[book.id] ?? EMPTY_REVIEW })));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your favorite books. Try again.');
    }
  }

  async function skip() {
    setSkipping(true);
    setError('');
    try {
      await onSkip();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not skip the quiz. Try again.');
      setSkipping(false);
    }
  }

  const activeBook = selected.find((book) => book.id === activeId) ?? selected[selected.length - 1];
  const activeReview = activeBook ? (reviews[activeBook.id] ?? EMPTY_REVIEW) : EMPTY_REVIEW;
  const canFinish = selected.length === 5 && selected.every((book) => reviewHasSignal(reviews[book.id] ?? EMPTY_REVIEW));

  return <main className="entry-quiz-page">
    <header className="entry-quiz-header">
      <div>
        <p className="eyebrow">WELCOME TO BLUE RIBBON</p>
        <h1>Start with five books you love.</h1>
        <p className="subtitle">Tell us what you have enjoyed before, and we’ll have thoughtful recommendations ready when you arrive.</p>
      </div>
      <button className="text-button" type="button" onClick={() => void skip()} disabled={busy || skipping}>Skip for now</button>
    </header>

    <section className="entry-quiz-card">
      <div className="entry-quiz-step-heading">
        <span className="entry-quiz-step-number">1</span>
        <div><h2>Choose your favorites</h2><p>Search for a book, then add it to your five.</p></div>
        <strong>{selected.length}/5</strong>
      </div>
      <BookSearchForm query={query} loading={searching} onQueryChange={setQuery} onSearch={search} />
      {results.length > 0 && <div className="entry-quiz-results" aria-label="Book search results">
        {results.map((book) => {
          const alreadySelected = selected.some((item) => item.id === book.id);
          return <button className="entry-quiz-result" key={book.id} type="button" disabled={alreadySelected || selected.length >= 5} onClick={() => addBook(book)}>
            {book.thumbnail ? <img src={book.thumbnail} alt="" /> : <span className="entry-quiz-result-placeholder">BR</span>}
            <span><strong>{book.title}</strong><small>{book.authors.join(', ')}</small></span>
            <b>{alreadySelected ? 'Added' : 'Add'}</b>
          </button>;
        })}
      </div>}

      {selected.length > 0 && <div className="entry-quiz-selected" aria-label="Selected favorite books">
        {selected.map((book, index) => <button className={`entry-quiz-selected-book ${activeBook?.id === book.id ? 'active' : ''}`} key={book.id} type="button" onClick={() => setActiveId(book.id)}>
          <span>{index + 1}</span><strong>{book.title}</strong><em onClick={(event) => { event.stopPropagation(); removeBook(book.id); }}>Remove</em>
        </button>)}
      </div>}

      {activeBook && <div className="entry-quiz-review">
        <div className="entry-quiz-step-heading compact"><span className="entry-quiz-step-number">2</span><div><h2>What did you like about {activeBook.title}?</h2><p>Choose as much or as little as you want.</p></div></div>
        <ChoiceRow label="Themes I enjoyed" options={THEMES} values={activeReview.likedThemes} onToggle={(value) => updateReview(activeBook.id, (review) => ({ ...review, likedThemes: toggle(review.likedThemes, value) }))} />
        <ChoiceRow label="Things I liked" options={LIKED_ASPECTS} values={activeReview.likedAspects} onToggle={(value) => updateReview(activeBook.id, (review) => ({ ...review, likedAspects: toggle(review.likedAspects, value) }))} />
        <label className="review-note-label" htmlFor={`entry-note-${activeBook.id}`}>Tell us in your own words <span>optional</span></label>
        <textarea id={`entry-note-${activeBook.id}`} rows={3} maxLength={3000} value={activeReview.note ?? ''} onChange={(event) => updateReview(activeBook.id, (review) => ({ ...review, note: event.target.value }))} placeholder="What made this book a favorite?" />
      </div>}

      {error && <p className="notice" role="alert">{error}</p>}
      <div className="entry-quiz-footer">
        <p>{selected.length < 5 ? `Add ${5 - selected.length} more ${5 - selected.length === 1 ? 'book' : 'books'} to continue.` : 'Your five favorites will be added to your Read shelf.'}</p>
        <button className="primary-button" type="button" disabled={busy || skipping || !canFinish} onClick={() => void finish()}>{busy ? 'Saving your favorites…' : 'Show me recommendations'}</button>
      </div>
    </section>
  </main>;
}
