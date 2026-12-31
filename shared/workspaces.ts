import type { WorkspaceRole } from './enums';

/**
 * Who may do what in a workspace. The ONE place these rules live: the server
 * enforces them on every request and the client reads them only to decide what
 * to show. A person's own account behaves as if they were its owner.
 */

const RANK: Record<WorkspaceRole, number> = { owner: 5, admin: 4, editor: 3, contributor: 2, viewer: 1 };

export const atLeast = (role: WorkspaceRole | null | undefined, min: WorkspaceRole) => (role ? RANK[role] >= RANK[min] : false);

export type WorkspaceAction =
  /** See members-only projects and a members-only page. */
  | 'view'
  /** Open the dashboard for the workspace (lists of projects, categories, links). */
  | 'dashboard'
  | 'project.create'
  /** Edit or delete a project; contributors only the ones they created. */
  | 'project.edit'
  /** Categories, page links, project order, feedback inbox. */
  | 'catalog.manage'
  /** The page itself: name, headline, accent, who can see it. Workspace settings. */
  | 'page.manage'
  | 'members.manage';

const MIN: Record<WorkspaceAction, WorkspaceRole> = {
  view: 'viewer',
  dashboard: 'contributor',
  'project.create': 'contributor',
  'project.edit': 'editor',
  'catalog.manage': 'editor',
  'page.manage': 'admin',
  'members.manage': 'admin',
};

export function can(role: WorkspaceRole | null | undefined, action: WorkspaceAction, ctx: { createdByMe?: boolean } = {}): boolean {
  if (!role) return false;
  if (action === 'project.edit' && role === 'contributor') return ctx.createdByMe === true;
  return atLeast(role, MIN[action]);
}

/**
 * Roles `actor` may hand out, and whose holders they may change. Owners do
 * anything; admins manage everyone below admin and may not create admins.
 */
export function assignableRoles(actor: WorkspaceRole | null | undefined): WorkspaceRole[] {
  if (actor === 'owner') return ['owner', 'admin', 'editor', 'contributor', 'viewer'];
  if (actor === 'admin') return ['editor', 'contributor', 'viewer'];
  return [];
}
export const canManageMember = (actor: WorkspaceRole | null | undefined, target: WorkspaceRole) => assignableRoles(actor).includes(target);

/** Roles a company-email join may grant. Never admin or owner. */
export const DOMAIN_JOIN_ROLES = ['viewer', 'contributor', 'editor'] as const satisfies readonly WorkspaceRole[];

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/** "a@x.com, editor" per line (role optional, defaults). Returns the valid rows and the lines it could not read. */
export function parseInviteList(text: string, fallback: WorkspaceRole): { rows: { email: string; role: WorkspaceRole }[]; rejected: string[] } {
  const rows = new Map<string, WorkspaceRole>();
  const rejected: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [first, second] = line.split(/[,;\t]/).map((s) => s.trim());
    const email = (first ?? '').toLowerCase();
    const role = (second ?? '').toLowerCase() || fallback;
    if (!EMAIL.test(email) || !(role in RANK)) {
      rejected.push(line);
      continue;
    }
    rows.set(email, role as WorkspaceRole);
  }
  return { rows: [...rows].map(([email, role]) => ({ email, role })), rejected };
}

/** "acme.com, acme.co.uk" → ['acme.com', 'acme.co.uk']; lowercased, deduplicated, invalid entries dropped. */
export function parseDomains(text: string): string[] {
  const out = new Set<string>();
  for (const part of text.split(/[\s,;]+/)) {
    const d = part.trim().toLowerCase().replace(/^@/, '');
    if (/^(?=.{3,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/.test(d)) out.add(d);
  }
  return [...out];
}

export const emailDomain = (email: string | null | undefined) => (email?.split('@')[1] ?? '').toLowerCase();
