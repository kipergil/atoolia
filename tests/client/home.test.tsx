import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DirectoryMaker, DirectoryProject } from '@shared/types';
import Home from '@/pages/Home';

const session = vi.hoisted(() => ({ signedIn: false }));
vi.mock('@/lib/auth', () => ({ useSession: () => ({ isLoaded: true, isSignedIn: session.signedIn }), AccountButton: () => null }));

const tile = (title: string, over: Partial<DirectoryProject> = {}): DirectoryProject => ({
  id: title, title, slug: title.toLowerCase(), summary: null, kind: 'app', image: null, dateCreated: null, picked: false,
  maker: { username: 'ada', displayName: 'Ada Lovelace', avatar: null }, ...over,
});
const maker: DirectoryMaker = { username: 'bob', displayName: 'Bob Builder', headline: 'Power BI', avatar: null, projectCount: 3, previews: [] };

const calls: { url: URL; method: string; body: unknown }[] = [];
function serve(answer: (url: URL) => unknown) {
  const urls: URL[] = [];
  calls.length = 0;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://localhost');
    urls.push(url);
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(answer(url)), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  return urls;
}
const directoryCalls = (urls: URL[], tab: string) => urls.filter((u) => u.pathname === `/api/directory/${tab}`);
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Home /></QueryClientProvider>);

beforeEach(() => {
  session.signedIn = false;
  window.history.replaceState(null, '', '/');
});
afterEach(() => vi.unstubAllGlobals());

describe('home directory', () => {
  it('lists projects with who made them, linking to the project and to the maker', async () => {
    serve(() => ({ items: [tile('Sales Board', { slug: 'sales-board', summary: 'Weekly numbers', kind: 'dashboard' })], hasMore: false }));
    mount();
    const link = await screen.findByRole('link', { name: 'Sales Board' });
    expect(link).toHaveAttribute('href', '/u/ada/sales-board');
    expect(screen.getByRole('link', { name: /Ada Lovelace/ })).toHaveAttribute('href', '/u/ada');
    expect(screen.getByText('Weekly numbers')).toBeInTheDocument();
  });

  it('typing searches (after a pause) and puts the search in the address bar', async () => {
    const urls = serve((u) => ({ items: u.searchParams.get('q') === 'sales' ? [tile('Sales Board')] : [tile('Zebra')], hasMore: false }));
    const user = userEvent.setup();
    mount();
    await screen.findByRole('link', { name: 'Zebra' });
    await user.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'sales');
    await screen.findByRole('link', { name: 'Sales Board' });
    expect(directoryCalls(urls, 'projects').at(-1)!.searchParams.get('q')).toBe('sales');
    expect(window.location.search).toBe('?q=sales&tab=projects');
    expect(screen.getByRole('tab', { name: 'All projects' })).toHaveAttribute('aria-selected', 'true');
    // One request for the finished word, not one per keystroke.
    expect(directoryCalls(urls, 'projects').filter((u) => u.searchParams.has('q'))).toHaveLength(1);
  });

  it('a kind chip narrows the projects', async () => {
    window.history.replaceState(null, '', '/?tab=projects');
    const urls = serve(() => ({ items: [tile('Any')], hasMore: false }));
    const user = userEvent.setup();
    mount();
    await screen.findByRole('link', { name: 'Any' });
    await user.click(screen.getByRole('button', { name: 'Dashboard' }));
    await waitFor(() => expect(directoryCalls(urls, 'projects').at(-1)!.searchParams.get('kind')).toBe('dashboard'));
    expect(screen.getByRole('button', { name: 'Dashboard' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('the Makers tab browses people instead', async () => {
    const urls = serve((u) => (u.pathname.endsWith('/makers') ? { items: [maker], hasMore: false } : { items: [], hasMore: false }));
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('tab', { name: 'Makers' }));
    const link = await screen.findByRole('link', { name: /Bob Builder/ });
    expect(link).toHaveAttribute('href', '/u/bob');
    expect(link).toHaveTextContent('3 projects');
    expect(directoryCalls(urls, 'makers')).toHaveLength(1);
    expect(window.location.search).toBe('?tab=makers');
    // Opening a maker carries the way back, for the profile's "Back to makers".
    await user.click(link);
    expect(window.location.pathname).toBe('/u/bob');
    expect(window.history.state).toEqual({ fromDirectory: '/?tab=makers' });
  });

  it('loads more when there is more', async () => {
    window.history.replaceState(null, '', '/?tab=projects');
    const urls = serve((u) => (u.searchParams.get('page') === '2' ? { items: [tile('Second')], hasMore: false } : { items: [tile('First')], hasMore: true }));
    const user = userEvent.setup();
    mount();
    await screen.findByRole('link', { name: 'First' });
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await screen.findByRole('link', { name: 'Second' });
    expect(screen.getByRole('link', { name: 'First' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    expect(directoryCalls(urls, 'projects').map((u) => u.searchParams.get('page'))).toEqual(['1', '2']);
  });

  it('an empty directory invites visitors to be first', async () => {
    window.history.replaceState(null, '', '/?tab=projects');
    serve(() => ({ items: [], hasMore: false }));
    mount();
    expect(await screen.findByText('The directory is just opening.')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Get your page' }).map((a) => a.getAttribute('href'))).toEqual(['/sign-up', '/sign-up']);
  });

  it('an empty search says nothing matched, and starts from the address bar', async () => {
    window.history.replaceState(null, '', '/?q=zzz');
    const urls = serve(() => ({ items: [], hasMore: false }));
    mount();
    expect(await screen.findByText('Nothing matches.')).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search projects' })).toHaveValue('zzz');
    expect(directoryCalls(urls, 'projects')[0].searchParams.get('q')).toBe('zzz');
  });

  it('opens on Featured: only the apps admins picked', async () => {
    const urls = serve((u) => ({ items: u.pathname.endsWith('/featured') ? [tile('Picked app', { picked: true })] : [tile('Everything else')], hasMore: false }));
    mount();
    expect(await screen.findByRole('link', { name: 'Picked app' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Featured' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('link', { name: 'Everything else' })).not.toBeInTheDocument();
    expect(directoryCalls(urls, 'featured')).toHaveLength(1);
    expect(directoryCalls(urls, 'projects')).toHaveLength(0);
  });

  it('with nothing featured yet, points to All projects', async () => {
    const urls = serve((u) => ({ items: u.pathname.endsWith('/featured') ? [] : [tile('Listed app')], hasMore: false }));
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole('button', { name: 'Browse all projects' }));
    expect(await screen.findByRole('link', { name: 'Listed app' })).toBeInTheDocument();
    expect(window.location.search).toBe('?tab=projects');
    expect(directoryCalls(urls, 'projects')).toHaveLength(1);
  });

  it('visitors and members get no feature button; admins can feature a project', async () => {
    serve(() => ({ items: [tile('Board', { id: 'p1' })], hasMore: false }));
    const { unmount } = mount();
    await screen.findByRole('link', { name: 'Board' });
    expect(screen.queryByRole('button', { name: /Feature Board/ })).not.toBeInTheDocument();
    unmount();

    session.signedIn = true;
    window.history.replaceState(null, '', '/?tab=projects');
    serve((u) => (u.pathname === '/api/me' ? { isAdmin: true, profile: { isPublic: true, listed: true } } : u.pathname.startsWith('/api/admin') ? { picked: true } : { items: [tile('Board', { id: 'p1' })], hasMore: false }));
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole('button', { name: 'Feature Board on the home page' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.url.pathname).toBe('/api/admin/projects/p1/home-pick');
    expect(put.body).toEqual({ picked: true });
  });

  it('a member who is not an admin sees no feature button', async () => {
    session.signedIn = true;
    window.history.replaceState(null, '', '/?tab=projects');
    serve((u) => (u.pathname === '/api/me' ? { isAdmin: false, profile: { isPublic: true, listed: true } } : { items: [tile('Board')], hasMore: false }));
    mount();
    await screen.findByRole('link', { name: 'Board' });
    await waitFor(() => expect(calls.some((c) => c.url.pathname === '/api/me')).toBe(true));
    expect(screen.queryByRole('button', { name: /Feature Board/ })).not.toBeInTheDocument();
  });
});
