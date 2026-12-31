import { clerkNeeded, hasClerkSession, isPublicPath } from '../../client/src/lib/auth-gate';

describe('when a page loads Clerk', () => {
  it('public pages are the home page and members’ pages, nothing else', () => {
    for (const p of ['/', '/u/ada', '/u/ada/', '/u/ada/my-tool']) expect(isPublicPath(p)).toBe(true);
    for (const p of ['/dashboard', '/dashboard/projects/1', '/sign-in', '/sign-up/verify', '/claim', '/invite', '/u/ada/x/y', '/u']) {
      expect(isPublicPath(p)).toBe(false);
    }
  });

  it('reads Clerk’s session cookie: absent or 0 is signed out, a timestamp is maybe signed in', () => {
    expect(hasClerkSession('')).toBe(false);
    expect(hasClerkSession('theme=dark; __client_uat=0')).toBe(false);
    expect(hasClerkSession('__client_uat_Ab12-x=0; other=1')).toBe(false);
    expect(hasClerkSession('a=b; __client_uat=1798700000')).toBe(true);
    expect(hasClerkSession('__client_uat_Ab12-x=1798700000')).toBe(true);
    expect(hasClerkSession('my__client_uat=1798700000; __client_uatx=5')).toBe(false);
  });

  it('a signed-out visitor to a public page skips Clerk; everyone else gets it', () => {
    expect(clerkNeeded('/u/ada', '__client_uat=0')).toBe(false);
    expect(clerkNeeded('/', '')).toBe(false);
    expect(clerkNeeded('/u/ada', '__client_uat=1798700000')).toBe(true);
    expect(clerkNeeded('/dashboard', '')).toBe(true);
    expect(clerkNeeded('/sign-in', '__client_uat=0')).toBe(true);
  });
});
