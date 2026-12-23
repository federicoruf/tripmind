# TripMind

TripMind turns a traveller's request, written in natural language, into a day-by-day itinerary, using their documents and known preferences.

## Generation

**Itinerary**:
The ordered list of days proposed for one trip request.
_Avoid_: Plan, trip

**Generation**:
The whole process that answers one trip request, from the request to its outcome. It contains one or more attempts.
_Avoid_: Orchestration, run

**Attempt**:
One itinerary proposed within a generation. A later attempt exists only because the previous one was rejected.
_Avoid_: Retry (only the second attempt onwards is a retry)

**Validation**:
The check that decides whether an attempt is accepted or rejected. It covers the form of the days, fixed rules and the judge's opinion.
_Avoid_: Review, evaluation

**Rejection reason**:
A concrete problem found by validation, written so that the next attempt can correct it.
_Avoid_: Error, feedback

**Judge**:
The part of validation that gives an opinion on whether an attempt answers the traveller's request. An attempt that passes the other checks is accepted when the judge gives no usable opinion.
_Avoid_: Validator (validation is more than the judge)

## Outcome

**Complete itinerary**:
A delivered itinerary whose attempt was accepted by validation.
_Avoid_: Valid itinerary, successful itinerary

**Partial itinerary**:
A delivered itinerary with at least one well-formed day from a generation where no attempt was accepted. It is the attempt with the most well-formed days, delivered with its rejection reasons.
_Avoid_: Incomplete itinerary, unvalidated itinerary

**Failed generation**:
A generation that delivers no days.
_Avoid_: Empty itinerary

## Traveller

**History**:
The itineraries delivered to a traveller, complete or partial, exactly as they were delivered.
_Avoid_: Saved itineraries, archive

**Traveller memory**:
The short summary of a traveller's preferences, learned from their requests.
_Avoid_: Profile, history
