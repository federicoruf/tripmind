# Generation Efficiency Specification

## Purpose

Limits how many LLM and embedding calls one itinerary request makes, and defines which work is computed once and reused, so generation stays within provider rate limits and cost.

## Requirements

### Requirement: Bounded number of model calls per request
One itinerary request SHALL make at most 5 calls to text-generation or embedding models when the validator accepts the first itinerary: one trip extraction, one query embedding, one planning call, at most one validation call and one memory update. Each validator-triggered retry SHALL add at most one planning call and one validation call. Provider retries and fallbacks are not counted as separate calls.

#### Scenario: Accepted on the first pass
- **WHEN** a user requests "3 días en Lisboa en octubre, ritmo tranquilo" and the validator accepts the first itinerary
- **THEN** the request makes at most 5 model calls

#### Scenario: One validator retry
- **WHEN** the validator rejects the first itinerary and accepts the second
- **THEN** the request makes at most 7 model calls

### Requirement: One query embedding per request
The system SHALL compute the embedding of the user's prompt once per request and use the same vector to search the public travel guides and the user's private documents.

#### Scenario: Both collections searched with one embedding
- **WHEN** an itinerary is generated for a user who has uploaded documents
- **THEN** exactly one embedding request is made and both the public guides and the user's documents are searched

### Requirement: Trip context is reused across retries
The tool data and the retrieved fragments for a request SHALL be computed once, before the first planning call, and reused by every later planning attempt of the same request. Decrypted private fragments SHALL be kept only in memory for the duration of the request and SHALL NOT be written to logs or traces.

#### Scenario: Retry does not repeat tools or retrieval
- **WHEN** the validator rejects the first itinerary
- **THEN** the second planning call uses the same tool data and fragments, and no new extraction, embedding, weather or places request is made

### Requirement: Trip details are extracted in one call
The system SHALL obtain the destination city, start date, number of days and interests from the user's prompt with one structured text-generation call, and then fetch weather and places data without further model calls. Weather SHALL be requested only for trip dates inside the forecast window. When no city is found, no weather or places request SHALL be made.

#### Scenario: City, dates and interests found
- **WHEN** the prompt is "3 días en Lisboa la semana que viene, me gusta la comida"
- **THEN** weather is requested for Lisbon for the trip dates inside the forecast window, places are requested for the "comida" category, and the results are included in the planning context

#### Scenario: Dates beyond the forecast window
- **WHEN** the trip starts more than 5 days from today
- **THEN** no weather request is made and planning continues with the other context

#### Scenario: No city in the prompt
- **WHEN** the prompt does not name a destination
- **THEN** no weather or places request is made and planning continues without tool data

#### Scenario: Extraction fails
- **WHEN** the extraction call fails on both providers or returns unusable data
- **THEN** planning continues without tool data instead of failing the request

### Requirement: Summary comes from the planning response
The planning call SHALL return a summary of the itinerary together with its days, and that summary SHALL be stored in the itinerary history without a separate model call. The stored summary SHALL be at most 500 characters. When the summary is missing or empty, the truncated original prompt SHALL be stored instead.

#### Scenario: Summary returned by the planner
- **WHEN** an itinerary is generated
- **THEN** the history entry's summary is the planner's summary, cut to 500 characters, and no separate summary call is made

#### Scenario: Missing summary
- **WHEN** the planning response has no summary
- **THEN** the history entry is saved with the original prompt cut to 500 characters
