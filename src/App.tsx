import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { AuthView } from "./features/auth/AuthView";
import { BookOverview } from "./features/books/BookOverview";
import { BookSearchForm } from "./features/books/BookSearchForm";
import { BookSection } from "./features/books/BookSection";
import { ProfileBadge } from "./features/profile/ProfileBadge";
import { ProfilePage } from "./features/profile/ProfilePage";
import { Recommendations } from "./features/profile/Recommendations";
import { useAuthSession } from "./hooks/useAuthSession";
import { supabase } from "./lib/supabase";
import { authenticateWithEmail, authenticateWithGoogle } from "./services/auth";
import { searchGoogleBooks } from "./services/googleBooks";
import {
  addBookToLibrary,
  enrichSavedBook,
  loadUserLibrary,
  removeBookFromLibrary,
  saveBookReview,
  updateBookRating,
  updateBookStatus,
} from "./services/library";
import { getUserProfile, updateProfileInfo, uploadPendingAvatarFor, uploadProfilePhoto } from "./services/profile";
import {
  addBookToCustomShelf,
  createCustomShelf,
  deleteCustomShelf,
  loadCustomShelves,
  removeBookFromCustomShelf,
  type CustomShelf,
} from "./services/shelves";
import { findWikidataDetails } from "./services/wikidata";
import {
  findWikipediaArticleTitle,
  getWikipediaSummary,
  type WikipediaSummary,
} from "./services/wikipedia";
import type { Book, BookReview, ReadingStatus, WikidataBookDetails } from "./types/book";

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const value = error as Record<string, unknown>;
    const parts = [value.message, value.details, value.hint, value.code]
      .filter((part): part is string => typeof part === "string" && part.length > 0);
    if (parts.length) return parts.join(" — ");
    try { return JSON.stringify(error); } catch { /* fall through */ }
  }
  return "Unknown error. Check the database connection and try again.";
}

export default function App() {
  const { session, checkingSession } = useAuthSession();
  const [query, setQuery] = useState("");
  const [hasSearched, setHasSearched] = useState(false);
  const [results, setResults] = useState<Book[]>([]);
  const [library, setLibrary] = useState<Book[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [showAuthAfterSignup, setShowAuthAfterSignup] = useState(false);
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);
  const [wikidataDetails, setWikidataDetails] =
    useState<WikidataBookDetails | null>(null);
  const [wikipediaSummary, setWikipediaSummary] =
    useState<WikipediaSummary | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState("");
  const [savingBook, setSavingBook] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [customShelves, setCustomShelves] = useState<CustomShelf[]>([]);
  const [shelvesLoading, setShelvesLoading] = useState(true);
  const [assigningBookId, setAssigningBookId] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState("");
  const [enrichingLibrary, setEnrichingLibrary] = useState(false);
  const [enrichmentProgress, setEnrichmentProgress] = useState<{ completed: number; total: number; failed: number } | null>(null);
  const pendingAvatarUpload = useRef(false);
  const returnToProfile = useRef(false);

  useEffect(() => {
    if (!session?.user.id) return;
    let active = true;
    setLibrary([]);
    setLibraryLoading(true);
    void loadUserLibrary(session.user.id)
      .then((books) => {
        if (active) setLibrary(books);
      })
      .catch((error: unknown) => {
        if (active) {
          const detail = error instanceof Error ? ` ${error.message}` : "";
          setMessage(
            `Could not load your saved books. Check that the book-library SQL was run in Supabase.${detail}`,
          );
        }
      })
      .finally(() => {
        if (active) setLibraryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [session?.user.id]);

  useEffect(() => {
    if (!session?.user.id) return;
    let active = true;
    setShelvesLoading(true);
    void loadCustomShelves(session.user.id)
      .then((shelves) => { if (active) setCustomShelves(shelves); })
      .catch((error: unknown) => {
        if (active) setProfileNotice(`Could not load custom shelves. Run the latest profile-shelves SQL in Supabase. ${error instanceof Error ? error.message : ""}`);
      })
      .finally(() => { if (active) setShelvesLoading(false); });
    return () => { active = false; };
  }, [session?.user.id]);

  async function refreshCustomShelves() {
    if (!session) return;
    setCustomShelves(await loadCustomShelves(session.user.id));
  }

  async function handleEnrichLibrary() {
    if (!session || enrichingLibrary) return;
    const pendingBooks = library.filter((book) => !book.metadataUpdatedAt).slice(0, 20);
    if (!pendingBooks.length) {
      setEnrichmentProgress({ completed: 0, total: 0, failed: 0 });
      return;
    }

    setEnrichingLibrary(true);
    setEnrichmentProgress({ completed: 0, total: pendingBooks.length, failed: 0 });
    let failed = 0;
    try {
      for (let index = 0; index < pendingBooks.length; index += 1) {
        const book = pendingBooks[index];
        try {
          const enrichedBook = await enrichSavedBook(session.user.id, book);
          setLibrary((current) => current.map((item) => item.id === book.id ? { ...item, ...enrichedBook } : item));
        } catch {
          failed += 1;
        }
        setEnrichmentProgress({ completed: index + 1, total: pendingBooks.length, failed });
        if (index < pendingBooks.length - 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 1100));
        }
      }
    } finally {
      setEnrichingLibrary(false);
    }
  }

  async function handleSaveProfile(name: string, bio: string, photo: File | null) {
    setSavingProfile(true);
    setProfileNotice("");
    try {
      await updateProfileInfo(name, bio);
      if (photo) await uploadProfilePhoto(session!.user.id, photo);
      setProfileNotice("Profile saved.");
    } catch (error) {
      setProfileNotice(error instanceof Error ? error.message : "Could not save your profile. Try again.");
      throw error;
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleUpdateStatus(bookId: string, status: ReadingStatus) {
    if (!session) return;
    const previous = library;
    setLibrary((current) => current.map((book) => book.id === bookId ? { ...book, status } : book));
    setProfileNotice("");
    try {
      await updateBookStatus(session.user.id, bookId, status);
    } catch (error) {
      setLibrary(previous);
      setProfileNotice(error instanceof Error ? error.message : "Could not update this book's shelf.");
      return;
    }
    try {
      await refreshCustomShelves();
    } catch (error) {
      setProfileNotice(`Book moved, but your custom shelves could not refresh. ${getErrorMessage(error)}`);
    }
  }

  async function handleUpdateRating(bookId: string, rating: number | null) {
    if (!session) return;
    const previousRating = library.find((book) => book.id === bookId)?.rating;
    setLibrary((current) => current.map((book) => book.id === bookId ? { ...book, rating: rating ?? undefined } : book));
    setProfileNotice('');
    try {
      await updateBookRating(session.user.id, bookId, rating);
    } catch (error) {
      setLibrary((current) => current.map((book) => book.id === bookId ? { ...book, rating: previousRating } : book));
      setProfileNotice(error instanceof Error ? error.message : 'Could not save your rating.');
    }
  }

  async function handleSaveBookReview(bookId: string, review: BookReview) {
    if (!session) return;
    const previousReview = library.find((book) => book.id === bookId)?.review;
    setLibrary((current) => current.map((book) => book.id === bookId ? { ...book, review } : book));
    setProfileNotice('');
    try {
      await saveBookReview(session.user.id, bookId, review);
    } catch (error) {
      setLibrary((current) => current.map((book) => book.id === bookId ? { ...book, review: previousReview } : book));
      setProfileNotice(getErrorMessage(error));
      throw error;
    }
  }

  async function handleCreateShelf(name: string, description: string) {
    if (!session) return;
    await createCustomShelf(session.user.id, name, description);
    await refreshCustomShelves();
  }

  async function handleDeleteShelf(shelfId: string) {
    if (!session) return;
    const removedBookIds = new Set(customShelves.find((shelf) => shelf.id === shelfId)?.books.map((book) => book.id) ?? []);
    try {
      await deleteCustomShelf(session.user.id, shelfId);
      setLibrary((current) => current.map((book) => removedBookIds.has(book.id) && book.status === 'custom' ? { ...book, status: 'want_to_read' } : book));
    } catch (error) {
      setProfileNotice(error instanceof Error ? error.message : "Could not delete this shelf.");
      return;
    }
    try {
      await refreshCustomShelves();
      setProfileNotice("Shelf deleted.");
    } catch (error) {
      setProfileNotice(`Shelf deleted, but the shelf list could not refresh. ${getErrorMessage(error)}`);
    }
  }

  async function handleAddBookToShelf(shelfId: string, bookId: string) {
    if (!session) return;
    const previousLibrary = library;
    setLibrary((current) => current.map((book) => book.id === bookId ? { ...book, status: 'custom' } : book));
    try {
      await addBookToCustomShelf(session.user.id, shelfId, bookId);
    } catch (error) {
      setLibrary(previousLibrary);
      setProfileNotice(`Could not move this book to the shelf. ${getErrorMessage(error)}`);
      return;
    }
    try {
      await refreshCustomShelves();
      setProfileNotice("Book added to your shelf.");
    } catch (error) {
      setProfileNotice(`Book saved to your shelf, but the shelf list could not refresh. ${getErrorMessage(error)}`);
    }
  }

  async function handleRemoveBookFromShelf(shelfId: string, bookId: string) {
    if (!session) return;
    const previousLibrary = library;
    setLibrary((current) => current.map((book) => book.id === bookId ? { ...book, status: 'want_to_read' } : book));
    try {
      await removeBookFromCustomShelf(session.user.id, shelfId, bookId);
    } catch (error) {
      setLibrary(previousLibrary);
      setProfileNotice(error instanceof Error ? error.message : "Could not remove this book from the shelf.");
      return;
    }
    try {
      await refreshCustomShelves();
      setProfileNotice("Book removed from your shelf.");
    } catch (error) {
      setProfileNotice(`Book removed, but the shelf list could not refresh. ${getErrorMessage(error)}`);
    }
  }

  useEffect(() => {
    if (!session?.user.email || pendingAvatarUpload.current) return;
    pendingAvatarUpload.current = true;
    let active = true;
    void uploadPendingAvatarFor(session.user)
      .then((uploaded) => {
        if (active && uploaded)
          setMessage("Your profile photo has been added.");
      })
      .catch(() => {
        if (active)
          setMessage(
            "Your account is ready, but your selected profile photo could not be uploaded.",
          );
      })
      .finally(() => {
        pendingAvatarUpload.current = false;
      });
    return () => {
      active = false;
    };
  }, [session?.user.id]);

  async function handleSelectBook(book: Book) {
    setSelectedBook(book);
    setWikidataDetails(book.wikidata ?? null);
    setWikipediaSummary(null);
    setDetailsError("");
    setMessage("");

    setDetailsLoading(true);
    try {
      let details = book.wikidata ?? null;
      if (!details?.wikipediaTitle) {
        try {
          details = (await findWikidataDetails(book)) ?? details;
        } catch {
          // Wikipedia title search below can still provide an overview if Wikidata is unavailable.
        }
      }
      setWikidataDetails(details);
      const wikipediaTitle =
        details?.wikipediaTitle ?? (await findWikipediaArticleTitle(book));
      if (wikipediaTitle) {
        setWikipediaSummary(await getWikipediaSummary(wikipediaTitle));
      }
    } catch (error) {
      setDetailsError(
        error instanceof Error
          ? error.message
          : "Could not load the book overview. Try again.",
      );
    } finally {
      setDetailsLoading(false);
    }
  }

  async function handleAddBook(book: Book, details: WikidataBookDetails) {
    if (!session || library.some((savedBook) => savedBook.id === book.id))
      return;
    setSavingBook(true);
    setLibrary((current) =>
      current.some((savedBook) => savedBook.id === book.id)
        ? current
        : [...current, { ...book, wikidata: details }],
    );
    setMessage("");
    try {
      await addBookToLibrary(session.user.id, book, details, undefined, wikipediaSummary ?? undefined);
    } catch (error) {
      setLibrary((current) =>
        current.filter((savedBook) => savedBook.id !== book.id),
      );
      setMessage(
        error instanceof Error
          ? `Could not save this book. ${error.message}`
          : "Could not save this book. Try again.",
      );
    } finally {
      setSavingBook(false);
    }
  }

  async function getBookMetadata(book: Book): Promise<WikidataBookDetails | undefined> {
    if (book.wikidata) return book.wikidata;
    try {
      return (await findWikidataDetails(book)) ?? undefined;
    } catch {
      return undefined;
    }
  }

  async function getBookEnrichment(book: Book): Promise<{ details?: WikidataBookDetails; summary?: WikipediaSummary }> {
    const details = await getBookMetadata(book);
    try {
      const articleTitle = details?.wikipediaTitle ?? await findWikipediaArticleTitle(book);
      const summary = articleTitle ? await getWikipediaSummary(articleTitle) : null;
      return { details, summary: summary ?? undefined };
    } catch {
      return { details };
    }
  }

  async function handleAssignSearchBook(
    book: Book,
    target: { type: "status"; status: ReadingStatus } | { type: "custom"; shelfId: string },
  ) {
    if (!session || assigningBookId) return;
    setAssigningBookId(book.id);
    setMessage("");
    const previousLibrary = library;
    const existing = library.find((savedBook) => savedBook.id === book.id);
    let librarySaved = Boolean(existing);
    let currentStep = "saving the book";
    try {
      if (target.type === "status") {
        const updatedBook = { ...book, status: target.status };
        setLibrary((current) => existing
          ? current.map((item) => item.id === book.id ? { ...item, status: target.status } : item)
          : [...current, updatedBook]);
        if (existing) {
          currentStep = "changing the book's reading shelf";
          await updateBookStatus(session.user.id, book.id, target.status);
        } else {
          currentStep = "saving the book to your library";
          const { details, summary } = await getBookEnrichment(book);
          const enrichedBook = { ...book, wikidata: details };
          setLibrary((current) => current.map((item) => item.id === book.id ? { ...item, wikidata: details } : item));
          await addBookToLibrary(session.user.id, enrichedBook, details, target.status, summary);
        }
        try {
          await refreshCustomShelves();
        } catch (error) {
          setMessage(`The book was moved, but the profile could not refresh. ${getErrorMessage(error)}`);
          return;
        }
        const statusLabel = target.status === "want_to_read" ? "Want to read" : target.status === "reading" ? "Currently reading" : target.status === "read" ? "Read" : "Did not finish";
        setMessage(`“${book.title}” added to ${statusLabel}.`);
      } else {
        if (!existing) {
          setLibrary((current) => [...current, { ...book, status: "want_to_read" }]);
          try {
            currentStep = "saving the book to your library";
            const { details, summary } = await getBookEnrichment(book);
            const enrichedBook = { ...book, wikidata: details };
            setLibrary((current) => current.map((item) => item.id === book.id ? { ...item, wikidata: details } : item));
            await addBookToLibrary(session.user.id, enrichedBook, details, "want_to_read", summary);
            librarySaved = true;
          } catch (error) {
            setLibrary(previousLibrary);
            throw error;
          }
        }
        currentStep = "adding the book to your custom shelf";
        await addBookToCustomShelf(session.user.id, target.shelfId, book.id);
        setLibrary((current) => current.map((item) => item.id === book.id ? { ...item, status: 'custom' } : item));
        currentStep = "refreshing your profile shelves";
        try {
          await refreshCustomShelves();
        } catch (error) {
          setMessage(`The book was saved to the shelf, but the profile could not refresh. ${getErrorMessage(error)}`);
          return;
        }
        const shelfName = customShelves.find((shelf) => shelf.id === target.shelfId)?.name ?? "your custom shelf";
        setMessage(`“${book.title}” added to ${shelfName}.`);
      }
    } catch (error) {
      if (target.type === "status" || !librarySaved) {
        setLibrary(previousLibrary);
      }
      setMessage(`Could not complete ${currentStep}. ${getErrorMessage(error)}`);
    } finally {
      setAssigningBookId(null);
    }
  }

  async function handleRemoveBook(bookId: string) {
    if (!session) return;
    const previousLibrary = library;
    setLibrary((current) => current.filter((book) => book.id !== bookId));
    setMessage("");
    try {
      await removeBookFromLibrary(session.user.id, bookId);
      await refreshCustomShelves();
    } catch (error) {
      setLibrary(previousLibrary);
      setProfileNotice(error instanceof Error ? error.message : "Could not remove this book. Try again.");
      setMessage(
        error instanceof Error
          ? `Could not remove this book. ${error.message}`
          : "Could not remove this book. Try again.",
      );
    }
  }

  async function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const searchTerm = query.trim();
    if (!searchTerm) {
      setMessage("Enter a title or author to search.");
      return;
    }

    setHasSearched(true);
    setLoading(true);
    setMessage("");
    setResults([]);
    try {
      const { books, resultCount } = await searchGoogleBooks(searchTerm);
      setResults(books);
      if (!books.length) {
        setMessage(
          resultCount
            ? "No complete individual books matched your search."
            : "No books found. Try another search.",
        );
      }
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Search failed. Check your connection and API key, then try again.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleEmailAuth(
    fullName: string,
    email: string,
    password: string,
    createAccount: boolean,
    photo: File | null,
  ) {
    setMessage("");
    if (createAccount) setShowAuthAfterSignup(true);
    setLoading(true);
    try {
      const result = await authenticateWithEmail(
        fullName,
        email,
        password,
        createAccount,
        photo,
      );
      if (result.error) {
        if (createAccount) setShowAuthAfterSignup(false);
        setMessage(result.error.message);
      } else if (createAccount) {
        return {
          accountCreated: true as const,
          emailConfirmationRequired: result.needsEmailConfirmation,
          email,
          photoMessage: result.photoMessage,
        };
      } else {
        setShowAuthAfterSignup(false);
      }
    } catch {
      if (createAccount) setShowAuthAfterSignup(false);
      setMessage(
        "Could not complete sign-in. Check your connection and try again.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleAuth() {
    setMessage("");
    try {
      const { error } = await authenticateWithGoogle();
      if (error) setMessage(error.message);
    } catch {
      setMessage("Could not complete Google sign-in. Try again.");
    }
  }

  function handleGoHome(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    returnToProfile.current = false;
    setShowProfile(false);
    setSelectedBook(null);
    setQuery("");
    setResults([]);
    setHasSearched(false);
    setMessage("");
    setProfileNotice("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  if (checkingSession) {
    return (
      <main className="centered">
        <span className="spinner" aria-label="Loading" />
      </main>
    );
  }

  if (!session || showAuthAfterSignup) {
    return (
      <AuthView
        onSubmit={handleEmailAuth}
        onGoogle={handleGoogleAuth}
        message={message}
        busy={loading}
      />
    );
  }

  return (
    <main className="page-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Blue Ribbon home" onClick={handleGoHome}>
          <span className="brand-mark">
            <img src="/blue-ribbon-mark.png" alt="" />
          </span>{" "}
          Blue Ribbon
        </a>
        <div className="account-actions">
          <button className="profile-trigger" type="button" aria-label="Open your profile and reading shelves" onClick={() => { returnToProfile.current = false; setProfileNotice(""); setShowProfile(true); }}>
            <ProfileBadge profile={getUserProfile(session.user)} />
          </button>
          <button
            className="text-button"
            onClick={() => void supabase?.auth.signOut()}
          >
            Sign out
          </button>
        </div>
      </header>

      {showProfile ? (
        <ProfilePage
          userId={session.user.id}
          profile={getUserProfile(session.user)}
          books={library}
          shelves={customShelves}
          loading={libraryLoading}
          savingProfile={savingProfile}
          notice={profileNotice}
          enrichingLibrary={enrichingLibrary}
          enrichmentProgress={enrichmentProgress}
          onEnrichLibrary={() => void handleEnrichLibrary()}
          onSaveProfile={handleSaveProfile}
          onUpdateStatus={(id, status) => void handleUpdateStatus(id, status)}
          onUpdateRating={(id, rating) => void handleUpdateRating(id, rating)}
          onSaveReview={handleSaveBookReview}
          onOpenBook={(book) => { returnToProfile.current = true; setShowProfile(false); void handleSelectBook(book); }}
          onRemoveBook={(id) => void handleRemoveBook(id)}
          onCreateShelf={handleCreateShelf}
          onDeleteShelf={(id) => void handleDeleteShelf(id)}
          onAddBookToShelf={(shelfId, bookId) => void handleAddBookToShelf(shelfId, bookId)}
          onRemoveBookFromShelf={(shelfId, bookId) => void handleRemoveBookFromShelf(shelfId, bookId)}
          onBack={() => setShowProfile(false)}
        />
      ) : selectedBook ? (
        <BookOverview
          book={selectedBook}
          readingShelf={(() => {
            const status = library.find((book) => book.id === selectedBook.id)?.status;
            return status && status !== 'custom' ? status : null;
          })()}
          customShelves={customShelves.filter((shelf) => shelf.books.some((book) => book.id === selectedBook.id)).map((shelf) => shelf.name)}
          details={wikidataDetails}
          wikipediaSummary={wikipediaSummary}
          loading={detailsLoading}
          saved={library.some((book) => book.id === selectedBook.id)}
          saving={savingBook || libraryLoading}
          error={detailsError || message}
          onBack={() => {
            setSelectedBook(null);
            setWikidataDetails(null);
            setWikipediaSummary(null);
            setDetailsError("");
            setMessage("");
            if (returnToProfile.current) {
              returnToProfile.current = false;
              setShowProfile(true);
            }
          }}
          onSave={() =>
            wikidataDetails && void handleAddBook(selectedBook, wikidataDetails)
          }
        />
      ) : (
        <>
          <section className={`intro home-hero${hasSearched ? " is-compact" : ""}`} id="top">
            <div className="home-hero-copy">
              <p className="eyebrow"><span>BLUE RIBBON READING CLUB</span><span>VOL. 01 · BOOKS</span></p>
              <h1>Find your next <em>favorite.</em></h1>
              <p className="subtitle">
                A little corner for keeping the books you love—and finding the ones you haven’t met yet.
              </p>
              <BookSearchForm
                query={query}
                loading={loading}
                onQueryChange={setQuery}
                onSearch={handleSearch}
              />
              {message && (
                <p className="notice" role="status">
                  {message}
                </p>
              )}
              <p className="hero-footnote"><span aria-hidden="true">↗</span> Start with a title, an author, or a hunch.</p>
            </div>
            <aside className="hero-note" aria-hidden="true">
              <span className="hero-note-kicker">A NOTE TO READERS</span>
              <span className="hero-note-mark"><img src="/blue-ribbon-mark.png" alt="" /></span>
              <p className="hero-note-script">There’s a book<br />for that feeling.</p>
              <span className="hero-note-rule" />
              <span className="hero-note-small">keep looking · keep reading</span>
              <span className="hero-note-number">01</span>
            </aside>
          </section>

          <Recommendations
            userId={session.user.id}
            books={library}
            libraryLoading={libraryLoading}
            onOpenBook={(book) => void handleSelectBook(book)}
            onAddToWantToRead={(book) => handleAssignSearchBook(book, { type: 'status', status: 'want_to_read' })}
          />

          {results.length > 0 && (
            <BookSection
              title="Search results"
              books={results}
              library={library}
              customShelves={customShelves}
              onAssignToShelf={handleAssignSearchBook}
              assigningBookId={assigningBookId}
              onSelect={(book) => void handleSelectBook(book)}
              disableActions={libraryLoading || shelvesLoading}
            />
          )}
        </>
      )}
      <footer className="footer">Your library is saved to your account.</footer>
    </main>
  );
}
