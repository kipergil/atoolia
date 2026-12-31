import { limitsFor, type TierLimits } from '../../shared/limits';
import type { Profile, PublicPortfolio, PublicProject } from '../../shared/types';
import type { ProfileRow, ProjectRow, Storage, UserRow } from '../storage';
import { notFound } from './errors';
import { toCategory, toLink, toProfile, toProject } from './mappers';
import { projectDetail } from './projects';
import type { Identity } from './users';
import { isWorkspace, roleOn, viewerPlace } from './workspaces';

/** A project only a workspace's members may see. Absent (before the migration) means public. */
export const membersOnly = (p: Pick<ProjectRow, 'visibility'>) => p.visibility === 'members';

/**
 * What a visitor may see. A private page and a draft project answer "not
 * found" to everyone but their owner.
 */

/** The badge shows unless the plan allows hiding it AND the member chose to. A Pro member who drops to Free gets it back. */
const showBranding = (row: ProfileRow, limits: TierLimits) => !(limits.hideBranding && row.hide_branding === true);

function publicProfile(row: ProfileRow, limits: TierLimits): Omit<Profile, 'isPublic' | 'listed' | 'hideBranding'> {
  const { isPublic: _isPublic, listed: _listed, hideBranding: _hideBranding, ...profile } = toProfile(row);
  return { ...profile, accent: limits.customAccent ? profile.accent : 'ink' };
}

/**
 * Embeds are re-gated on read, so a downgrade takes effect without touching
 * the member's data: the oldest `maxEmbeds` embedded projects keep their frame.
 */
export function allowedEmbedIds(projects: Pick<ProjectRow, 'id' | 'embed_enabled' | 'embed_url' | 'date_created'>[], limits: TierLimits): Set<string> {
  const embedded = projects
    .filter((p) => p.embed_enabled && p.embed_url)
    .sort((a, b) => (a.date_created ?? '').localeCompare(b.date_created ?? ''));
  return new Set(embedded.slice(0, limits.maxEmbeds).map((p) => p.id));
}

/**
 * Reads the page and decides who may see it. `alongside` runs in parallel with
 * the owner lookup, so a page costs one Directus round trip less; nothing it
 * read is returned when the page turns out not to be visible.
 */
async function loadVisiblePage<T>(storage: Storage, username: string, viewer: UserRow | null, alongside: (profile: ProfileRow) => Promise<T>) {
  const profile = await storage.getProfileByUsername(username.toLowerCase());
  if (!profile) throw notFound('No such page');
  const [owner, extra] = await Promise.all([storage.getUserById(profile.owner), alongside(profile)]);
  const isOwner = viewer?.id === profile.owner;
  // On a workspace, any active member sees the members-only page and projects; nobody else does.
  const isMember = Boolean(viewer && owner && isWorkspace(owner) && (await roleOn(storage, viewer, owner)));
  if (!profile.is_public && !isOwner && !isMember) throw notFound('No such page');
  const limits = limitsFor(owner?.tier);
  return { profile, owner, isOwner, isMember, limits, extra };
}

/**
 * Just enough for a page's meta tags, as an anonymous visitor would see it:
 * one read for a profile, two for a project, instead of the whole portfolio.
 * Same visibility rules as the API below: anything not public is not found.
 */
export async function pageMetaSource(storage: Storage, username: string, slug?: string): Promise<{ profile: ProfileRow; project: ProjectRow | null }> {
  const profile = await storage.getProfileByUsername(username.toLowerCase());
  if (!profile || !profile.is_public) throw notFound('No such page');
  if (slug === undefined) return { profile, project: null };
  const project = await storage.getProjectBySlug(profile.owner, slug);
  if (!project || project.status !== 'published' || membersOnly(project)) throw notFound('No such project');
  return { profile, project };
}

export async function getPublicPortfolio(
  storage: Storage,
  username: string,
  viewer: UserRow | null,
  identity: () => Promise<Identity | null> = async () => null,
): Promise<PublicPortfolio> {
  const { profile, owner, isMember, limits, extra } = await loadVisiblePage(storage, username, viewer, (p) =>
    Promise.all([storage.listProjects(p.owner, { publishedOnly: true }), storage.listCategories(p.owner), storage.listLinks(p.owner, null)]),
  );
  const [all, categories, links] = extra;
  // Filtered here, not in the query: a filter naming a field the schema lacks would fail the whole read.
  const rows = isMember ? all : all.filter((r) => !membersOnly(r));
  const joins = await storage.listProjectCategories(rows.map((r) => r.id));
  const embeds = allowedEmbedIds(rows, limits);
  const projects = rows.map((r) => {
    const p = toProject(r, joins.filter((j) => j.project === r.id).map((j) => j.category));
    // The list never needs the long text or the frame URL.
    return { ...p, description: null, embedUrl: null, embedEnabled: embeds.has(r.id) };
  });
  const used = new Set(projects.flatMap((p) => p.categoryIds));
  return {
    profile: publicProfile(profile, limits),
    links: links.map(toLink),
    categories: categories.filter((c) => used.has(c.id)).map(toCategory),
    projects,
    showBranding: showBranding(profile, limits),
    ...(owner && isWorkspace(owner) ? { workspace: await viewerPlace(storage, owner, viewer, viewer ? await identity() : null) } : {}),
  };
}

export async function getPublicProject(storage: Storage, username: string, slug: string, viewer: UserRow | null): Promise<PublicProject> {
  const { profile, isOwner, isMember, limits, extra: row } = await loadVisiblePage(storage, username, viewer, (p) => storage.getProjectBySlug(p.owner, slug));
  if (!row || (row.status !== 'published' && !isOwner)) throw notFound('No such project');
  if (membersOnly(row) && !isMember) throw notFound('No such project');
  const [detail, categories, published] = await Promise.all([
    projectDetail(storage, row),
    storage.listCategories(profile.owner),
    storage.listProjects(profile.owner, { publishedOnly: true }),
  ]);
  const embedOk = allowedEmbedIds(published.some((p) => p.id === row.id) ? published : [...published, row], limits).has(row.id);
  return {
    profile: publicProfile(profile, limits),
    project: { ...detail, embedEnabled: embedOk, embedUrl: embedOk ? detail.embedUrl : null },
    categories: categories.filter((c) => detail.categoryIds.includes(c.id)).map(toCategory),
    showBranding: showBranding(profile, limits),
  };
}
