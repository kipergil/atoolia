import { randomBytes, randomUUID } from 'node:crypto';
import type { WorkspaceRole } from '../../shared/enums';
import { limitsFor } from '../../shared/limits';
import type { InviteCheck, InviteResult, MyWorkspace, PendingInvite, WorkspaceAdmin, Workspaces } from '../../shared/types';
import { assignableRoles, can, canManageMember, DOMAIN_JOIN_ROLES, emailDomain, parseDomains, type WorkspaceAction } from '../../shared/workspaces';
import type { InviteRow, MemberRow, Storage, UserRow } from '../storage';
import { hashToken } from './claims';
import { AppError, badRequest, conflict, forbidden, notFound, quotaExceeded } from './errors';
import type { Identity } from './users';
import { ensureProfile } from './users';

/**
 * Workspaces: a shared account (kind 'workspace') with its own page, projects
 * and categories, managed by its members. Everything here decides WHO may act;
 * the existing project, category and page services then do the work on the
 * workspace's account exactly as they do on a person's own.
 */

export const isWorkspace = (account: UserRow | null | undefined) => account?.kind === 'workspace';

/**
 * The role `person` holds on `account`. A person is the owner of their own
 * account; an admin is the owner of a curated page nobody has claimed; on a
 * workspace it is their active membership. Otherwise null: no access.
 */
export async function roleOn(storage: Storage, person: UserRow, account: UserRow): Promise<WorkspaceRole | null> {
  if (person.id === account.id) return 'owner';
  if (account.curated && person.is_admin) return 'owner';
  if (!isWorkspace(account)) return null;
  const m = await storage.getMembership(account.id, person.id);
  return m?.status === 'active' ? m.role : null;
}

export function requireCan(role: WorkspaceRole | null, action: WorkspaceAction, ctx?: { createdByMe?: boolean }): void {
  if (!role) throw forbidden('You are not a member of this workspace');
  if (!can(role, action, ctx)) throw forbidden(`Your role (${role}) cannot do this`);
}

async function loadWorkspace(storage: Storage, id: string): Promise<UserRow> {
  const ws = await storage.getUserById(id);
  if (!isWorkspace(ws)) throw notFound('No such workspace');
  return ws!;
}

async function myRoleIn(storage: Storage, person: UserRow, wsId: string) {
  const ws = await loadWorkspace(storage, wsId);
  return { ws, role: await roleOn(storage, person, ws) };
}

const now = () => new Date().toISOString();
const isOpen = (i: InviteRow, at = Date.now()) => !i.used_at && !i.revoked_at && (!i.expires_at || Date.parse(i.expires_at) > at);

// ---- listing and creating ----------------------------------------------------------

export async function listMyWorkspaces(storage: Storage, person: UserRow, identity: Identity | null): Promise<Workspaces> {
  const memberships = await storage.listMembershipsOf(person.id);
  const accounts = await storage.getUsersByIds(memberships.map((m) => m.workspace));
  const workspaces: MyWorkspace[] = [];
  for (const m of memberships) {
    const ws = accounts.find((a) => a.id === m.workspace);
    if (!isWorkspace(ws)) continue;
    const [profile, memberCount] = await Promise.all([storage.getProfileByOwner(ws!.id), storage.countActiveMembers(ws!.id)]);
    if (!profile) continue;
    workspaces.push({ id: ws!.id, name: profile.display_name, username: profile.username, role: m.role, isPublic: Boolean(profile.is_public), memberCount });
  }
  // Invitations are matched to a person only by an email Clerk has verified.
  const invitations: PendingInvite[] = [];
  if (identity?.email && identity.emailVerified) {
    for (const inv of await storage.listOpenInvites({ email: identity.email.toLowerCase() })) {
      if (!isOpen(inv) || workspaces.some((w) => w.id === inv.workspace)) continue;
      const profile = await storage.getProfileByOwner(inv.workspace);
      if (profile) invitations.push({ id: inv.id, workspaceId: inv.workspace, workspaceName: profile.display_name, role: inv.role, expiresAt: inv.expires_at });
    }
  }
  const created = memberships.filter((m) => m.source === 'created').length;
  return { workspaces, invitations, canCreate: Math.max(0, limitsFor(person.tier).maxWorkspaces - created) };
}

export async function createWorkspace(storage: Storage, person: UserRow, input: { name: string; username: string; isPublic: boolean }) {
  if (isWorkspace(person)) throw forbidden('A workspace cannot create workspaces');
  const created = (await storage.listMembershipsOf(person.id)).filter((m) => m.source === 'created').length;
  const max = limitsFor(person.tier).maxWorkspaces;
  if (created >= max) throw quotaExceeded(`Your plan allows ${max} workspace${max === 1 ? '' : 's'}.${person.tier === 'pro' ? '' : ' Upgrade to Pro for more.'}`);
  if (await storage.getProfileByUsername(input.username)) throw new AppError(409, 'username_taken', 'That address is taken');

  // The workspace runs on its creator's plan; the Stripe webhook keeps the two in step from here on.
  const ws = await storage.createWorkspaceAccount({
    external_user_id: `workspace_${randomUUID()}`,
    email: null,
    name: input.name,
    kind: 'workspace',
    billing_owner: person.id,
    tier: person.tier ?? 'free',
  });
  const profile = await ensureProfile(storage, ws);
  await storage.updateProfile(profile.id, { username: input.username, display_name: input.name, is_public: input.isPublic, listed: false });
  await storage.createMember({ workspace: ws.id, user: person.id, role: 'owner', status: 'active', source: 'created', joined_at: now() });
  return { id: ws.id, name: input.name, username: input.username, role: 'owner' as const };
}

// ---- the admin view ----------------------------------------------------------------

async function seats(storage: Storage, ws: UserRow) {
  const [members, invites] = await Promise.all([storage.countActiveMembers(ws.id), storage.listOpenInvites({ workspace: ws.id })]);
  return { used: members + invites.filter((i) => isOpen(i)).length, max: limitsFor(ws.tier).maxMembers };
}

export async function workspaceAdmin(storage: Storage, person: UserRow, wsId: string): Promise<WorkspaceAdmin> {
  const { ws, role } = await myRoleIn(storage, person, wsId);
  requireCan(role, 'members.manage');
  const [profile, members, invites, seat] = await Promise.all([
    storage.getProfileByOwner(ws.id),
    storage.listMembers(ws.id),
    storage.listOpenInvites({ workspace: ws.id }),
    seats(storage, ws),
  ]);
  const people = await storage.getUsersByIds(members.map((m) => m.user));
  return {
    id: ws.id,
    name: profile?.display_name ?? ws.name ?? '',
    username: profile?.username ?? '',
    myRole: role!,
    joinDomains: parseDomains(ws.join_domains ?? ''),
    joinRole: ws.join_role ?? 'viewer',
    members: members
      .filter((m) => m.status !== 'removed')
      .map((m) => {
        const p = people.find((u) => u.id === m.user);
        return { id: m.id, accountId: m.user, name: p?.name ?? null, email: p?.email ?? null, role: m.role, status: m.status, source: m.source ?? 'invite', joinedAt: m.joined_at, isMe: m.user === person.id };
      }),
    invites: invites
      .filter((i) => isOpen(i))
      .map((i) => ({ id: i.id, email: i.email, role: i.role, source: i.source ?? 'invite', expiresAt: i.expires_at, invitedBy: i.invited_by, dateCreated: i.date_created })),
    seats: seat,
  };
}

export async function updateWorkspaceSettings(storage: Storage, person: UserRow, wsId: string, input: { joinDomains?: string; joinRole?: (typeof DOMAIN_JOIN_ROLES)[number] }) {
  const { ws, role } = await myRoleIn(storage, person, wsId);
  requireCan(role, 'page.manage');
  const patch: { join_domains?: string; join_role?: WorkspaceRole } = {};
  if (input.joinDomains !== undefined) patch.join_domains = parseDomains(input.joinDomains).join(', ');
  if (input.joinRole !== undefined) patch.join_role = input.joinRole;
  if (Object.keys(patch).length) await storage.updateWorkspaceSettings(ws.id, patch);
  return workspaceAdmin(storage, person, wsId);
}

// ---- invitations -------------------------------------------------------------------

/**
 * Makes one invitation per email. An email that already belongs to an active
 * member is skipped; an earlier open invitation to the same email is replaced.
 * Each token is returned once, in its link, and only its hash is kept.
 */
export async function inviteMembers(
  storage: Storage,
  person: UserRow,
  wsId: string,
  rows: { email: string; role: WorkspaceRole }[],
  opts: { source: 'invite' | 'import'; days: number; appUrl: string },
): Promise<InviteResult> {
  const { ws, role } = await myRoleIn(storage, person, wsId);
  requireCan(role, 'members.manage');
  const allowed = assignableRoles(role);
  const result: InviteResult = { issued: [], skipped: [] };

  const members = await storage.listMembers(ws.id);
  const people = await storage.getUsersByIds(members.filter((m) => m.status === 'active').map((m) => m.user));
  const memberEmails = new Set(people.map((p) => (p.email ?? '').toLowerCase()).filter(Boolean));
  const seat = await seats(storage, ws);
  const open = await storage.listOpenInvites({ workspace: ws.id });
  let used = seat.used;

  for (const row of rows) {
    const email = row.email.toLowerCase();
    if (!allowed.includes(row.role)) {
      result.skipped.push({ line: email, reason: `You cannot invite someone as ${row.role}` });
      continue;
    }
    if (memberEmails.has(email)) {
      result.skipped.push({ line: email, reason: 'Already a member' });
      continue;
    }
    const replacing = open.filter((i) => i.email === email && isOpen(i));
    if (!replacing.length && used >= seat.max) {
      result.skipped.push({ line: email, reason: `The workspace is full (${seat.max} people on its plan)` });
      continue;
    }
    for (const old of replacing) await storage.updateInvite(old.id, { revoked_at: now() });
    if (!replacing.length) used++;
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + opts.days * 86_400_000).toISOString();
    await storage.createInvite({ workspace: ws.id, email, role: row.role, source: opts.source, token_hash: hashToken(token), expires_at: expiresAt, invited_by: person.id });
    // After '#': browsers never send it to a server or put it in a Referer.
    result.issued.push({ email, role: row.role, url: `${opts.appUrl}/invite#token=${token}`, expiresAt });
  }
  return result;
}

export async function revokeInvite(storage: Storage, person: UserRow, wsId: string, inviteId: string): Promise<void> {
  const { ws, role } = await myRoleIn(storage, person, wsId);
  requireCan(role, 'members.manage');
  const inv = await storage.getInvite(inviteId);
  if (!inv || inv.workspace !== ws.id) throw notFound('No such invitation');
  if (isOpen(inv)) await storage.updateInvite(inv.id, { revoked_at: now() });
}

const NOT_VALID = 'This invitation is not valid any more. Ask for a new one.';

async function openInvite(storage: Storage, token: string) {
  const inv = await storage.getInviteByHash(hashToken(token));
  if (!inv || !isOpen(inv)) throw new AppError(410, 'invite_invalid', NOT_VALID);
  const ws = await storage.getUserById(inv.workspace);
  const profile = isWorkspace(ws) ? await storage.getProfileByOwner(inv.workspace) : null;
  if (!profile) throw new AppError(410, 'invite_invalid', NOT_VALID);
  return { inv, ws: ws!, profile };
}

/** "a…@acme.com": enough for the invitee to see which address to use, not enough to harvest. */
const maskEmail = (email: string) => {
  const [name, domain] = email.split('@');
  return `${(name ?? '').slice(0, 1)}…@${domain ?? ''}`;
};

export async function checkInvite(storage: Storage, token: string): Promise<InviteCheck> {
  const { inv, profile } = await openInvite(storage, token);
  return { workspaceName: profile.display_name, username: profile.username, role: inv.role, email: maskEmail(inv.email) };
}

async function addMember(storage: Storage, ws: UserRow, person: UserRow, role: WorkspaceRole, source: MemberRow['source'], invitedBy: string | null) {
  const existing = await storage.getMembership(ws.id, person.id);
  if (existing?.status === 'active') return existing;
  // A suspended member stays suspended: only an admin lifts that, not a fresh invitation or a company email.
  if (existing?.status === 'suspended') throw forbidden('Your access to this workspace is suspended. Ask one of its admins.');
  if (existing) return storage.updateMember(existing.id, { role, status: 'active', source, invited_by: invitedBy, joined_at: now() });
  return storage.createMember({ workspace: ws.id, user: person.id, role, status: 'active', source, invited_by: invitedBy, joined_at: now() });
}

function requireVerifiedEmail(identity: Identity, want: string) {
  if (!identity.email || !identity.emailVerified) throw new AppError(403, 'email_unverified', 'Verify your email address first, then try again.');
  if (identity.email.toLowerCase() !== want.toLowerCase()) {
    throw new AppError(403, 'email_mismatch', `This invitation is for ${maskEmail(want)}. Sign in with that address to accept it.`);
  }
}

async function redeem(storage: Storage, person: UserRow, identity: Identity, inv: InviteRow, ws: UserRow) {
  if (isWorkspace(person)) throw forbidden('A workspace cannot join a workspace');
  requireVerifiedEmail(identity, inv.email);
  const member = await addMember(storage, ws, person, inv.role, inv.source === 'import' ? 'import' : 'invite', inv.invited_by);
  await storage.updateInvite(inv.id, { used_at: now(), used_by: person.id });
  const profile = await storage.getProfileByOwner(ws.id);
  return { id: ws.id, name: profile?.display_name ?? '', username: profile?.username ?? '', role: member.role };
}

export async function acceptInviteToken(storage: Storage, person: UserRow, identity: Identity, token: string) {
  const { inv, ws } = await openInvite(storage, token);
  return redeem(storage, person, identity, inv, ws);
}

/** From the dashboard's list of invitations waiting for this person's verified email. */
export async function acceptInviteById(storage: Storage, person: UserRow, identity: Identity, inviteId: string) {
  const inv = await storage.getInvite(inviteId);
  if (!inv || !isOpen(inv)) throw new AppError(410, 'invite_invalid', NOT_VALID);
  const ws = await loadWorkspace(storage, inv.workspace);
  return redeem(storage, person, identity, inv, ws);
}

// ---- joining with a company email --------------------------------------------------

/** True when the workspace lets people with this verified email's domain join themselves. */
export function domainAllows(ws: UserRow, identity: Pick<Identity, 'email' | 'emailVerified'> | null): boolean {
  if (!identity?.email || !identity.emailVerified) return false;
  return parseDomains(ws.join_domains ?? '').includes(emailDomain(identity.email));
}

export async function joinByDomain(storage: Storage, person: UserRow, identity: Identity, wsId: string) {
  const ws = await loadWorkspace(storage, wsId);
  if (isWorkspace(person)) throw forbidden('A workspace cannot join a workspace');
  if (!domainAllows(ws, identity)) throw forbidden('This workspace does not let people with your email join themselves. Ask one of its admins for an invitation.');
  const seat = await seats(storage, ws);
  const existing = await storage.getMembership(ws.id, person.id);
  if (existing?.status !== 'active' && seat.used >= seat.max) throw quotaExceeded('This workspace is full. Ask one of its admins.');
  const role = DOMAIN_JOIN_ROLES.includes(ws.join_role as (typeof DOMAIN_JOIN_ROLES)[number]) ? ws.join_role! : 'viewer';
  const member = await addMember(storage, ws, person, role, 'domain', null);
  const profile = await storage.getProfileByOwner(ws.id);
  return { id: ws.id, name: profile?.display_name ?? '', username: profile?.username ?? '', role: member.role };
}

// ---- changing members --------------------------------------------------------------

async function activeOwners(storage: Storage, wsId: string) {
  return (await storage.listMembers(wsId)).filter((m) => m.status === 'active' && m.role === 'owner');
}

/**
 * Role or status changes. Owners change anyone; admins change people below
 * admin and hand out roles below admin. A workspace always keeps an active owner.
 */
export async function updateMember(storage: Storage, person: UserRow, wsId: string, memberId: string, input: { role?: WorkspaceRole; status?: 'active' | 'suspended' | 'removed' }) {
  const { ws, role } = await myRoleIn(storage, person, wsId);
  requireCan(role, 'members.manage');
  const target = await storage.getMember(memberId);
  if (!target || target.workspace !== ws.id || target.status === 'removed') throw notFound('No such member');
  const isSelf = target.user === person.id;
  if (!isSelf && !canManageMember(role, target.role)) throw forbidden(`Only an owner can change a${target.role === 'admin' ? 'n admin' : 'n owner'}`);
  if (input.role && !assignableRoles(role).includes(input.role)) throw forbidden(`You cannot make someone ${input.role}`);
  if (isSelf && input.status === 'suspended') throw badRequest('You cannot suspend yourself');

  const losesOwner = target.role === 'owner' && ((input.role && input.role !== 'owner') || (input.status && input.status !== 'active'));
  if (losesOwner && (await activeOwners(storage, ws.id)).length <= 1) {
    throw conflict('A workspace needs at least one owner. Make someone else an owner first.');
  }
  const patch: Partial<Pick<MemberRow, 'role' | 'status'>> = {};
  if (input.role) patch.role = input.role;
  if (input.status) patch.status = input.status;
  await storage.updateMember(target.id, patch);
  return workspaceAdmin(storage, person, wsId).catch(() => null);
}

/** Leave a workspace. The last owner cannot leave it ownerless. */
export async function leaveWorkspace(storage: Storage, person: UserRow, wsId: string): Promise<void> {
  const ws = await loadWorkspace(storage, wsId);
  const m = await storage.getMembership(ws.id, person.id);
  if (!m || m.status !== 'active') throw notFound('You are not a member of this workspace');
  if (m.role === 'owner' && (await activeOwners(storage, ws.id)).length <= 1) {
    throw conflict('You are the only owner. Make someone else an owner before you leave.');
  }
  await storage.updateMember(m.id, { status: 'removed' });
}

/** For a workspace's page: the viewer's role there, and whether they may join with their company email. */
export async function viewerPlace(storage: Storage, ws: UserRow, viewer: UserRow | null, identity: Identity | null) {
  const role = viewer ? await roleOn(storage, viewer, ws) : null;
  return { id: ws.id, role, canJoin: !role && Boolean(viewer) && !isWorkspace(viewer) && domainAllows(ws, identity) };
}
