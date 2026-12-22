# Auth Gate Specification

## Purpose

Controls which parts of the TripMind UI are visible depending on the user's session state, so that features backed by authenticated endpoints are only offered to signed-in users.

## Requirements

### Requirement: Signed-out users do not see the app features
When the user is not signed in, the frontend SHALL NOT render the navigation or any of the Itinerario, Mis Documentos and Historial views. The header (brand and subtitle) and the footer SHALL remain visible, and the header SHALL NOT show a login button.

#### Scenario: Anonymous visitor opens the app
- **GIVEN** the user has no active session
- **WHEN** the app finishes resolving the session
- **THEN** the navigation buttons, image uploader, itinerary prompt, generate button, documents view and history view are not present in the page
- **AND** the header and footer are visible
- **AND** the header shows no login button

#### Scenario: No API calls while signed out
- **GIVEN** the user has no active session
- **WHEN** the app is displayed
- **THEN** the frontend sends no request to the TripMind API

### Requirement: Sign-in prompt for signed-out users
When the user is not signed in, the frontend SHALL show a sign-in prompt in place of the hidden features, with the title "Iniciá sesión para empezar", the text "Armá itinerarios día por día, subí tus documentos y revisá tu historial de viajes." and a "Iniciar sesión con Google" button. The prompt button SHALL be the only login entry point while signed out.

#### Scenario: Prompt is shown to anonymous visitors
- **GIVEN** the user has no active session
- **WHEN** the app finishes resolving the session
- **THEN** the sign-in prompt is visible with the specified title, text and button

#### Scenario: Prompt button starts Google login
- **WHEN** the user clicks "Iniciar sesión con Google" in the sign-in prompt
- **THEN** the Google login flow starts
- **AND** after a successful login the user returns to the app signed in, on the Itinerario view

#### Scenario: Session error falls back to the prompt
- **GIVEN** resolving the session fails
- **WHEN** the app is displayed
- **THEN** the user is treated as signed out and the sign-in prompt is visible

### Requirement: No content flash while the session is resolving
While the session state is still being resolved, the frontend SHALL NOT render the sign-in prompt or the app features in the main area. The header SHALL show its loading indicator.

#### Scenario: Returning signed-in user reloads the page
- **GIVEN** the user has a valid stored session
- **WHEN** the page loads and the session is still resolving
- **THEN** the main area is empty and the header shows the loading indicator
- **AND** once resolved, the app features appear without the sign-in prompt ever being shown

### Requirement: Signed-in users keep full access
When the user is signed in, the frontend SHALL render the navigation and the Itinerario, Mis Documentos and Historial views with their existing behavior, and SHALL NOT show the sign-in prompt.

#### Scenario: Signed-in user uses the app
- **GIVEN** the user is signed in
- **WHEN** the app is displayed
- **THEN** the navigation and the selected view are visible and work as before
- **AND** the sign-in prompt is not shown

#### Scenario: User signs out
- **GIVEN** the user is signed in
- **WHEN** the user clicks "Cerrar sesión"
- **THEN** the app returns to the signed-out state with the sign-in prompt visible
