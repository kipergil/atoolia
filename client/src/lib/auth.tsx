import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { clerkNeeded } from './auth-gate';
import { SessionContext } from './session';

/**
 * The app's only door to Clerk. Pages read the session through useSession(),
 * so they never depend on Clerk directly. Clerk itself (several hundred KB) is
 * loaded only when a page needs it: anywhere outside the public pages, or on
 * a public page for someone who may be signed in. A signed-out visitor to the
 * home page or a portfolio never downloads it. Without a publishable key the
 * public pages still render, signed out.
 */
const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined;
export const authConfigured = Boolean(publishableKey);
export { useSession } from './session';

const ClerkRoot = lazy(() => import('./auth-clerk'));
const ClerkSignIn = lazy(() => import('./auth-clerk').then((m) => ({ default: m.ClerkSignIn })));
const ClerkSignUp = lazy(() => import('./auth-clerk').then((m) => ({ default: m.ClerkSignUp })));
const ClerkAccountButton = lazy(() => import('./auth-clerk').then((m) => ({ default: m.ClerkAccountButton })));

const SIGNED_OUT = { isLoaded: true, isSignedIn: false };
const LOADING = { isLoaded: false, isSignedIn: false };

export function AuthProvider({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const [wanted, setWanted] = useState(() => clerkNeeded(location, document.cookie));
  // Once loaded, Clerk stays: leaving the dashboard for a public page keeps the session.
  useEffect(() => {
    if (!wanted && clerkNeeded(location, document.cookie)) setWanted(true);
  }, [location, wanted]);

  if (!publishableKey || !wanted) return <SessionContext.Provider value={SIGNED_OUT}>{children}</SessionContext.Provider>;
  return (
    <Suspense fallback={<SessionContext.Provider value={LOADING}>{children}</SessionContext.Provider>}>
      <ClerkRoot publishableKey={publishableKey}>{children}</ClerkRoot>
    </Suspense>
  );
}

export function SignInCard() {
  if (!publishableKey) return <NotConfigured />;
  return (
    <Suspense fallback={<CardSkeleton />}>
      <ClerkSignIn />
    </Suspense>
  );
}
export function SignUpCard() {
  if (!publishableKey) return <NotConfigured />;
  return (
    <Suspense fallback={<CardSkeleton />}>
      <ClerkSignUp />
    </Suspense>
  );
}
/** Only shown to someone signed in, which means Clerk has loaded. */
export function AccountButton() {
  if (!publishableKey) return null;
  return (
    <Suspense fallback={<span aria-hidden className="inline-block h-7 w-7 rounded-full bg-muted" />}>
      <ClerkAccountButton />
    </Suspense>
  );
}

function CardSkeleton() {
  return <div aria-busy="true" aria-label="Loading sign-in" className="h-[420px] w-[min(400px,90vw)] animate-pulse rounded-xl border bg-card" />;
}

function NotConfigured() {
  return (
    <p className="max-w-sm rounded-lg border bg-card p-6 text-sm text-muted-foreground">
      Sign-in is not configured yet. Set <code className="font-mono text-foreground">VITE_CLERK_PUBLISHABLE_KEY</code> and restart.
    </p>
  );
}
