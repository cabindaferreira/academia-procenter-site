import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ApiError,
  changePassword,
  getGetAuthSessionQueryKey,
  signIn as apiSignIn,
  signOut as apiSignOut,
  signUp as apiSignUp,
  useGetAuthSession,
  type AuthSignInInput,
  type AuthSignUpInput,
  type AuthUser,
} from '@workspace/api-client-react';

// Login local (sessão em cookie). Mantém a forma `useAuth`/`useClerk`/`Show`
// que as páginas herdadas do Clerk usam.

type AuthContextValue = {
  isLoaded: boolean;
  isSignedIn: boolean;
  userId: string | null;
  user: AuthUser | null;
  signIn: (input: AuthSignInInput) => Promise<void>;
  signUp: (input: AuthSignUpInput) => Promise<void>;
  signOut: (options?: { redirectUrl?: string }) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function apiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    const data = error.data as { error?: unknown } | null;
    if (data && typeof data.error === 'string' && data.error) return data.error;
  }
  return fallback;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const session = useGetAuthSession({ query: { queryKey: getGetAuthSessionQueryKey(), staleTime: 60_000, retry: 1 } });
  const user = session.data?.user ?? null;

  // Ao trocar de utilizador, nada do cache anterior pode ficar visível:
  // resetQueries apaga os dados e volta a pedir as consultas activas, sem
  // desligar os componentes que as observam (ao contrário de clear()).
  const resetCache = useCallback(async () => {
    await queryClient.resetQueries();
  }, [queryClient]);

  const value = useMemo<AuthContextValue>(() => ({
    isLoaded: !session.isLoading,
    isSignedIn: Boolean(user),
    userId: user?.id ?? null,
    user,
    signIn: async (input) => { await apiSignIn(input); await resetCache(); },
    signUp: async (input) => { await apiSignUp(input); await resetCache(); },
    signOut: async (options) => {
      try { await apiSignOut(); } finally {
        queryClient.clear();
        window.location.assign(options?.redirectUrl || '/');
      }
    },
    changePassword: async (currentPassword, newPassword) => { await changePassword({ currentPassword, newPassword }); },
  }), [session.isLoading, user, resetCache, queryClient]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

function useAuthContext(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('AuthProvider em falta.');
  return value;
}

export function useAuth() {
  const { isLoaded, isSignedIn, userId } = useAuthContext();
  return { isLoaded, isSignedIn, userId };
}

export function useSession() {
  return useAuthContext();
}

export function useClerk() {
  const { signOut } = useAuthContext();
  return { signOut };
}

export function Show({ when, children }: { when: 'signed-in' | 'signed-out'; children: ReactNode }) {
  const { isLoaded, isSignedIn } = useAuthContext();
  if (!isLoaded) return null;
  return (when === 'signed-in') === isSignedIn ? <>{children}</> : null;
}
