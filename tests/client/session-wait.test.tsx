import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { usePortfolio } from '@/lib/hooks';
import { setTokenSource } from '@/lib/queryClient';

const session = vi.hoisted(() => ({ isLoaded: false, isSignedIn: false }));
vi.mock('@/lib/auth', () => ({ useSession: () => ({ ...session }) }));

function Probe() {
  const q = usePortfolio('ada');
  return <p>{q.isPending ? 'waiting' : `got ${(q.data as unknown as { who: string }).who}`}</p>;
}

describe('a public page and the sign-in state', () => {
  it('does not ask for the page until sign-in is known, then asks once with the member’s token', async () => {
    const calls: { url: string; auth?: string }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const auth = (init.headers as Record<string, string> | undefined)?.Authorization;
      calls.push({ url, auth });
      return new Response(JSON.stringify({ who: auth ? 'member view' : 'public view' }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>);
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toEqual([]);
    expect(screen.getByText('waiting')).toBeInTheDocument();

    // Clerk has loaded and the visitor is signed in.
    setTokenSource(async () => 'tok');
    Object.assign(session, { isLoaded: true, isSignedIn: true });
    rerender(<QueryClientProvider client={client}><Probe /></QueryClientProvider>);
    expect(await screen.findByText('got member view')).toBeInTheDocument();
    expect(calls).toEqual([{ url: '/api/public/u/ada', auth: 'Bearer tok' }]);
    setTokenSource(null);
    vi.unstubAllGlobals();
  });
});
