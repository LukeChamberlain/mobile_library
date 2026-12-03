alter table public.user_books
  add column if not exists liked_themes text[] not null default '{}',
  add column if not exists disliked_themes text[] not null default '{}',
  add column if not exists liked_aspects text[] not null default '{}',
  add column if not exists disliked_aspects text[] not null default '{}',
  add column if not exists author_preference text,
  add column if not exists review_text text;

alter table public.user_books
  drop constraint if exists user_books_author_preference_check,
  add constraint user_books_author_preference_check
    check (author_preference is null or author_preference in ('yes', 'no', 'maybe')),
  drop constraint if exists user_books_review_text_length_check,
  add constraint user_books_review_text_length_check
    check (review_text is null or char_length(review_text) <= 3000);

grant update (liked_themes, disliked_themes, liked_aspects, disliked_aspects, author_preference, review_text)
  on public.user_books to authenticated;
