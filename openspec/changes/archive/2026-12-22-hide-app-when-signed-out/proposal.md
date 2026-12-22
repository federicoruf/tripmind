Jira: SCRUM-13

# Proposal

## Why

Every backend route already requires an Auth0 JWT, but the frontend still shows the itinerary form, the image uploader and the documents/history views to signed-out visitors. Anyone who uses them hits a token error or a 401. Anonymous visitors should see a clear invitation to sign in instead of forms that cannot work.

## What Changes

- When the user is not signed in, the navigation and the three views (Itinerario, Mis Documentos, Historial) are not rendered. The header (brand and subtitle) and footer stay visible; the header login button is hidden while signed out.
- A sign-in card ("Iniciá sesión para empezar") replaces them, with a "Iniciar sesión con Google" button that is the only login entry point while signed out.
- While Auth0 is still resolving the session, the main area renders nothing. The header spinner gives feedback, and the sign-in card does not flash for users who already have a session.
- Signed out, the header shows no login button, which avoids a duplicate call to action. It still shows the loading spinner and, once signed in, the avatar, name and "Cerrar sesión".
- Signed-in behavior is unchanged.

### Out of scope

- Backend changes: authorization stays in `checkJwt` and is not affected.
- Client-side routing, a landing page redesign, or login providers other than Google.
- Changes to the header subtitle text when signed out.

## Capabilities

### New Capabilities
- `frontend/auth-gate`: which parts of the UI are visible depending on the Auth0 session state (loading, anonymous, authenticated), and the sign-in prompt shown to anonymous users.

### Modified Capabilities
<!-- None: existing frontend specs (document-delete, document-expiry-display, generation-error-banner, privacy-message) keep their requirements; they now apply to signed-in users only, which is what the backend already enforces. -->

## Impact

- Frontend only: `frontend/src/App.tsx`, `frontend/src/LoginButton.tsx`, new `frontend/src/components/SignInPrompt.tsx`, new `frontend/src/authGate.js` (+ test), `frontend/src/App.css`.
- No API, database, dependency or environment variable changes.
- Affected documents in `documentation/`: `frontend-standards.md` (Auth0 section: note about the auth gate). `api-spec.yml` and `data.model.md` are not affected.
