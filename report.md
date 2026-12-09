# Blue Ribbon Final Project Report

## Project summary

Blue Ribbon is a responsive book-discovery and reading-tracker website. It helps readers search for books, organize a personal library, review what they liked, and receive recommendations based primarily on synopsis similarity and secondarily on their personal preferences.

## Links

- GitHub repository: [LukeChamberlain/mobile_library](https://github.com/LukeChamberlain/mobile_library)
- Class-channel post: [Project post in class teams channel](https://teams.cloud.microsoft/l/message/19:b7a9fa30a7b445a086318d36000bc4af@thread.tacv2/1796833857759?tenantId=c6fc6e9b-51fb-48a8-b779-9ee564b40413&groupId=a934451f-d246-405c-b387-774fdd5b47c2&parentMessageId=1796833857759&teamName=CS%20452%20(Fall%202026)%20001&channelName=Report%20-%20Final%20Project&createdTime=1796833857759)
- Sharing decision: yes, share

## Diagrams

### Data model

The diagram shows the main data stored by the current application. Supabase Auth owns account records. The other entities are stored in Supabase Postgres.

```mermaid
erDiagram
    AUTH_USER ||--o{ USER_BOOK : saves
    BOOK ||--o{ USER_BOOK : appears_in
    AUTH_USER ||--o{ BOOK_SHELF : creates
    BOOK_SHELF ||--o{ BOOK_SHELF_BOOK : contains
    BOOK ||--o{ BOOK_SHELF_BOOK : appears_on
    BOOK ||--o{ BOOK_SOURCE_RECORD : described_by
    BOOK ||--o{ BOOK_TAG_ASSIGNMENT : has
    BOOK_TAG ||--o{ BOOK_TAG_ASSIGNMENT : classifies
    BOOK ||--o| BOOK_DESCRIPTION_EMBEDDING : represented_by

    AUTH_USER {
        uuid id PK
        text email
        jsonb user_metadata
    }

    BOOK {
        text google_books_id PK
        text title
        text_array authors
        text synopsis
        text synopsis_source
        text synopsis_hash
        text cover_url
        text_array categories
        text_array openlibrary_subjects
        text isbn_10
        text isbn_13
        integer page_count
        text publication_date
    }

    USER_BOOK {
        uuid user_id PK, FK
        text google_books_id PK, FK
        text status
        smallint rating
        text_array liked_themes
        text_array disliked_themes
        text_array liked_aspects
        text_array disliked_aspects
        text author_preference
        text review_text
        timestamptz added_at
    }

    BOOK_SHELF {
        uuid id PK
        uuid user_id FK
        text name
        text description
    }

    BOOK_SHELF_BOOK {
        uuid shelf_id PK, FK
        uuid user_id FK
        text google_books_id PK, FK
    }

    BOOK_SOURCE_RECORD {
        text google_books_id PK, FK
        text source_name
        text external_id
        text source_url
        jsonb payload
    }

    BOOK_TAG {
        uuid id PK
        text tag_type
        text name
    }

    BOOK_TAG_ASSIGNMENT {
        uuid id PK
        text google_books_id FK
        uuid book_tag_id FK
        text source_name
        numeric confidence
    }

    BOOK_DESCRIPTION_EMBEDDING {
        text google_books_id PK, FK
        text model_name
        text description_hash
        vector embedding
    }
```

`USER_BOOK` stores information that belongs to one reader's experience, such as a rating, reading status, and review feedback. `BOOK` stores shared catalog data so the same book does not need to be duplicated for every user. A synopsis hash connects each vector to the exact synopsis used to create it.

### System design

```mermaid
flowchart LR
    Reader((Reader)) --> Web[Blue Ribbon website\nReact + TypeScript + Vite]
    Web <-->|Email or Google session| Auth[Supabase Auth]
    Web -->|Search title or author| Google[Google Books API]
    Web -->|Read and save catalog/library data| DB[(Supabase Postgres)]
    Web -->|Structured book lookup| Wiki[Wikidata API]
    Web -->|Edition metadata and subjects| Open[Open Library API]
    DB -->|Current synopsis vectors| Vec[pgvector]
    Web -->|Request embedding| Embed[Supabase Edge Function\nembed-books]
    Embed -->|Create and store vectors| Vec
    Cron[Supabase cron + pg_net] -->|Retry missing or stale vectors| Embed
    Vec -->|Cosine similarity| Recs[Recommendations and similar books]
    Recs --> Web
```

The browser searches Google Books and the local catalog in parallel. When a book is saved, confirmed Google Books synopsis data is stored in the catalog. The Edge Function embeds that synopsis with `Supabase/gte-small`. pgvector compares the resulting vector with other current synopsis vectors. Ratings, authors, genres, themes, and review choices provide additional ranking signals.

### User flow

```mermaid
flowchart LR
    Search[Search for a book] --> Results[Review individual results]
    Results --> Overview[Open book overview]
    Overview --> Save[Save to library or shelf]
    Save --> Track[Set reading status and rating]
    Track --> Feedback[Record liked and disliked themes or aspects]
    Feedback --> Recs[See personalized recommendations on the home page]
```

## Daily goals through the December 16, 2026 deadline

| Date        | Goal                                                                     |
| ----------- | ------------------------------------------------------------------------ |
| Wed, Nov 18 | Define the project scope, MVP, and initial system and data diagrams.     |
| Thu, Nov 19 | Review the app flow and list gaps in the MVP.                            |
| Fri, Nov 20 | Confirm the Supabase schema and apply the book-library migrations.       |
| Sat, Nov 21 | Test searches and record incomplete results or metadata matches.         |
| Sun, Nov 22 | Review notes and adjust the remaining work to the course schedule.       |
| Mon, Nov 23 | Improve the search-to-overview flow and back navigation.                 |
| Tue, Nov 24 | Improve loading, no-match, and error states.                             |
| Wed, Nov 25 | Verify saving, loading, and removing books for signed-in users.          |
| Thu, Nov 26 | Finalize reading status and rating behavior.                             |
| Fri, Nov 27 | Add and refine rating controls.                                          |
| Sat, Nov 28 | Sketch preference questions about themes, genre, difficulty, and length. |
| Sun, Nov 29 | Decide which preference answers should affect recommendations.           |
| Mon, Nov 30 | Add structured review feedback to the database.                          |
| Tue, Dec 1  | Build an explainable rule-based recommendation baseline.                 |
| Wed, Dec 2  | Implement recommendations from saved books and feedback.                 |
| Thu, Dec 3  | Add explanations for recommendation matches.                             |
| Fri, Dec 4  | Test recommendations with different reader profiles.                     |
| Sat, Dec 5  | Review available metadata and matching signals.                          |
| Sun, Dec 6  | Review open issues and keep the scope realistic.                         |
| Mon, Dec 7  | Verify synopsis-based vector search and stale-vector handling.           |
| Tue, Dec 8  | Test ISBN imports and background embedding retries.                      |
| Wed, Dec 9  | Compare vector recommendations with the rule-based signals.              |
| Thu, Dec 10 | Verify account ownership and Row Level Security rules.                   |
| Fri, Dec 11 | Run an end-to-end test with a fresh account.                             |
| Sat, Dec 12 | Record the project demo video or GIF.                                    |
| Sun, Dec 13 | Fix issues found during the demo test.                                   |
| Mon, Dec 14 | Finalize the report, diagrams, and project screenshots.                  |
| Tue, Dec 15 | Push the final project to GitHub and publish the class-channel post.     |
| Wed, Dec 16 | Submit the final report and confirm the sharing decision.                |

## Demo video or GIF

[Watch the Blue Ribbon demo](https://youtu.be/Cz4Ds2TPFQ0)

## What I learned

1. This was my first time using AI to help me make an app fully from start to finish. I have obviously used AI to write certain functions or to help debug but I have never asked it to the majority of the heavy lifting as was done in this project. I initally thought that it would be very easy and I would give it a prompt and it would write the whole thing. Through this project I learned that I still need to know the whole database structure and the product of AI will turn out better when I give it more strict guidance and instructions.
2. I learned a lot about the most effective ways to store data. My application works by calling google's book API and from that I can get the IBSN and other and I use that to collect information from wikidata, open library and I used to get information from wikipedia but I changed that becuase it wasn't as accurate as I wanted. I record that information into the database in order to make an effective vector embedding.
3. I learned how embeddings work better and how to make an effective vector search my application currently compares the meanings of the synompsis instead of just key words in theory giving the user better recommendations then just matching key words. I also adjust the recommendations based on what the user put for how much they liked/disliked Favorite authors, Genres, Liked themes, Disliked themes, Liked and disliked story aspects, Author preferences.

## Does the project integrate with AI?

Yes. Blue Ribbon uses Supabase AI to create 384-value embeddings from confirmed book synopses. pgvector compares those embeddings with cosine similarity to find books with related stories. Reader feedback remains a separate ranking signal.

## How I used AI to build the project

I used AI to help implement database migrations, React components, Supabase queries, authentication flows, API integrations, vector search, error handling, and debugging. I chose the product direction, defined the recommendation signals, reviewed the generated code, tested the application, and refined the design.

## Why this project is interesting to me

I enjoy reading and finding books that match a specific feeling or interest. Many recommendation systems rely heavily on popularity or broad genre labels, which can produce suggestions that do not fit a reader's actual preferences. Blue Ribbon interests me because it compares book content and combines that comparison with the reader's own ratings, themes, authors, and review feedback.

## Failover, scaling, performance, authentication, and concurrency

- **Failover:** Search can use the local catalog when Google Books is unavailable. If vector search fails, the app falls back to metadata and reader-preference matching. Embedding failures do not prevent books from being saved and are retried in the background.
- **Scaling:** The shared catalog prevents duplicate book records for different users. Batch imports, a vector similarity index, and background processing support a growing catalog.
- **Performance:** Local and external searches run in parallel. Results are limited, embeddings are stored and reused, and vector searches return only the closest matches.
- **Authentication:** Supabase Auth supports email/password and Google login. Row Level Security protects user libraries, ratings, reviews, and shelves.
- **Concurrency:** Unique keys and upserts prevent duplicate library records. Synopsis hashes prevent stale embeddings from replacing newer ones. Background jobs claim work safely so multiple jobs do not process the same book simultaneously.
