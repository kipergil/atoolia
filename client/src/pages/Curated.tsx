import { Copy, KeyRound, Link2Off, PencilRuler, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useLocation } from 'wouter';
import type { CuratedPage } from '@shared/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/AppShell';
import { Field } from '@/components/Field';
import { setManagedPage } from '@/lib/curation';
import { useClaimLink, useCreateCuratedPage, useCuratedPages, useMe, useRevokeClaimLink } from '@/lib/hooks';
import { errorMessage, queryClient } from '@/lib/queryClient';
import { slugify } from '@shared/logic';

const STATUS: Record<CuratedPage['status'], string> = {
  no_link: 'No link yet',
  link_open: 'Link sent',
  link_expired: 'Link expired',
  claimed: 'Claimed',
};
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** Opens the dashboard as this curated page: every screen then edits it, until "Back to my account". */
export function manage(page: Pick<CuratedPage, 'accountId' | 'username' | 'displayName'>, navigate: (to: string) => void) {
  setManagedPage({ accountId: page.accountId, username: page.username, displayName: page.displayName });
  queryClient.clear();
  navigate('/dashboard');
}

export default function Curated() {
  const me = useMe();
  const isAdmin = me.data?.isAdmin === true;
  const pages = useCuratedPages(isAdmin && !me.data?.managing);
  const [, navigate] = useLocation();

  if (me.data && !isAdmin) return <PageHeader title="Curated pages" description="Only admins can set up pages for other people." />;
  return (
    <>
      <PageHeader
        title="Curated pages"
        description="Set up a page for someone, fill it with their work, then send them a one-time link to claim it. Their apps stay off the home page until they choose to list it."
      />
      <NewPage onCreated={(page) => manage(page, navigate)} />
      <h2 className="mb-3 mt-10 text-lg font-semibold">Pages</h2>
      {pages.isPending ? (
        <div aria-busy="true" aria-label="Loading curated pages" className="space-y-3">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      ) : !pages.data?.length ? (
        <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">No curated pages yet.</p>
      ) : (
        <ul className="space-y-3">
          {pages.data.map((p) => (
            <PageRow key={p.accountId} page={p} onManage={() => manage(p, navigate)} />
          ))}
        </ul>
      )}
    </>
  );
}

function NewPage({ onCreated }: { onCreated: (page: { accountId: string; username: string; displayName: string }) => void }) {
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [touched, setTouched] = useState(false);
  const create = useCreateCuratedPage();
  const handle = touched ? username : slugify(displayName, 30);
  return (
    <form
      className="grid gap-4 rounded-lg border bg-card p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate(
          { displayName: displayName.trim(), username: handle },
          { onSuccess: (r) => onCreated({ ...r, displayName: displayName.trim() }), onError: (err) => toast.error(errorMessage(err)) },
        );
      }}
    >
      <Field label="Their name" htmlFor="curated-name">
        <Input id="curated-name" required maxLength={80} value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Halil Türkmen" />
      </Field>
      <Field label="Username" htmlFor="curated-username" hint={handle ? `atoolia.com/u/${handle}` : undefined}>
        <Input id="curated-username" required value={handle} onChange={(e) => (setTouched(true), setUsername(e.target.value.toLowerCase()))} placeholder="halil-turkmen" />
      </Field>
      <Button type="submit" disabled={create.isPending || !displayName.trim() || !handle}>
        <Plus /> Set up page
      </Button>
    </form>
  );
}

function PageRow({ page, onManage }: { page: CuratedPage; onManage: () => void }) {
  const [email, setEmail] = useState('');
  const [url, setUrl] = useState<string | null>(null);
  const issue = useClaimLink();
  const revoke = useRevokeClaimLink();
  const claimed = page.status === 'claimed';

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Claim link copied');
    } catch {
      toast.error('Copy did not work: select the link and copy it.');
    }
  };

  return (
    <li className="rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">{page.displayName}</p>
          <a href={`/u/${page.username}`} target="_blank" rel="noreferrer" className="font-mono text-xs text-muted-foreground hover:text-foreground">
            /u/{page.username}
          </a>
          <p className="tabular mt-1 text-sm text-muted-foreground">
            {page.projectCount} {page.projectCount === 1 ? 'project' : 'projects'} · {page.tier === 'pro' ? 'Pro' : 'Free'}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1 text-right">
          <Badge variant={claimed ? 'default' : 'secondary'}>{STATUS[page.status]}</Badge>
          <span className="text-xs text-muted-foreground">
            {claimed && `on ${date(page.claimedAt)}`}
            {page.status === 'link_open' && `until ${date(page.expiresAt)}${page.lockedTo ? ` · only ${page.lockedTo}` : ''}`}
            {page.status === 'link_expired' && `on ${date(page.expiresAt)}`}
          </span>
        </div>
      </div>

      {!claimed && (
        <div className="mt-4 space-y-3 border-t pt-4">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={onManage}>
              <PencilRuler /> Edit page
            </Button>
            {page.status === 'link_open' && (
              <Button size="sm" variant="ghost" disabled={revoke.isPending} onClick={() => revoke.mutate(page.accountId, { onSuccess: () => (setUrl(null), toast.success('Link cancelled')) })}>
                <Link2Off /> Cancel link
              </Button>
            )}
          </div>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              issue.mutate(
                { accountId: page.accountId, email: email.trim() || undefined },
                { onSuccess: (r) => (setUrl(r.url), void copy(r.url)), onError: (err) => toast.error(errorMessage(err)) },
              );
            }}
          >
            <Field label="Lock to an email (optional)" htmlFor={`lock-${page.accountId}`} className="min-w-56 flex-1">
              <Input id={`lock-${page.accountId}`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Anyone with the link" />
            </Field>
            <Button type="submit" size="sm" disabled={issue.isPending}>
              <KeyRound /> {page.status === 'link_open' ? 'New claim link' : 'Make claim link'}
            </Button>
          </form>
          {page.status === 'link_open' && !url && <p className="text-xs text-muted-foreground">A new link replaces the one already sent.</p>}
          {url && (
            <div className="flex items-center gap-2">
              <Input readOnly aria-label="Claim link" value={url} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
              <Button type="button" size="icon" variant="outline" aria-label="Copy claim link" onClick={() => copy(url)}>
                <Copy />
              </Button>
            </div>
          )}
          {url && <p className="text-xs text-muted-foreground">Shown once. Send it to them directly; it works one time.</p>}
        </div>
      )}
    </li>
  );
}
