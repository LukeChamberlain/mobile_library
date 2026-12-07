import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { AuthView } from "./features/auth/AuthView";
import { BookOverview } from "./features/books/BookOverview";
import { BookSearchForm } from "./features/books/BookSearchForm";
import { BookSection } from "./features/books/BookSection";
import { EntryQuiz, type EntryQuizAnswer } from "./features/onboarding/EntryQuiz";
import { ProfileBadge } from "./features/profile/ProfileBadge";
import { ProfilePage } from "./features/profile/ProfilePage";
import { Recommendations } from "./features/profile/Recommendations";
import { useAuthSession } from "./hooks/useAuthSession";
import { supabase } from "./lib/supabase";
import { authenticateWithEmail, authenticateWithGoogle } from "./services/auth";
import { searchBooks, type SearchGroup } from "./services/bookSearch";
import {
  addBookToLibrary,
  enrichSavedBook,
  isIsbnImportAdmin,
  loadUserLibrary,
  removeBookFromLibrary,
  saveBookReview,
  updateBookRating,
  updateBookStatus,
} from "./services/library";
import { completeEntryQuiz, getUserProfile, updateProfileInfo, uploadPendingAvatarFor, uploadProfilePhoto } from "./services/profile";
import {
  addBookToCustomShelf,
  createCustomShelf,
  deleteCustomShelf,
  loadCustomShelves,
  removeBookFromCustomShelf,
  type CustomShelf,
} from "./services/shelves";
import type { Book, BookReview, ReadingStatus } from "./types/book";

type BrowserViewState = {
  blueRibbonApp: true;
  view: "home" | "profile" | "overview";
  book?: Book;
};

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
  const [results, setResults] = useState<SearchGroup[]>([]);
  const searchRequest = useRef(0);
  const [library, setLibrary] = useState<Book[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [showAuthAfterSignup, setShowAuthAfterSignup] = useState(false);
  const [entryQuizComplete, setEntryQuizComplete] = useState(false);
  const [savingEntryQuiz, setSavingEntryQuiz] = useState(false);
  const [canImportIsbns, setCanImportIsbns] = useState(false);
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);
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
  const browserHistoryReady = useRef(false);

  function setHomeView(clearSearch = false) {
    returnToProfile.current = false;
    setShowProfile(false);
    setSelectedBook(null);
    if (clearSearch) {
      setQuery("");
      setResults([]);
      searchRequest.current++;
      setLoading(false);
      setHasSearched(false);
    }
    setMessage("");
    setProfileNotice("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function pushBrowserView(view: BrowserViewState["view"], book?: Book) {
    if (!browserHistoryReady.current) return;
    const current = window.history.state as Partial<BrowserViewState> | null;
    if (current?.blueRibbonApp && current.view === view && (!book || current.book?.id === book.id)) return;
    window.history.pushState({ blueRibbonApp: true, view, ...(book ? { book } : {}) } satisfies BrowserViewState, "", window.location.href);
  }

  function goBackInApp() {
    const current = window.history.state as Partial<BrowserViewState> | null;
    if (current?.blueRibbonApp) window.history.back();
    else setHomeView();
  }

  useEffect(() => {
    const current = window.history.state as Partial<BrowserViewState> | null;
    if (!current?.blueRibbonApp) {
      window.history.replaceState({ blueRibbonApp: true, view: "home" } satisfies BrowserViewState, "", window.location.href);
    }
    browserHistoryReady.current = true;

    function handlePopState(event: PopStateEvent) {
      const state = event.state as Partial<BrowserViewState> | null;
      if (!state?.blueRibbonApp) return;
      if (state.view === "home") {
        setHomeView();
        return;
      }
      if (state.view === "profile") {
        returnToProfile.current = false;
        setSelectedBook(null);
        setShowProfile(true);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      if (state.view === "overview" && state.book) {
        returnToProfile.current = false;
        setShowProfile(false);
        void handleSelectBook(state.book, true);
      }
    }

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    setEntryQuizComplete(Boolean(session?.user.user_metadata?.blue_ribbon_entry_quiz_complete));
  }, [session?.user.id]);

  useEffect(() => {
    if (!session?.user.id) {
      setCanImportIsbns(false);
      return;
    }
    let active = true;
    void isIsbnImportAdmin().then((allowed) => {
      if (active) setCanImportIsbns(allowed);
    });
    return () => { active = false; };
  }, [session?.user.id]);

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

  async function handleEntryQuizComplete(answers: EntryQuizAnswer[]) {
    if (!session || savingEntryQuiz) return;
    setSavingEntryQuiz(true);
    try {
      for (const answer of answers) {
        const existing = library.find((book) => book.id === answer.book.id);
        if (existing) {
          await updateBookStatus(session.user.id, answer.book.id, 'read');
        } else {
          await addBookToLibrary(session.user.id, answer.book, 'read');
        }
        await updateBookRating(session.user.id, answer.book.id, 5);
        await saveBookReview(session.user.id, answer.book.id, answer.review);
      }
      setLibrary(await loadUserLibrary(session.user.id));
      await completeEntryQuiz();
      setEntryQuizComplete(true);
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : 'Could not save your favorite books. Try again.');
    } finally {
      setSavingEntryQuiz(false);
    }
  }

  async function handleSkipEntryQuiz() {
    await completeEntryQuiz();
    setEntryQuizComplete(true);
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

  async function handleSelectBook(book: Book, fromBrowserHistory = false) {
    if (!fromBrowserHistory) pushBrowserView("overview", book);
    setSelectedBook(book);
    setMessage("");
  }

  async function handleAddBook(book: Book) {
    if (!session || library.some((savedBook) => savedBook.id === book.id))
      return;
    setSavingBook(true);
    setLibrary((current) =>
      current.some((savedBook) => savedBook.id === book.id)
        ? current
        : [...current, book],
    );
    setMessage("");
    try {
      await addBookToLibrary(session.user.id, book);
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

  async function handleAssignSearchBook(
    book: Book,
    target: { type: "status"; status: ReadingStatus } | { type: "custom"; shelfId: string },
    throwOnError = false,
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
          await addBookToLibrary(session.user.id, book, target.status);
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
            await addBookToLibrary(session.user.id, book, "want_to_read");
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
      if (throwOnError) throw error;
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

    const request = ++searchRequest.current;
    setHasSearched(true);
    setLoading(true);
    setMessage("");
    setResults([]);
    try {
      const { groups, notice } = await searchBooks(searchTerm);
      if (request !== searchRequest.current) return;
      setResults(groups);
      setMessage(notice);
    } catch (error) {
      if (request !== searchRequest.current) return;
      setMessage(
        error instanceof Error
          ? error.message
          : "Search failed. Check your connection and API key, then try again.",
      );
    } finally {
      if (request === searchRequest.current) setLoading(false);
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
    pushBrowserView("home");
    setHomeView(true);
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

  if (!entryQuizComplete) {
    return <EntryQuiz busy={savingEntryQuiz} onComplete={handleEntryQuizComplete} onSkip={handleSkipEntryQuiz} />;
  }

  return (
    <main className="page-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Blue Ribbon home" onClick={handleGoHome}>
          <span className="brand-mark">
            <img src={`${import.meta.env.BASE_URL}blue-ribbon-mark.png`} alt="" />
          </span>{" "}
          Blue Ribbon
        </a>
        <div className="account-actions">
          <button className="profile-trigger" type="button" aria-label="Open your profile and reading shelves" onClick={() => { pushBrowserView("profile"); returnToProfile.current = false; setProfileNotice(""); setShowProfile(true); }}>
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
          canImportIsbns={canImportIsbns}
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
          onBack={goBackInApp}
        />
      ) : selectedBook ? (
        <BookOverview
          book={selectedBook}
          readingShelf={(() => {
            const status = library.find((book) => book.id === selectedBook.id)?.status;
            return status && status !== 'custom' ? status : null;
          })()}
          customShelves={customShelves.filter((shelf) => shelf.books.some((book) => book.id === selectedBook.id)).map((shelf) => shelf.name)}
          saved={library.some((book) => book.id === selectedBook.id)}
          saving={savingBook || libraryLoading}
          error={message}
          onBack={() => {
            goBackInApp();
          }}
          onSave={() =>
            void handleAddBook(selectedBook)
          }
        />
      ) : (
        <>
          <section className={`intro home-hero${hasSearched ? " is-compact" : ""}`} id="top">
            <div className="home-hero-copy">
              <h1>Find your next <em>favorite.</em></h1>
              <p className="subtitle">
                Search by title or author.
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
            </div>
          </section>

          {results.map(group => (
            <BookSection
              key={group.title}
              title={group.title}
              books={group.books}
              library={library}
              customShelves={customShelves}
              onAssignToShelf={handleAssignSearchBook}
              assigningBookId={assigningBookId}
              onSelect={(book) => void handleSelectBook(book)}
              disableActions={libraryLoading || shelvesLoading}
            />
          ))}

          <Recommendations
            userId={session.user.id}
            books={library}
            libraryLoading={libraryLoading}
            onOpenBook={(book) => void handleSelectBook(book)}
            customShelves={customShelves}
            assigningBookId={assigningBookId}
            onAssignToShelf={handleAssignSearchBook}
            onSaveReview={handleSaveBookReview}
          />
        </>
      )}
      <footer className="footer">Your library is saved to your account.</footer>
    </main>
  );
}
