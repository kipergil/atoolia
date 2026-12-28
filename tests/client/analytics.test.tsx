import { isNewAccount, maskPath, track } from '@/lib/analytics';

afterEach(() => {
  delete window.umami;
  window.history.replaceState(null, '', '/');
});

test('member names and project ids stay out of event addresses', () => {
  expect(maskPath('/u/ayse')).toBe('/u/:username');
  expect(maskPath('/u/ayse/my-app')).toBe('/u/:username/:project');
  expect(maskPath('/dashboard/projects/42')).toBe('/dashboard/projects/:id');
  expect(maskPath('/dashboard/billing')).toBe('/dashboard/billing');
});

test('an event carries its name and labels, not the query', () => {
  const sent: Record<string, unknown>[] = [];
  window.umami = { track: (build) => sent.push(build({ url: '/u/ayse?x=1', title: 'Ayse' })) };
  window.history.replaceState(null, '', '/u/ayse?x=1');
  track('share', { method: 'copy' });
  expect(sent).toEqual([{ url: '/u/:username', title: '', referrer: '', name: 'share', data: { method: 'copy' } }]);
});

test('an account counts as new for two minutes', () => {
  const now = Date.now();
  expect(isNewAccount(now - 10_000, now)).toBe(true);
  expect(isNewAccount(now - 600_000, now)).toBe(false);
  expect(isNewAccount(null, now)).toBe(false);
});
