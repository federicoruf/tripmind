# Tasks

## 1. Auth gate helper and header login button

- [x] 1.1 Create `frontend/src/authGate.js` exporting `getAuthGateState({ isLoading, isAuthenticated })` that returns `"loading" | "anonymous" | "authenticated"`, with `isLoading` taking priority. Verify that the file exists and exports the function.
- [x] 1.2 Create `frontend/src/authGate.test.js` (`node:test` + `node:assert/strict`, following testing-standards.md) covering: loading with authenticated true/false → `"loading"`, not loading and not authenticated → `"anonymous"`, and not loading and authenticated → `"authenticated"`. Verify with `npm test` in `frontend/`.
- [x] 1.3 In `frontend/src/LoginButton.tsx`, make `AuthButton` render nothing when the session is not loading and the user is not authenticated (no header login button). Keep the loading spinner and the signed-in session (avatar, name, "Cerrar sesión") unchanged. Remove `GOOGLE_LOGIN_OPTIONS` from this file. Verify with `npm run lint` and `npm run build` in `frontend/`.

## 2. Sign-in prompt component

- [x] 2.1 Create `frontend/src/components/SignInPrompt.tsx`: an `h2` "Iniciá sesión para empezar", the text "Armá itinerarios día por día, subí tus documentos y revisá tu historial de viajes.", and a `<button>` "Iniciar sesión con Google" calling `loginWithRedirect(GOOGLE_LOGIN_OPTIONS)`. Keep the copy and `GOOGLE_LOGIN_OPTIONS = { authorizationParams: { connection: "google-oauth2" } }` in module constants of this file. Verify with `npm run lint` and `npm run build`.
- [x] 2.2 Add `.sign-in-prompt`, `.sign-in-prompt__title`, `.sign-in-prompt__text` and `.sign-in-prompt__action` styles to `frontend/src/App.css`: a centered card with a max-width matching `.prompt-box`, full width on mobile, existing color tokens, the login button look, and a visible `:focus-visible` style. Verify with `npm run build`.

## 3. Gate the app in App.tsx

- [x] 3.1 In `frontend/src/App.tsx`, read `isLoading`/`isAuthenticated` from `useAuth0()`, compute `getAuthGateState`, and wrap the nav and views in `<main>`. Render nothing in `<main>` for `loading`, `<SignInPrompt />` for `anonymous`, and the current nav + views for `authenticated`. Keep `useItineraryStream`/`useUserDocuments` at top level with a short comment explaining why. Verify with `npm test`, `npm run lint` and `npm run build` in `frontend/`.
- [x] 3.2 Add a bullet to the Auth0 section of `documentation/frontend-standards.md` (following document-standards.md): views that call authenticated endpoints are rendered only when `getAuthGateState` returns `authenticated`, anonymous users see `SignInPrompt` (the only login entry point while signed out), and the gate is UX only (authorization stays in the backend `checkJwt`). Do not add a bullet about shared `GOOGLE_LOGIN_OPTIONS`. Verify that the section reads correctly and the links are intact.

## 4. Integration check

- [x] 4.1 Manual check with `npm run dev` in `frontend/`:
  1. In a private window, only the header (without a login button), sign-in card and footer are shown, and the Network tab has no `/api/*` calls.
  2. The card button logs in with Google and returns signed in to the Itinerario view.
  3. On reload, the header spinner shows briefly with no flash of the card.
  4. Itinerario, Mis Documentos and Historial work.
  5. "Cerrar sesión" returns to the sign-in card.

  Record the result in the PR description.

## Workflow follow-up

- Open the PR (`/create-pr`) and, once merged, archive the change and close SCRUM-13 (`/archive-change-and-close-jira`).
