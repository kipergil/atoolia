import { Building2, Moon, Sun, UserCog } from 'lucide-react';
import { WorkspaceRole } from '@shared/enums';
import { can, type WorkspaceAction } from '@shared/workspaces';
import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Link, useLocation, useSearch } from 'wouter';
import { Button } from '@/components/ui/button';
import { ProfileLink } from '@/components/ProfileLink';
import { AccountButton } from '@/lib/auth';
import { managedPage, setManagedPage } from '@/lib/curation';
import { useFeedback, useMe } from '@/lib/hooks';
import { ApiRequestError, queryClient } from '@/lib/queryClient';
import { toggleTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';

export function Wordmark({ className }: { className?: string }) {
  return (
    <Link href="/" className={cn('pressable inline-flex items-center gap-2 font-display text-xl font-semibold', className)}>
      <span aria-hidden className="grid h-6 w-6 place-items-center rounded-[5px] bg-foreground">
        <span className="h-3 w-3 rounded-[2px] bg-accent" />
      </span>
      Atoolia
    </Link>
  );
}

export function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  return (
    <Button variant="ghost" size="icon" aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} onClick={() => setDark(toggleTheme())}>
      {dark ? <Sun /> : <Moon />}
    </Button>
  );
}

/** Each section, with what a workspace role needs to see it. A person's own account sees them all. */
const NAV: { href: string; label: string; needs: WorkspaceAction }[] = [
  { href: '/dashboard', label: 'Projects', needs: 'dashboard' },
  { href: '/dashboard/categories', label: 'Categories', needs: 'catalog.manage' },
  { href: '/dashboard/page', label: 'Your page', needs: 'page.manage' },
  { href: '/dashboard/preview', label: 'Preview', needs: 'dashboard' },
  { href: '/dashboard/feedback', label: 'Feedback', needs: 'catalog.manage' },
  { href: '/dashboard/members', label: 'Members', needs: 'members.manage' },
  { href: '/dashboard/workspaces', label: 'Workspaces', needs: 'dashboard' },
  { href: '/dashboard/billing', label: 'Plan', needs: 'dashboard' },
];

/** The member area frame: wordmark, section nav, and the always-visible public link. */
export function AppShell({ children }: { children: ReactNode }) {
  const [location, navigate] = useLocation();
  const search = useSearch();
  const me = useMe();
  const managing = me.data?.managing ? managedPage() : null;
  const workspace = me.data?.workspace ?? null;
  const nav = NAV.filter((item) => {
    if (workspace) return item.href !== '/dashboard/billing' && item.href !== '/dashboard/workspaces' && can(workspace.role, item.needs);
    if (managing) return item.href !== '/dashboard/billing' && item.href !== '/dashboard/members' && item.href !== '/dashboard/workspaces';
    return item.href !== '/dashboard/members';
  })
    .map((item) => (workspace && item.href === '/dashboard/page' ? { ...item, label: 'Workspace page' } : item))
    .concat(me.data?.isAdmin && !managing ? [{ href: '/dashboard/curated', label: 'Curated', needs: 'dashboard' }] : []);

  const stopManaging = (to = managedPage()?.workspace ? '/dashboard/workspaces' : '/dashboard/curated') => {
    setManagedPage(null);
    queryClient.clear();
    navigate(to);
  };
  // The page was claimed (or is no longer curated) while being managed: back to the admin's own account.
  useEffect(() => {
    if (managedPage() && me.error instanceof ApiRequestError && me.error.status === 403) {
      toast.info(
        managedPage()?.workspace
          ? 'You no longer have access to that workspace, so you are back on your own account.'
          : 'That page has been claimed by its owner, so you are back on your own account.',
      );
      stopManaging();
    }
  }, [me.error]);
  useEffect(() => {
    if (new URLSearchParams(search).get('claimed') === '1') {
      toast.success('The page is yours now. Edit anything you like.');
      navigate('/dashboard', { replace: true });
    }
  }, [search]);

  // Only roles that may read feedback ask for it.
  const feedback = useFeedback(Boolean(me.data) && (!workspace || can(workspace.role, 'catalog.manage')));
  const unread = feedback.data?.filter((f) => f.status === 'new').length ?? 0;
  const isActive = (href: string) => (href === '/dashboard' ? location === href || location.startsWith('/dashboard/projects') : location.startsWith(href));

  return (
    <div className="min-h-dvh">
      {(managing || workspace) && (
        <div role="status" className="bg-foreground text-background">
          <div className="container flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span className="flex items-center gap-2">
              {workspace ? (
                <>
                  <Building2 aria-hidden className="h-4 w-4" />
                  Workspace <span className="font-semibold">{workspace.name}</span>
                  <span className="rounded bg-background/15 px-1.5 text-xs">{WorkspaceRole.labels[workspace.role]}</span>
                </>
              ) : (
                <>
                  <UserCog aria-hidden className="h-4 w-4" />
                  Editing <span className="font-semibold">{managing?.displayName}</span>&rsquo;s page for them
                </>
              )}
            </span>
            <button type="button" onClick={() => stopManaging()} className="pressable rounded px-2 py-1 font-semibold underline underline-offset-4 hover:bg-background/10">
              Back to my account
            </button>
          </div>
        </div>
      )}
      <header className="sticky top-0 z-sticky border-b bg-background/85 backdrop-blur">
        <div className="container flex h-14 items-center justify-between gap-4">
          <Wordmark className="shrink-0" />
          <div className="flex min-w-0 items-center gap-1">
            {me.data && <ProfileLink username={me.data.profile.username} />}
            <ThemeToggle />
            <AccountButton />
          </div>
        </div>
        <nav aria-label="Sections" className="container -mb-px flex gap-1 overflow-x-auto">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive(item.href) ? 'page' : undefined}
              className={cn(
                'pressable flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm',
                isActive(item.href) ? 'border-foreground font-semibold' : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {item.label}
              {item.href === '/dashboard/feedback' && unread > 0 && (
                <span className="tabular rounded-full bg-accent px-1.5 text-xs font-semibold text-accent-foreground">{unread}</span>
              )}
            </Link>
          ))}
        </nav>
      </header>
      <main className="container py-8 sm:py-10">{children}</main>
      <footer className="container border-t py-6 text-center text-xs text-muted-foreground">
        <a href="/terms.html" className="hover:text-foreground">Terms &amp; refunds</a>
      </footer>
    </div>
  );
}

export function PageHeader({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-3xl font-semibold sm:text-4xl">{title}</h1>
        {description && <p className="mt-2 max-w-prose text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}

/** "3 / 6" with a bar. Reads the same limits the server enforces. */
export function UsageMeter({ label, used, max }: { label: string; used: number; max: number }) {
  const ratio = Math.min(1, max ? used / max : 0);
  return (
    <div className="min-w-[9rem]">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="tabular font-medium">
          {used.toLocaleString()} / {max.toLocaleString()}
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={label} aria-valuenow={used} aria-valuemin={0} aria-valuemax={max}>
        <div className={cn('h-full rounded-full', ratio >= 1 ? 'bg-warning' : 'bg-primary')} style={{ width: `${ratio * 100}%` }} />
      </div>
    </div>
  );
}
