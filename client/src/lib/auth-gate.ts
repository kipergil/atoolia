/**
 * Decides whether a page needs Clerk. Pure: no Clerk, no React.
 *
 * Public pages (the home page and members' /u/ pages) work signed out, so a
 * visitor with no session never downloads Clerk there. Clerk keeps a readable
 * `__client_uat` cookie (sometimes with a suffix): "0" or absent means nobody
 * is signed in, any other value is the time of the last sign-in.
 */

const PUBLIC_PATHS = [/^\/$/, /^\/u\/[^/]+\/?$/, /^\/u\/[^/]+\/[^/]+\/?$/];

export const isPublicPath = (path: string) => PUBLIC_PATHS.some((re) => re.test(path));

export function hasClerkSession(cookie: string): boolean {
  for (const part of cookie.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (/^__client_uat(_[\w-]+)?$/.test(name ?? '') && rest.join('=') !== '' && rest.join('=') !== '0') return true;
  }
  return false;
}

/** Load Clerk on any page that is not public, and on public pages only for someone who may be signed in. */
export const clerkNeeded = (path: string, cookie: string) => !isPublicPath(path) || hasClerkSession(cookie);
