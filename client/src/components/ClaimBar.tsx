import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { takeClaimFromUrl } from '@/lib/curation';
import { useClaimCheck } from '@/lib/hooks';

/**
 * Reads a claim link for this page and starts checking it at once. Call it at the top of the
 * page, before the page's own data arrives, so the two requests run side by side.
 */
export function usePageClaim(username: string) {
  const [claim] = useState(() => takeClaimFromUrl(username));
  const check = useClaimCheck(claim?.token ?? null);
  return { hasLink: Boolean(claim), checking: Boolean(claim) && check.isPending, valid: Boolean(claim && check.data) };
}

const frame = 'mb-6 flex min-h-[3.75rem] flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3';

/** On a curated page opened from its claim link: "Is this your page?". Nothing shows for anyone else. */
export function ClaimBar({ claim }: { claim: ReturnType<typeof usePageClaim> }) {
  if (claim.checking) {
    // Holds the bar's place while the link is checked, so the page does not jump when it appears.
    return (
      <div aria-hidden data-testid="claim-bar-placeholder" className={`${frame} border-primary/20 bg-primary/5`}>
        <Skeleton className="h-4 w-64 max-w-[60%]" />
        <Skeleton className="h-9 w-32" />
      </div>
    );
  }
  if (!claim.valid) return null;
  return (
    <div role="region" aria-label="Claim this page" className={`${frame} border-primary/40 bg-primary/10`}>
      <p className="flex items-center gap-2 text-sm">
        <KeyRound aria-hidden className="h-4 w-4 shrink-0 text-primary" />
        <span>
          Is this your page? <span className="font-semibold">Claim it</span> to edit it and make it yours.
        </span>
      </p>
      <Button asChild size="sm">
        <Link href="/claim">Claim this page</Link>
      </Button>
    </div>
  );
}
