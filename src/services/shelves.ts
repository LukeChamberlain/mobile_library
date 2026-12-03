import { supabase } from '../lib/supabase';
import type { Book } from '../types/book';

export type CustomShelf = {
  id: string;
  name: string;
  description: string;
  books: Book[];
};

type ShelfRow = { id: string; name: string; description: string | null };
type ShelfBookLink = { shelf_id: string; google_books_id: string };
type ShelfBookRecord = {
  google_books_id: string;
  title: string;
  authors: string[] | null;
  cover_url: string | null;
  categories: string[] | null;
};

function requireSupabase() {
  if (!supabase) throw new Error('Connect your Supabase project to manage custom shelves.');
  return supabase;
}

export async function loadCustomShelves(userId: string): Promise<CustomShelf[]> {
  const client = requireSupabase();
  const { data: shelfRows, error: shelfError } = await client
    .from('book_shelves')
    .select('id, name, description')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });
  if (shelfError) throw shelfError;

  const shelves = (shelfRows ?? []) as ShelfRow[];
  if (!shelves.length) return [];

  const { data: linkRows, error: linksError } = await client
    .from('book_shelf_books')
    .select('shelf_id, google_books_id')
    .in('shelf_id', shelves.map((shelf) => shelf.id));
  if (linksError) throw linksError;

  const links = (linkRows ?? []) as ShelfBookLink[];
  const bookIds = [...new Set(links.map((link) => link.google_books_id))];
  const booksById = new Map<string, ShelfBookRecord>();
  if (bookIds.length) {
    const { data: bookRows, error: booksError } = await client
      .from('books')
      .select('google_books_id, title, authors, cover_url, categories')
      .in('google_books_id', bookIds);
    if (booksError) throw booksError;
    for (const book of (bookRows ?? []) as ShelfBookRecord[]) {
      booksById.set(book.google_books_id, book);
    }
  }

  const booksByShelf = new Map<string, Book[]>();
  for (const link of links) {
    const book = booksById.get(link.google_books_id);
    if (!book) continue;
    const shelfBooks = booksByShelf.get(link.shelf_id) ?? [];
    shelfBooks.push({
      id: book.google_books_id,
      title: book.title,
      authors: book.authors ?? [],
      thumbnail: book.cover_url ?? undefined,
      categories: book.categories ?? [],
    });
    booksByShelf.set(link.shelf_id, shelfBooks);
  }

  return shelves.map((shelf) => ({
    id: shelf.id,
    name: shelf.name,
    description: shelf.description ?? '',
    books: booksByShelf.get(shelf.id) ?? [],
  }));
}

export async function createCustomShelf(userId: string, name: string, description: string): Promise<void> {
  const { error } = await requireSupabase().from('book_shelves').insert({
    user_id: userId,
    name: name.trim(),
    description: description.trim() || null,
  });
  if (error) throw error;
}

export async function deleteCustomShelf(_userId: string, shelfId: string): Promise<void> {
  const { error } = await requireSupabase().rpc('delete_custom_book_shelf', {
    p_shelf_id: shelfId,
  });
  if (error) throw error;
}

export async function addBookToCustomShelf(_userId: string, shelfId: string, bookId: string): Promise<void> {
  const { error } = await requireSupabase().rpc('move_book_to_shelf', {
    p_google_books_id: bookId,
    p_reading_status: null,
    p_shelf_id: shelfId,
  });
  if (error) throw error;
}

export async function removeBookFromCustomShelf(_userId: string, shelfId: string, bookId: string): Promise<void> {
  const client = requireSupabase();
  const { data: link, error: lookupError } = await client.from('book_shelf_books')
    .select('shelf_id')
    .eq('shelf_id', shelfId)
    .eq('google_books_id', bookId)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (!link) return;

  const { error } = await client.rpc('move_book_to_shelf', {
    p_google_books_id: bookId,
    p_reading_status: 'want_to_read',
    p_shelf_id: null,
  });
  if (error) throw error;
}
