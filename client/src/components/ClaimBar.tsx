import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { takeClaimFromUrl } from '@/lib/curation';
import { useClaimCheck } from '@/lib/hooks';

/** On a curated page opened from its claim link: "Is this your page?". Nothing shows for anyone else. */
export function ClaimBar({ username }: { username: string }) {
  const [claim] = useState(() => takeClaimFromUrl(username));
  const check = useClaimCheck(claim?.token ?? null);
  if (!claim || !check.data) return null;
  return (
    <div role="region" aria-label="Claim this page" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary/10 px-4 py-3">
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
