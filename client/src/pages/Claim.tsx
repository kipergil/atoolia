import { CheckCircle2, KeyRound } from 'lucide-react';
import { Link, useLocation } from 'wouter';
import { Wordmark } from '@/components/AppShell';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useSession } from '@/lib/auth';
import { pendingClaim, setPendingClaim } from '@/lib/curation';
import { useClaimCheck, useRedeemClaim } from '@/lib/hooks';
import { ApiRequestError, errorMessage } from '@/lib/queryClient';

/**
 * Where a claim finishes. Signed out: create an account or sign in, and Clerk
 * sends you back here. Signed in: one click attaches the page to your account.
 */
export default function Claim() {
  const { isLoaded, isSignedIn } = useSession();
  const [, navigate] = useLocation();
  const claim = pendingClaim();
  const check = useClaimCheck(claim?.token ?? null);
  const redeem = useRedeemClaim();
  const back = typeof window === 'undefined' ? '/claim' : `${window.location.origin}/claim`;

  let body: React.ReactNode;
  if (!claim) {
    body = <Message title="No page to claim" text="Open the claim link you were sent; it brings you here." />;
  } else if (check.isPending || !isLoaded) {
    body = (
      <div aria-busy="true" aria-label="Checking the link" className="w-full space-y-3">
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-10 w-40" />
      </div>
    );
  } else if (check.isError) {
    body = <Message title="This link no longer works" text={errorMessage(check.error)} />;
  } else {
    const page = check.data;
    body = (
      <>
        <KeyRound aria-hidden className="h-8 w-8 text-primary" />
        <h1 className="text-2xl font-semibold sm:text-3xl">Claim {page.displayName}&rsquo;s page</h1>
        <p className="text-muted-foreground">
          The page at <span className="font-mono text-foreground">/u/{page.username}</span> was set up for you. Claim it and it becomes yours to edit.
          {page.emailLocked && ' Use the email address this link was sent to.'}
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
            disabled={redeem.isPending}
            onClick={() =>
              redeem.mutate(claim.token, {
                onSuccess: () => {
                  setPendingClaim(null);
                  navigate('/dashboard?claimed=1');
                },
              })
            }
          >
            <CheckCircle2 /> {redeem.isPending ? 'Claiming…' : 'Claim this page'}
          </Button>
        )}
        {redeem.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(redeem.error)}
            {redeem.error instanceof ApiRequestError && redeem.error.code === 'email_mismatch' && ' You can sign out from the account menu and sign in again.'}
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
