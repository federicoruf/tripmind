# Generation Error Banner Specification

## Purpose

Defines how the itinerary form tells the user that generation failed, with a clear message for each kind of failure and a way to retry the same request when retrying can help.

## Requirements

### Requirement: Error message per error code
When the itinerary stream sends an `error` event, the error banner SHALL show the message assigned to its `code`. An event without a known `code` SHALL be treated as `unexpected`. The `validation` code SHALL keep the current message and behavior.

#### Scenario: Rate limited
- **WHEN** an `error` event arrives with `code: "rate_limited"`
- **THEN** the banner shows "El servicio de IA está recibiendo demasiadas solicitudes. Esperá unos segundos y volvé a intentar."

#### Scenario: Quota exhausted
- **WHEN** an `error` event arrives with `code: "quota_exhausted"`
- **THEN** the banner shows "Se alcanzó el límite de uso del servicio de IA. Probá más tarde."

#### Scenario: Budget exhausted
- **WHEN** an `error` event arrives with `code: "budget_exhausted"`
- **THEN** the banner shows "Se alcanzó el presupuesto de uso de la IA. Probá más tarde."

#### Scenario: Unexpected
- **WHEN** an `error` event arrives with `code: "unexpected"`, or with no `code`, or with an unknown `code`
- **THEN** the banner shows "No pudimos generar el itinerario. Intentá de nuevo."

#### Scenario: Validation
- **WHEN** an `error` event arrives with `code: "validation"`
- **THEN** the banner shows the message sent by the server, as it does today

### Requirement: Try again for retryable errors
The banner SHALL show a "Volver a intentar" button only when the error is retryable (`rate_limited` or `unexpected`, including a missing `code`). Clicking it SHALL resend the last submitted prompt, clearing the error and any shown days, and the button SHALL be disabled while a generation is in progress.

#### Scenario: Retry after rate limit
- **WHEN** the banner shows a `rate_limited` error and the user clicks "Volver a intentar"
- **THEN** a new generation starts with the same prompt that failed, the banner and the previous days disappear, and the loading state is shown

#### Scenario: No retry for exhausted limits
- **WHEN** the error code is `quota_exhausted`, `budget_exhausted` or `validation`
- **THEN** no "Volver a intentar" button is shown

#### Scenario: Retry uses the sent prompt, not the edited one
- **WHEN** the user edits the prompt textarea after a failure and then clicks "Volver a intentar"
- **THEN** the request resends the prompt that failed

### Requirement: Days already received stay visible
When an error arrives after some days were shown, those days SHALL stay visible and the error banner SHALL appear with them.

#### Scenario: Error after partial output
- **WHEN** two `day` events were received and then an `error` event arrives
- **THEN** both days remain on screen and the banner shows the message for the error code

### Requirement: Accessible error banner
The error banner SHALL have `role="alert"`. The retry control SHALL be a native button with the visible label "Volver a intentar", reachable and operable with the keyboard, and it SHALL wrap below the message on narrow screens.

#### Scenario: Keyboard retry
- **WHEN** a retryable error is shown and the user tabs to "Volver a intentar" and presses Enter
- **THEN** the generation is retried

#### Scenario: Screen reader announcement
- **WHEN** the banner appears
- **THEN** assistive technology announces its message because of `role="alert"`
