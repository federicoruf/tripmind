// components/AuthButton.tsx
import { useAuth0 } from '@auth0/auth0-react';

export function AuthButton() {
  const { logout, isAuthenticated, isLoading, user } = useAuth0();

  if (isLoading) {
    return (
      <span className="auth-button__loading" role="status" aria-live="polite">
        <span className="auth-button__spinner" aria-hidden="true" />
        Iniciando sesión…
      </span>
    );
  }

  if (isAuthenticated) {
    return (
      <div className="auth-button auth-button--session">
        {user?.picture && (
          <img className="auth-button__avatar" src={user.picture} alt={user.name} width={32} height={32} />
        )}
        <span className="auth-button__name">{user?.name}</span>
        <button
          className="auth-button__action auth-button__action--logout"
          onClick={() => logout({ logoutParams: { returnTo: window.location.origin } })}
        >
          Cerrar sesión
        </button>
      </div>
    );
  }

  // Signed out: the SignInPrompt card is the only login entry point.
  return null;
}