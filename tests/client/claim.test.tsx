import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClaimBar, usePageClaim } from '@/components/ClaimBar';
function Bar({ username }: { username: string }) {
  return <ClaimBar claim={usePageClaim(username)} />;
}
import { managedPage, pendingClaim, setManagedPage, setPendingClaim } from '@/lib/curation';
import { api, setTokenSource } from '@/lib/queryClient';
import Claim from '@/pages/Claim';

const session = vi.hoisted(() => ({ signedIn: false }));
vi.mock('@/lib/auth', () => ({ useSession: () => ({ isLoaded: true, isSignedIn: session.signedIn }) }));

const TOKEN = 'tok_abcdefghijklmnopqrstuvwxyz0123456789';
type Call = { url: string; method: string; headers: Record<string, string>; body: any };
function serve(answer: (c: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const call = { url, method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const { status = 200, body } = answer(call);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  return calls;
}
const mount = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const valid = { body: { username: 'halil-turkmen', displayName: 'Halil Türkmen', emailLocked: false } };

beforeEach(() => {
  session.signedIn = false;
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});
afterEach(() => {
  vi.unstubAllGlobals();
  setTokenSource(null);
});

describe('the claim bar', () => {
  it('picks the token out of #claim=, takes it out of the address bar, and offers to claim', async () => {
    window.history.replaceState(null, '', `/u/halil-turkmen#claim=${TOKEN}`);
    const calls = serve(() => valid);
    mount(<Bar username="halil-turkmen" />);
    expect(await screen.findByRole('link', { name: 'Claim this page' })).toHaveAttribute('href', '/claim');
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/u/halil-turkmen');
    expect(pendingClaim()).toEqual({ token: TOKEN, username: 'halil-turkmen' });
    // Checked with a POST body, never a URL.
    expect(calls[0]).toMatchObject({ url: '/api/claims/check', method: 'POST', body: { token: TOKEN } });
  });

  it('a link kept for one page does not show on another maker’s page', async () => {
    setPendingClaim({ token: TOKEN, username: 'halil-turkmen' });
    const calls = serve(() => valid);
    mount(<Bar username="someone-else" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toHaveLength(0);
    expect(screen.queryByRole('link', { name: 'Claim this page' })).not.toBeInTheDocument();
  });

  it('shows nothing without a link, or when the link is no longer valid', async () => {
    serve(() => valid);
    const { unmount } = mount(<Bar username="halil-turkmen" />);
    expect(screen.queryByRole('link', { name: 'Claim this page' })).not.toBeInTheDocument();
    unmount();

    window.history.replaceState(null, '', `/u/halil-turkmen#claim=${TOKEN}`);
    const calls = serve(() => ({ status: 410, body: { error: 'This claim link is not valid.', code: 'claim_invalid' } }));
    mount(<Bar username="halil-turkmen" />);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(screen.queryByRole('link', { name: 'Claim this page' })).not.toBeInTheDocument();
  });
});

describe('the claim page', () => {
  it('signed out: create an account or sign in, coming back here afterwards', async () => {
    setPendingClaim({ token: TOKEN, username: 'halil-turkmen' });
    serve(() => valid);
    mount(<Claim />);
    expect(await screen.findByRole('heading', { name: 'Claim Halil Türkmen’s page' })).toBeInTheDocument();
    const back = encodeURIComponent(`${window.location.origin}/claim`);
    expect(screen.getByRole('link', { name: 'Create my account' })).toHaveAttribute('href', `/sign-up?redirect_url=${back}`);
    expect(screen.getByRole('link', { name: 'I already have one' })).toHaveAttribute('href', `/sign-in?redirect_url=${back}`);
  });

  it('signed in: one click claims it and the kept token is forgotten', async () => {
    session.signedIn = true;
    setPendingClaim({ token: TOKEN, username: 'halil-turkmen' });
    const calls = serve((c) => (c.url === '/api/claims/redeem' ? { body: { username: 'halil-turkmen' } } : valid));
    const user = userEvent.setup();
    mount(<Claim />);
    await user.click(await screen.findByRole('button', { name: /Claim this page/ }));
    await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
    expect(calls.find((c) => c.url === '/api/claims/redeem')).toMatchObject({ method: 'POST', body: { token: TOKEN } });
    expect(pendingClaim()).toBeNull();
  });

  it('says why when the link is for another email', async () => {
    session.signedIn = true;
    setPendingClaim({ token: TOKEN, username: 'halil-turkmen' });
    serve((c) =>
      c.url === '/api/claims/redeem'
        ? { status: 403, body: { error: 'This link is for a different email. Sign in with the address it was sent to.', code: 'email_mismatch' } }
        : { body: { ...valid.body, emailLocked: true } },
    );
    const user = userEvent.setup();
    mount(<Claim />);
    expect(await screen.findByText(/Use the email address this link was sent to/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Claim this page/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This link is for a different email');
    expect(pendingClaim()).not.toBeNull();
  });

  it('with no link in progress, says so', () => {
    serve(() => valid);
    mount(<Claim />);
    expect(screen.getByRole('heading', { name: 'No page to claim' })).toBeInTheDocument();
  });
});

describe('managing a curated page', () => {
  it('signed-in calls carry x-act-as while an admin manages a page, and stop when they leave', async () => {
    setTokenSource(async () => 'session-token');
    const calls = serve(() => ({ body: {} }));
    setManagedPage({ accountId: 'acc-1', username: 'halil-turkmen', displayName: 'Halil Türkmen' });
    await api('/projects');
    expect(calls[0].headers['x-act-as']).toBe('acc-1');
    setManagedPage(null);
    expect(managedPage()).toBeNull();
    await api('/projects');
    expect(calls[1].headers['x-act-as']).toBeUndefined();
  });
});
