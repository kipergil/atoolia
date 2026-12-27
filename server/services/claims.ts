import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { ClaimCheck, CuratedPage, CuratedStatus } from '../../shared/types';
import { isUniqueViolation, type ClaimRow, type Storage, type UserRow } from '../storage';
import { AppError, forbidden, notFound } from './errors';
import { ensureProfile, type Identity } from './users';

/**
 * Curated pages: an admin sets a page up, then sends its owner a one-time link
 * (https://…/u/name#claim=TOKEN). The owner signs in and the page becomes theirs.
 *
 * - Only a SHA-256 hash of a token is stored, so the database alone cannot claim.
 * - A link is single-use, expires, and making a new one revokes the old.
 * - An optional email lock: only a signed-in owner whose VERIFIED email matches may claim.
 * - Claiming never overwrites anyone's work: a claimer who already has projects is refused;
 *   a blank account (made by sign-up a moment earlier) is moved aside, not deleted.
 */

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const DAY = 24 * 60 * 60 * 1000;

const NOT_VALID = 'This claim link is not valid. It may have expired, been used, or been replaced by a newer one.';

export function requireAdmin(user: UserRow) {
  if (!user.is_admin) throw forbidden('Admins only');
}

/** Admin: a new curated account with its page (unlisted) and the starter categories. */
export async function createCuratedPage(storage: Storage, admin: UserRow, input: { displayName: string; username: string }) {
  requireAdmin(admin);
  if (await storage.getProfileByUsername(input.username)) throw new AppError(409, 'username_taken', 'That username is taken');
  const user = await storage.createUser({ external_user_id: `curated_${randomUUID()}`, email: null, name: input.displayName, curated: true });
  const profile = await ensureProfile(storage, user);
  await storage.updateProfile(profile.id, { username: input.username, display_name: input.displayName, listed: false });
  return { accountId: user.id, username: input.username };
}

async function curatedAccount(storage: Storage, accountId: string): Promise<UserRow> {
  const account = await storage.getUserById(accountId);
  if (!account || !account.curated) throw notFound('No curated page with that id');
  return account;
}

const isOpen = (c: ClaimRow, now: number) => !c.used_at && !c.revoked_at && (!c.expires_at || Date.parse(c.expires_at) > now);

async function revokeOpen(storage: Storage, accountId: string) {
  const now = Date.now();
  for (const c of await storage.listClaims([accountId])) {
    if (!c.used_at && !c.revoked_at) await storage.updateClaim(c.id, { revoked_at: new Date(now).toISOString() });
  }
}

/** Admin: a fresh link. Any earlier unused link for this page stops working. The token is returned once and never stored. */
export async function issueClaimLink(storage: Storage, admin: UserRow, accountId: string, opts: { email?: string; days: number }) {
  requireAdmin(admin);
  await curatedAccount(storage, accountId);
  await revokeOpen(storage, accountId);
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + opts.days * DAY).toISOString();
  await storage.createClaim({ account: accountId, token_hash: hashToken(token), email: opts.email ?? null, expires_at: expiresAt, created_by: admin.id });
  return { token, expiresAt };
}

export async function revokeClaimLinks(storage: Storage, admin: UserRow, accountId: string) {
  requireAdmin(admin);
  await curatedAccount(storage, accountId);
  await revokeOpen(storage, accountId);
}

export async function listCuratedPages(storage: Storage, admin: UserRow): Promise<CuratedPage[]> {
  requireAdmin(admin);
  const users = await storage.listCuratedUsers();
  const claims = await storage.listClaims(users.map((u) => u.id));
  const now = Date.now();
  return Promise.all(
    users.map(async (u) => {
      const [profile, projectCount] = await Promise.all([storage.getProfileByOwner(u.id), storage.countProjects(u.id)]);
      const latest = claims.find((c) => c.account === u.id && !c.revoked_at && !c.used_at);
      const status: CuratedStatus = !u.curated ? 'claimed' : !latest ? 'no_link' : isOpen(latest, now) ? 'link_open' : 'link_expired';
      return {
        accountId: u.id,
        username: profile?.username ?? '',
        displayName: profile?.display_name ?? u.name ?? '',
        tier: u.tier ?? 'free',
        projectCount,
        status,
        lockedTo: status === 'link_open' ? latest?.email ?? null : null,
        expiresAt: status === 'link_open' || status === 'link_expired' ? latest?.expires_at ?? null : null,
        claimedAt: u.claimed_at ?? null,
      };
    }),
  );
}

async function openClaim(storage: Storage, token: string) {
  const claim = await storage.getClaimByHash(hashToken(token));
  if (!claim || !isOpen(claim, Date.now())) throw new AppError(410, 'claim_invalid', NOT_VALID);
  const account = await storage.getUserById(claim.account);
  if (!account?.curated) throw new AppError(410, 'claim_invalid', NOT_VALID);
  const profile = await storage.getProfileByOwner(account.id);
  if (!profile) throw new AppError(410, 'claim_invalid', NOT_VALID);
  return { claim, account, profile };
}

/** Public: whose page a link is for. Nothing more (no email, no expiry). */
export async function checkClaim(storage: Storage, token: string): Promise<ClaimCheck> {
  const { claim, profile } = await openClaim(storage, token);
  return { username: profile.username, displayName: profile.display_name, emailLocked: Boolean(claim.email) };
}

/**
 * Signed in: the page becomes the caller's. `identity` must come fresh from
 * Clerk (its verified email decides an email-locked link).
 */
export async function redeemClaim(storage: Storage, identity: Identity, token: string): Promise<{ username: string }> {
  const { claim, account, profile } = await openClaim(storage, token);

  if (claim.email) {
    const email = identity.email?.trim().toLowerCase();
    if (!identity.emailVerified || email !== claim.email.toLowerCase()) {
      throw new AppError(403, 'email_mismatch', 'This link is for a different email. Sign in with the address it was sent to.');
    }
  }

  const current = await storage.getUserByExternalId(identity.externalId);
  if (current && current.id !== account.id) {
    if ((await storage.countProjects(current.id)) > 0) {
      throw new AppError(409, 'already_has_page', 'You already have a page with projects, so this one cannot be attached to your account. Ask the person who sent the link.');
    }
  }

  // Use the link first: a second redeem now fails before anything else changes.
  await storage.updateClaim(claim.id, { used_at: new Date().toISOString(), used_by: identity.externalId });
  const after = await storage.getClaim(claim.id);
  if (after?.used_by !== identity.externalId) throw new AppError(410, 'claim_invalid', NOT_VALID);

  if (current && current.id !== account.id) await retireBlank(storage, current, identity.externalId);

  const takeOver = () =>
    storage.updateUserClaim(account.id, {
      external_user_id: identity.externalId,
      email: identity.email,
      name: account.name || identity.name,
      curated: false,
      claimed_at: new Date().toISOString(),
    });
  try {
    await takeOver();
  } catch (error) {
    // Clerk's sign-up webhook made a blank account for this id a moment ago: move it aside and finish.
    if (!isUniqueViolation(error)) throw error;
    const late = await storage.getUserByExternalId(identity.externalId);
    if (!late || late.id === account.id || (await storage.countProjects(late.id)) > 0) throw error;
    await retireBlank(storage, late, identity.externalId);
    await takeOver();
  }
  return { username: profile.username };
}

/** The blank account sign-up made: its Clerk id is freed and its page hidden. Moved aside, never deleted. */
async function retireBlank(storage: Storage, blank: UserRow, externalId: string) {
  await storage.updateUserClaim(blank.id, { external_user_id: `retired_${externalId}_${Date.now()}` });
  const page = await storage.getProfileByOwner(blank.id);
  if (page) await storage.updateProfile(page.id, { username: `retired-${randomBytes(4).toString('hex')}`, is_public: false, listed: false });
}
