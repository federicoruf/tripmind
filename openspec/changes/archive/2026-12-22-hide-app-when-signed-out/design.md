# Design

## Context

See proposal.md - Why. Today `App.tsx` renders the nav and all views unconditionally. Auth state comes from `useAuth0()` (`isLoading`, `isAuthenticated`, `error`) and is already used by `AuthButton` (`LoginButton.tsx`) and by the data hooks (`useUserDocuments`, `useItineraryHistory`), which skip fetching when signed out. The app has no router; views are switched with local `currentView` state. Tests run with `node --test` on plain `.js` files and do not render React (see testing-standards.md).

## Goals / Non-Goals

**Goals:**
- One place in `App.tsx` decides what the main area shows, based on a single derived auth state.
- Keep the gating logic testable with the existing Node test runner.
- A single login entry point while signed out.

**Non-Goals:**
- Introducing a router, route guards or a React rendering test setup.
- Any change to backend authorization (`checkJwt` stays the source of truth).

## Decisions

### 1. Derive a three-state gate with a pure helper
Add `frontend/src/authGate.js` exporting `getAuthGateState({ isLoading, isAuthenticated })` → `"loading" | "anonymous" | "authenticated"`. `isLoading` wins over everything else. An Auth0 `error` leaves `isAuthenticated` false, so it maps to `"anonymous"` with no extra branch.
- *Why:* the existing tests cannot render components, so a pure `.js` module (the same pattern as `generationErrors.js`) is the only way to unit-test the decision. It also gives one discriminated union for the UI states, as frontend-standards.md prefers.
- *Alternative:* inline `isLoading`/`isAuthenticated` checks in JSX. That is simpler, but untestable and easy to get wrong (the card would flash while loading).

### 2. Gate inside `App.tsx`, keep hooks at top level
`App` reads `useAuth0()` and switches on the gate state: `loading` → nothing in `<main>`; `anonymous` → `<SignInPrompt />`; `authenticated` → current nav + views. `useItineraryStream` and `useUserDocuments` stay where they are, unconditionally called.
- *Why:* rules of hooks; the hooks already guard their own requests. Wrapping the content in `<main>` adds the missing landmark (Accessibility and UX in frontend-standards.md).
- *Alternative:* a `<RequireAuth>` wrapper component. It is reasonable, but it adds an abstraction for a single use; it can be extracted later if more gated areas appear.

### 3. New presentational `SignInPrompt` component
`frontend/src/components/SignInPrompt.tsx`, with no props. It calls `loginWithRedirect(GOOGLE_LOGIN_OPTIONS)` and its copy is held in module constants. Styles go in `App.css` (`.sign-in-prompt*`), reusing the existing color tokens and the login button look.

### 4. No header login button when signed out
`AuthButton` returns `null` when the session has loaded and the user is not signed in; its loading spinner and signed-in session (avatar, name, "Cerrar sesión") are unchanged. `GOOGLE_LOGIN_OPTIONS = { authorizationParams: { connection: "google-oauth2" } }` moves to `SignInPrompt.tsx` as a module constant, since it now has a single consumer.
- *Why:* showing the same login button in the header and in the card is a duplicate call to action; the card explains why to sign in and keeps the action next to the message.
- *Alternative:* keep the header button and make the card text only. That puts the action in a corner, far from the message, and is weaker on mobile.

No endpoint or database changes: `api-spec.yml` and `data.model.md` need no update.

## Risks / Trade-offs

- [The sign-in card flashes on reload if `loading` is not handled] → the helper returns `"loading"` first, and a unit test covers it.
- [A future edit moves the data hooks inside the gate and breaks the rules of hooks] → ESLint `react-hooks` catches it, and a short comment in `App.tsx` explains it.
- [The UI gate is mistaken for security] → the backend `checkJwt` is unchanged, and frontend-standards.md gets a note that the gate is UX only.
- [Anonymous users without `SignInPrompt` would have no way to log in] → the gate always renders `SignInPrompt` for `anonymous`.
- [Losing the rendering tests] → only the decision logic is unit-tested; the visible states are checked manually (steps in tasks.md).

## Migration Plan

Frontend-only deploy (Firebase Hosting). Rollback means redeploying the previous build. There is no data or API impact.
