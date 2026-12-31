import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import type { WorkspaceRole } from '@shared/enums';
import { AppShell } from '@/components/AppShell';
import { takeInviteFromUrl } from '@/lib/curation';
import Dashboard from '@/pages/Dashboard';

vi.mock('@/lib/auth', () => ({ useSession: () => ({ isLoaded: true, isSignedIn: true }), AccountButton: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const limits = { maxProjects: 50, maxCategories: 50 };
const project = (id: string, createdBy: string) => ({
  id, title: `Tool ${id}`, slug: id, kind: 'app', status: 'published', embedEnabled: false, featured: false, visibility: 'public', createdBy, coverImage: null, autoScreenshot: null,
});

/** The browser's view of /api/me and /api/projects for someone at `role` in a workspace (null: their own account). */
function serve(role: WorkspaceRole | null) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(url);
    if (url === '/api/me')
      return json({
        id: role ? 'ws1' : 'p1', personId: 'p1', tier: 'pro', isAdmin: false, managing: Boolean(role), limits, usage: { projects: 2 },
        profile: { username: role ? 'acme' : 'ada' },
        workspace: role ? { id: 'ws1', name: 'Acme Studio', username: 'acme', role } : null,
      });
    if (url === '/api/projects') return json([project('mine', 'p1'), project('theirs', 'p2')]);
    if (url === '/api/feedback') return json([]);
    return new Response('{}', { status: 404 });
  });
  return calls;
}
const mount = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Router hook={memoryLocation({ path: '/dashboard' }).hook}>{ui}</Router>
    </QueryClientProvider>,
  );
const sections = async () => {
  const nav = await screen.findByRole('navigation', { name: 'Sections' });
  await within(nav).findByText('Projects');
  return within(nav).getAllByRole('link').map((a) => a.textContent);
};

afterEach(() => vi.unstubAllGlobals());

describe('dashboard in a workspace', () => {
  it('a contributor sees only the sections their role may use, and no feedback is asked for', async () => {
    const calls = serve('contributor');
    mount(<AppShell>x</AppShell>);
    expect(await sections()).toEqual(['Projects', 'Preview']);
    expect(await screen.findByRole('status')).toHaveTextContent('Workspace Acme Studio');
    expect(calls).not.toContain('/api/feedback');
  });

  it('an admin also runs the page and its members; Plan stays with each person', async () => {
    serve('admin');
    mount(<AppShell>x</AppShell>);
    expect(await sections()).toEqual(['Projects', 'Categories', 'Workspace page', 'Preview', 'Feedback', 'Members']);
  });

  it('on their own account a person gets Workspaces and Plan, and no Members', async () => {
    serve(null);
    mount(<AppShell>x</AppShell>);
    expect(await sections()).toEqual(['Projects', 'Categories', 'Your page', 'Preview', 'Feedback', 'Workspaces', 'Plan']);
  });

  it('a contributor can open only the projects they added, and cannot reorder', async () => {
    serve('contributor');
    mount(<Dashboard />);
    expect(await screen.findByRole('link', { name: 'Tool mine' })).toHaveAttribute('href', '/dashboard/projects/mine');
    expect(screen.queryByRole('link', { name: 'Tool theirs' })).toBeNull();
    expect(screen.getByText('Tool theirs')).toBeInTheDocument();
    expect(screen.getByText('View only')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Move .* up/ })).toBeNull();
  });

  it('an editor opens and reorders every project', async () => {
    serve('editor');
    mount(<Dashboard />);
    expect(await screen.findByRole('link', { name: 'Tool theirs' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move Tool theirs up' })).toBeInTheDocument();
  });
});

describe('invitation link', () => {
  it('takes the token out of the address bar and keeps it for the sign-up round trip', () => {
    window.history.replaceState(null, '', '/invite#token=abcdefghijklmnopqrstuvwxyz0123456789');
    expect(takeInviteFromUrl()).toBe('abcdefghijklmnopqrstuvwxyz0123456789');
    expect(window.location.hash).toBe('');
    expect(takeInviteFromUrl()).toBe('abcdefghijklmnopqrstuvwxyz0123456789');
  });
});
