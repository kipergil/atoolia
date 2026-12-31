import { lazy, Suspense, type ReactNode } from 'react';
import { Redirect, Route, Switch } from 'wouter';
import { AppShell, Wordmark } from '@/components/AppShell';
import { MissingPage } from '@/components/PublicBits';
import { Skeleton } from '@/components/ui/skeleton';
import { SignInCard, SignUpCard, useSession } from '@/lib/auth';
import Home from '@/pages/Home';
import PublicPortfolio from '@/pages/PublicPortfolio';
import PublicProject from '@/pages/PublicProject';

// Public pages (home, portfolios, projects) are in the first download. Everything a signed-in member
// or an invitee opens is fetched when first needed, so visitors never download the dashboard.
const Billing = lazy(() => import('@/pages/Billing'));
const Categories = lazy(() => import('@/pages/Categories'));
const Claim = lazy(() => import('@/pages/Claim'));
const Curated = lazy(() => import('@/pages/Curated'));
const Dashboard = lazy(() => import('@/pages/Dashboard'));
const Preview = lazy(() => import('@/pages/Preview'));
const FeedbackInbox = lazy(() => import('@/pages/FeedbackInbox'));
const Invite = lazy(() => import('@/pages/Invite'));
const MembersPage = lazy(() => import('@/pages/Members'));
const Workspaces = lazy(() => import('@/pages/Workspaces'));
const ProjectEditor = lazy(() => import('@/pages/ProjectEditor'));
const YourPage = lazy(() => import('@/pages/YourPage'));

function PageSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

/** Member area gate. Signed-out visitors are sent to sign in; the server enforces the same thing on every API route. */
function Members({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn } = useSession();
  if (!isLoaded) {
    return (
      <div className="container space-y-6 py-10" aria-busy="true" aria-label="Loading">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (!isSignedIn) return <Redirect to="/sign-in" />;
  return (
    <AppShell>
      <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
    </AppShell>
  );
}

function AuthPage({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="flex flex-col items-center gap-8">
        <Wordmark className="text-2xl" />
        {children}
      </div>
    </div>
  );
}

export default function App() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/sign-in/*?">
        <AuthPage>
          <SignInCard />
        </AuthPage>
      </Route>
      <Route path="/sign-up/*?">
        <AuthPage>
          <SignUpCard />
        </AuthPage>
      </Route>
      <Route path="/u/:username">{(p) => <PublicPortfolio username={p.username} />}</Route>
      <Route path="/u/:username/:slug">{(p) => <PublicProject username={p.username} slug={p.slug} />}</Route>
      <Route path="/dashboard">
        <Members>
          <Dashboard />
        </Members>
      </Route>
      <Route path="/dashboard/projects/:id">
        {(p) => (
          <Members>
            <ProjectEditor key={p.id} id={p.id} />
          </Members>
        )}
      </Route>
      <Route path="/dashboard/categories">
        <Members>
          <Categories />
        </Members>
      </Route>
      <Route path="/dashboard/page">
        <Members>
          <YourPage />
        </Members>
      </Route>
      <Route path="/dashboard/preview">
        <Members>
          <Preview />
        </Members>
      </Route>
      <Route path="/dashboard/feedback">
        <Members>
          <FeedbackInbox />
        </Members>
      </Route>
      <Route path="/claim">
        <Suspense fallback={<div className="container py-10"><PageSkeleton /></div>}>
          <Claim />
        </Suspense>
      </Route>
      <Route path="/invite">
        <Suspense fallback={<div className="container py-10"><PageSkeleton /></div>}>
          <Invite />
        </Suspense>
      </Route>
      <Route path="/dashboard/workspaces">
        <Members>
          <Workspaces />
        </Members>
      </Route>
      <Route path="/dashboard/members">
        <Members>
          <MembersPage />
        </Members>
      </Route>
      <Route path="/dashboard/curated">
        <Members>
          <Curated />
        </Members>
      </Route>
      <Route path="/dashboard/billing">
        <Members>
          <Billing />
        </Members>
      </Route>
      <Route>
        <MissingPage title="Nothing here" body="That address does not lead anywhere." />
      </Route>
    </Switch>
  );
}
