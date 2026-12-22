// authGate.js
//
// Decides what the main area shows based on the Auth0 session state.
// Plain JavaScript with JSDoc types so `node --test` can import the real
// module (the test runner cannot load TypeScript).

/**
 * @typedef {"loading" | "anonymous" | "authenticated"} AuthGateState
 */

/**
 * Loading wins over everything else, so the sign-in prompt never flashes
 * while Auth0 restores a stored session. An Auth0 error leaves
 * `isAuthenticated` false, which maps to "anonymous".
 *
 * @param {{ isLoading: boolean, isAuthenticated: boolean }} session
 * @returns {AuthGateState}
 */
export function getAuthGateState({ isLoading, isAuthenticated }) {
  if (isLoading) return "loading";
  return isAuthenticated ? "authenticated" : "anonymous";
}
