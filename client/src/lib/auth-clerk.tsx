import { ClerkProvider, SignIn, SignUp, UserButton, useAuth, useUser } from '@clerk/react';
import { useEffect, useRef, type ReactNode } from 'react';
import { isNewAccount, track } from './analytics';
import { setTokenSource } from './queryClient';
import { SessionContext } from './session';

/**
 * Everything that needs Clerk. This module, and Clerk with it, is downloaded
 * only when lib/auth.tsx decides the page needs it (lib/auth-gate.ts).
 */

function ClerkSession({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  useEffect(() => {
    setTokenSource(() => getToken());
    return () => setTokenSource(null);
  }, [getToken]);
  const { user } = useUser();
  const createdAt = user?.createdAt;
  const counted = useRef(false);
  useEffect(() => {
    if (counted.current || !isNewAccount(createdAt)) return;
    counted.current = true;
    track('sign_up');
  }, [createdAt]);
  return <SessionContext.Provider value={{ isLoaded, isSignedIn: Boolean(isSignedIn) }}>{children}</SessionContext.Provider>;
}

export default function ClerkRoot({ publishableKey, children }: { publishableKey: string; children: ReactNode }) {
  return (
    <ClerkProvider publishableKey={publishableKey} afterSignOutUrl="/" signInUrl="/sign-in" signUpUrl="/sign-up">
      <ClerkSession>{children}</ClerkSession>
    </ClerkProvider>
  );
}

const clerkAppearance = { variables: { borderRadius: '0.5rem', fontFamily: '"Hanken Grotesk Variable", system-ui, sans-serif' } };

export function ClerkSignIn() {
  return <SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" fallbackRedirectUrl="/dashboard" appearance={clerkAppearance} />;
}
export function ClerkSignUp() {
  return <SignUp routing="path" path="/sign-up" signInUrl="/sign-in" fallbackRedirectUrl="/dashboard" appearance={clerkAppearance} />;
}
export function ClerkAccountButton() {
  return <UserButton />;
}
