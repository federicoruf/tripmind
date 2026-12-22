import { useAuth0 } from "@auth0/auth0-react";

const GOOGLE_LOGIN_OPTIONS = {
  authorizationParams: { connection: "google-oauth2" },
};

const SIGN_IN_TITLE = "Iniciá sesión para empezar";
const SIGN_IN_TEXT =
  "Armá itinerarios día por día, subí tus documentos y revisá tu historial de viajes.";
const SIGN_IN_BUTTON = "Iniciar sesión con Google";

// Shown in place of the app features when there is no active session.
export function SignInPrompt() {
  const { loginWithRedirect } = useAuth0();

  return (
    <section className="sign-in-prompt" aria-labelledby="sign-in-prompt-title">
      <h2 id="sign-in-prompt-title" className="sign-in-prompt__title">
        {SIGN_IN_TITLE}
      </h2>
      <p className="sign-in-prompt__text">{SIGN_IN_TEXT}</p>
      <button
        type="button"
        className="sign-in-prompt__action"
        onClick={() => loginWithRedirect(GOOGLE_LOGIN_OPTIONS)}
      >
        {SIGN_IN_BUTTON}
      </button>
    </section>
  );
}
