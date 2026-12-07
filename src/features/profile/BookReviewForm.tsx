import { useEffect, useState, type FormEvent } from 'react';
import type { Book, BookReview } from '../../types/book';

export const THEMES = [
  'found family', 'friendship', 'survival', 'revenge', 'justice', 'identity', 'power', 'freedom',
  'love', 'grief', 'war', 'hope', 'redemption', 'coming of age', 'political intrigue', 'prejudice',
  'sacrifice', 'ambition', 'forgiveness', 'good vs. evil', 'belonging', 'resilience',
];

export const LIKED_ASPECTS = [
  'memorable characters', 'character growth', 'world-building', 'beautiful writing', 'fast pace',
  'slow burn', 'plot twists', 'emotional moments', 'humor', 'romance', 'action', 'mystery',
  'complex ideas', 'multiple perspectives', 'strong ending',
];

const DISLIKED_ASPECTS = [
  'slow pacing', 'confusing writing', 'flat characters', 'too many characters', 'predictable plot',
  'too much romance', 'not enough detail', 'too much description', 'too dark', 'not enough action',
  'unresolved ending', 'repetitive',
];

const EMPTY_REVIEW: BookReview = {
  likedThemes: [],
  dislikedThemes: [],
  likedAspects: [],
  dislikedAspects: [],
  authorPreference: null,
  note: '',
};

function getReviewSaveError(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  if (typeof cause === 'string') return cause;
  if (cause && typeof cause === 'object') {
    const error = cause as Record<string, unknown>;
    const code = typeof error.code === 'string' ? error.code : '';
    if (code === 'PGRST204' || code === '42703') {
      return "Supabase is missing one or more review fields. Run supabase/migrations/20261202000007_add_structured_book_reviews.sql in the Supabase SQL Editor, then try again.";
    }
    const detail = [error.message, error.details, error.hint, code]
      .filter((part): part is string => typeof part === 'string' && part.length > 0)
      .join(' — ');
    if (detail) return detail;
  }
  return 'Could not save your review. Try again.';
}

function toggleChoice(values: string[], value: string): string[] {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}

function ChoiceGroup({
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
  return <fieldset className="review-choice-group">
    <legend>{label}</legend>
    <div>{options.map((option) => <button
      key={option}
      className={`review-choice ${values.includes(option) ? 'selected' : ''}`}
      type="button"
      aria-pressed={values.includes(option)}
      onClick={() => onToggle(option)}
    >{option}</button>)}</div>
  </fieldset>;
}

export function BookReviewForm({
  book,
  onSave,
  openByDefault = false,
}: {
  book: Book;
  onSave: (bookId: string, review: BookReview) => Promise<void>;
  openByDefault?: boolean;
}) {
  const [open, setOpen] = useState(openByDefault);
  const [review, setReview] = useState<BookReview>(book.review ?? EMPTY_REVIEW);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => setReview(book.review ?? EMPTY_REVIEW), [book.review]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onSave(book.id, review);
      setOpen(false);
    } catch (cause) {
      setError(getReviewSaveError(cause));
    } finally {
      setSaving(false);
    }
  }

  const hasReview = Boolean(book.review && (
    book.review.likedThemes.length || book.review.dislikedThemes.length
    || book.review.likedAspects.length || book.review.dislikedAspects.length
    || book.review.authorPreference || book.review.note
  ));

  return <div className="book-review">
    <button className="review-toggle" type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      {open ? 'Close review' : hasReview ? 'Edit review' : 'What did you think?'}
    </button>
    {open && <form className="book-review-form" onSubmit={(event) => void save(event)}>
      <p className="review-intro">A few taps help us learn what to recommend. Everything here is optional.</p>
      <ChoiceGroup label="What did you like about it?" options={LIKED_ASPECTS} values={review.likedAspects} onToggle={(value) => setReview((current) => ({ ...current, likedAspects: toggleChoice(current.likedAspects, value) }))} />
      <ChoiceGroup label="Which themes did you enjoy?" options={THEMES} values={review.likedThemes} onToggle={(value) => setReview((current) => ({ ...current, likedThemes: toggleChoice(current.likedThemes, value) }))} />
      <ChoiceGroup label="What didn’t work for you?" options={DISLIKED_ASPECTS} values={review.dislikedAspects} onToggle={(value) => setReview((current) => ({ ...current, dislikedAspects: toggleChoice(current.dislikedAspects, value) }))} />
      <ChoiceGroup label="Any themes you’d rather avoid?" options={THEMES} values={review.dislikedThemes} onToggle={(value) => setReview((current) => ({ ...current, dislikedThemes: toggleChoice(current.dislikedThemes, value) }))} />
      {book.authors.length > 0 && <fieldset className="author-preference-group">
        <legend>Would you read more by {book.authors.join(', ')}?</legend>
        <div>{([
          ['yes', 'Yes, definitely'], ['maybe', 'Maybe'], ['no', 'Probably not'],
        ] as const).map(([value, label]) => <button key={value} type="button" className={`review-choice ${review.authorPreference === value ? 'selected' : ''}`} aria-pressed={review.authorPreference === value} onClick={() => setReview((current) => ({ ...current, authorPreference: current.authorPreference === value ? null : value }))}>{label}</button>)}</div>
      </fieldset>}
      <label className="review-note-label" htmlFor={`review-note-${book.id}`}>Anything else? <span>optional</span></label>
      <textarea id={`review-note-${book.id}`} rows={3} maxLength={3000} value={review.note ?? ''} onChange={(event) => setReview((current) => ({ ...current, note: event.target.value }))} placeholder="Add a note in your own words, or leave it blank." />
      {error && <p className="notice" role="alert">{error}</p>}
      <button className="small-button" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save review'}</button>
    </form>}
  </div>;
}
