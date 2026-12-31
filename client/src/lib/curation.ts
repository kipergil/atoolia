/**
 * Two small pieces of tab-local state:
 * - which account the dashboard works on, when not the person's own: a curated
 *   page an admin manages, or a workspace they belong to (sent as x-act-as);
 * - a claim token picked up from a #claim= link, kept for the sign-in round trip.
 * sessionStorage: it ends with the tab and never leaves the browser.
 */

export interface ManagedPage {
  accountId: string;
  username: string;
  displayName: string;
  /** Set when the page is a workspace the person belongs to, rather than a curated page. */
  workspace?: boolean;
}

const MANAGE_KEY = 'atoolia-manage';
const CLAIM_KEY = 'atoolia-claim';

function read<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    if (value == null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage off: the feature simply does not persist */
  }
}

export const managedPage = () => read<ManagedPage>(MANAGE_KEY);
export const setManagedPage = (page: ManagedPage | null) => write(MANAGE_KEY, page);

export interface PendingClaim {
  token: string;
  username: string;
}
export const pendingClaim = () => read<PendingClaim>(CLAIM_KEY);
export const setPendingClaim = (claim: PendingClaim | null) => write(CLAIM_KEY, claim);

/**
 * Reads a #claim=TOKEN from the address, keeps it, and takes it out of the
 * address bar at once, so it is not copied, bookmarked or shown in a screenshot.
 */
export function takeClaimFromUrl(username: string): PendingClaim | null {
  const match = window.location.hash.match(/(?:^#|&)claim=([\w-]{20,200})/);
  if (match) {
    const claim = { token: match[1], username };
    setPendingClaim(claim);
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    return claim;
  }
  const kept = pendingClaim();
  return kept && kept.username === username ? kept : null;
}

/** A workspace invitation token from an /invite#token= link, kept across the sign-up round trip. */
const INVITE_KEY = 'atoolia-invite';
export const pendingInvite = () => read<string>(INVITE_KEY);
export const setPendingInvite = (token: string | null) => write(INVITE_KEY, token);
export function takeInviteFromUrl(): string | null {
  const match = window.location.hash.match(/(?:^#|&)token=([\w-]{20,200})/);
  if (match) {
    setPendingInvite(match[1]);
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    return match[1];
  }
  return pendingInvite();
}
