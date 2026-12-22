// generationLoader.js
//
// Decides whether the loading icon is shown while an itinerary is generated.
// Plain JavaScript with JSDoc types so `node --test` can import the real
// module (the test runner cannot load TypeScript).

/**
 * The stream keeps `loading` true after an `error` event until it closes,
 * so the error has to hide the icon on its own.
 *
 * @param {{ loading: boolean, hasError: boolean }} state
 * @returns {boolean}
 */
export function shouldShowGenerationLoader({ loading, hasError }) {
  return loading && !hasError;
}
