# Vector Storage Specification

## Purpose

Defines how the retrieval-augmented generation (RAG) store keeps public travel-guide fragments and users' private document fragments: how they are written, searched, isolated per user, expired, deleted and preserved when the store changes.

## Requirements

### Requirement: Uploaded documents are indexed for retrieval
When a user uploads a valid document, the system SHALL store every extracted fragment with its embedding in the RAG store and mark the document as ready. The upload SHALL succeed without depending on Chroma Cloud.

#### Scenario: Successful upload
- **WHEN** an authenticated user uploads a `.md` file with readable text
- **THEN** the upload responds with success, the document is listed as ready, and the number of stored fragments equals its chunk count

#### Scenario: Chroma Cloud is unavailable
- **WHEN** Chroma Cloud rejects writes or is unreachable and a user uploads a valid document
- **THEN** the upload still succeeds

### Requirement: Document indexing is all or nothing
If any step fails after the document record is created, the system SHALL leave no fragments of that document in the RAG store and SHALL mark the document as failed.

#### Scenario: Failure while storing fragments
- **WHEN** storing the fragments of an uploaded document fails part way
- **THEN** no fragment of that document remains stored and the document is listed with status error

### Requirement: Private fragment text is encrypted at rest
The text of private document fragments SHALL be stored encrypted with the user's derived key; plaintext SHALL NOT be stored or logged. Only fragments returned for the current query SHALL be decrypted.

#### Scenario: Stored text is not readable
- **WHEN** a document is uploaded and its stored fragments are read directly from the database
- **THEN** the stored text does not contain the original plaintext

### Requirement: Private retrieval is scoped to the owner
Searching private fragments SHALL return only fragments of documents owned by the requesting user.

#### Scenario: Another user's document is never returned
- **WHEN** user A has uploaded a Lisbon guide and user B requests a Lisbon itinerary
- **THEN** no fragment of user A's document is used for user B, and no source "Tu documento: ..." from user A appears

#### Scenario: Owner's document is used
- **WHEN** user A requests a Lisbon itinerary after uploading a relevant Lisbon document
- **THEN** the itinerary context includes fragments from that document with the source "Tu documento: <filename>"

### Requirement: Expired documents are not retrieved
Private retrieval SHALL ignore fragments of documents whose expiry date has passed, even if the cleanup job has not yet removed them.

#### Scenario: Expired but not yet cleaned up
- **WHEN** a document's expiry date is in the past and the cleanup job has not run
- **THEN** none of its fragments are returned for its owner's queries

### Requirement: Deleting a document removes its fragments
Deleting a document, by the user or by the expiry cleanup job, SHALL remove all of its stored fragments together with its record, leaving no orphan fragments.

#### Scenario: User deletes a document
- **WHEN** a user deletes one of their documents
- **THEN** the document is no longer listed and no fragments of it remain stored

#### Scenario: Cleanup removes an expired document
- **WHEN** the expiry cleanup job runs and finds an expired document
- **THEN** the document record and all of its fragments are removed

### Requirement: Public guides are searchable by similarity
The system SHALL search public guide fragments by cosine distance to the query embedding, keep only fragments within the configured maximum distance, drop exact duplicate texts and return at most the requested number of fragments with their source.

#### Scenario: Relevant guide fragment found
- **WHEN** a user requests an itinerary for Lisbon and the Lisbon guide has been ingested
- **THEN** guide fragments within the maximum distance are included with their source label

#### Scenario: No fragment within the threshold
- **WHEN** no guide fragment is within the maximum distance of the query
- **THEN** no guide fragment is returned

### Requirement: Guide ingestion is repeatable
Running the guide ingestion more than once SHALL NOT create duplicate guide fragments; a re-run SHALL update fragments with the same identifier.

#### Scenario: Ingest run twice
- **WHEN** the guide ingestion is run twice on the same files
- **THEN** the number of stored guide fragments is the same as after the first run

### Requirement: Retrieval failures do not block generation
If searching the RAG store fails, itinerary generation SHALL continue without retrieved fragments.

#### Scenario: Database search fails
- **WHEN** the RAG store query fails during itinerary generation
- **THEN** the itinerary is still generated and returned to the user

### Requirement: Existing fragments are preserved when the store changes
A one-off copy SHALL move existing private and guide fragments from Chroma into the new store without re-embedding or decrypting them. It SHALL skip fragments of missing or expired documents, be safe to re-run, and log only counts.

#### Scenario: Existing document still usable after the copy
- **WHEN** a user uploaded a document before the change and the copy has run
- **THEN** that document's fragments are used in the user's itineraries as before

#### Scenario: Copy run twice
- **WHEN** the copy is run a second time
- **THEN** no duplicate fragments are created

#### Scenario: Orphan fragment in Chroma
- **WHEN** Chroma holds fragments of a document that no longer exists in the document records
- **THEN** those fragments are not copied
