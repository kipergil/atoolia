import { Building2, CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { WorkspaceRole } from '@shared/enums';
import { Wordmark } from '@/components/AppShell';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useSession } from '@/lib/auth';
import { setPendingInvite, takeInviteFromUrl } from '@/lib/curation';
import { useAcceptInvite, useInviteCheck } from '@/lib/hooks';
import { ApiRequestError, errorMessage } from '@/lib/queryClient';
import { openWorkspace } from '@/lib/workspace-nav';

/**
 * Where a workspace invitation lands. The token sits after '#', is taken out of
 * the address bar at once, and is kept for the sign-up round trip.
 */
export default function Invite() {
  const { isLoaded, isSignedIn } = useSession();
  const [, navigate] = useLocation();
  const [token] = useState(() => (typeof window === 'undefined' ? null : takeInviteFromUrl()));
  const check = useInviteCheck(token);
  const accept = useAcceptInvite();
  const back = typeof window === 'undefined' ? '/invite' : `${window.location.origin}/invite`;

  let body: React.ReactNode;
  if (!token) {
    body = <Message title="No invitation here" text="Open the invitation link you were sent; it brings you here." />;
  } else if (check.isPending || !isLoaded) {
    body = (
      <div aria-busy="true" aria-label="Checking the invitation" className="w-full space-y-3">
        <Skeleton className="mx-auto h-7 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="mx-auto h-10 w-40" />
      </div>
    );
  } else if (check.isError) {
    body = <Message title="This invitation no longer works" text={errorMessage(check.error)} />;
  } else {
    const inv = check.data;
    body = (
      <>
        <Building2 aria-hidden className="h-8 w-8 text-primary" />
        <h1 className="text-2xl font-semibold sm:text-3xl">Join {inv.workspaceName}</h1>
        <p className="text-muted-foreground">
          You are invited as <span className="font-semibold text-foreground">{WorkspaceRole.labels[inv.role]}</span>. Use the email address it was sent to (
          <span className="font-mono text-foreground">{inv.email}</span>).
        </p>
        {!isSignedIn ? (
          <div className="flex flex-wrap justify-center gap-2">
            <Button asChild>
              <Link href={`/sign-up?redirect_url=${encodeURIComponent(back)}`}>Create my account</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={`/sign-in?redirect_url=${encodeURIComponent(back)}`}>I already have one</Link>
            </Button>
          </div>
        ) : (
          <Button
            disabled={accept.isPending}
            onClick={() =>
              accept.mutate(
                { token },
                {
                  onSuccess: (ws) => {
                    setPendingInvite(null);
                    openWorkspace(ws, navigate);
                  },
                },
              )
            }
          >
            <CheckCircle2 /> {accept.isPending ? 'Joining…' : `Join ${inv.workspaceName}`}
          </Button>
        )}
        {accept.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(accept.error)}
            {accept.error instanceof ApiRequestError && accept.error.code === 'email_mismatch' && ' You can sign out from the account menu and sign in again.'}
          </p>
        )}
      </>
    );
  }

  return (
    <div className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="flex w-full max-w-md flex-col items-center gap-8">
        <Wordmark className="text-2xl" />
        <div className="flex w-full flex-col items-center gap-4 rounded-lg border bg-card p-6 text-center sm:p-8">{body}</div>
      </div>
    </div>
  );
}

function Message({ title, text }: { title: string; text: string }) {
  return (
    <>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-muted-foreground">{text}</p>
      <Button asChild variant="outline">
        <Link href="/">Go to Atoolia</Link>
      </Button>
    </>
  );
}
