export type Book = {
  id: string;
  title: string;
  authors: string[];
  status?: BookShelfStatus;
  rating?: number;
  review?: BookReview;
  description?: string;
  synopsisSource?: string;
  thumbnail?: string;
  categories?: string[];
  wikidata?: WikidataBookDetails;
  googleBooks?: GoogleBookMetadata;
  metadataUpdatedAt?: string;
};

export type BookReview = {
  likedThemes: string[];
  dislikedThemes: string[];
  likedAspects: string[];
  dislikedAspects: string[];
  authorPreference: 'yes' | 'no' | 'maybe' | null;
  note?: string;
};

export type GoogleBookMetadata = {
  subtitle?: string;
  publisher?: string;
  publishedDate?: string;
  pageCount?: number;
  categories: string[];
  language?: string;
  printType?: string;
  averageRating?: number;
  ratingsCount?: number;
  industryIdentifiers: Array<{ type: string; identifier: string }>;
  previewLink?: string;
  infoLink?: string;
  canonicalVolumeLink?: string;
  rawVolumeInfo?: Record<string, unknown>;
};

export type ReadingStatus = 'want_to_read' | 'reading' | 'read' | 'did_not_finish';
export type BookShelfStatus = ReadingStatus | 'custom';

export type WikidataBookDetails = {
  id: string;
  title: string;
  description?: string;
  authors: string[];
  genres: string[];
  publicationDate?: string;
  entityUrl: string;
  wikipediaTitle?: string;
};

export type GoogleBooksResponse = {
  totalItems?: number;
  items?: Array<{
    id: string;
    volumeInfo?: {
      title?: string;
      subtitle?: string;
      authors?: string[];
      publisher?: string;
      publishedDate?: string;
      description?: string;
      pageCount?: number;
      imageLinks?: { thumbnail?: string; smallThumbnail?: string };
      categories?: string[];
      language?: string;
      printType?: string;
      averageRating?: number;
      ratingsCount?: number;
      industryIdentifiers?: Array<{ type?: string; identifier?: string }>;
      previewLink?: string;
      infoLink?: string;
      canonicalVolumeLink?: string;
      seriesInfo?: {
        bookDisplayNumber?: string;
        volumeSeries?: Array<{
          seriesBookType?: string;
          seriesId?: string;
          orderNumber?: number;
        }>;
      };
    };
  }>;
};
