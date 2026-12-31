/**
 * Every enum lives here, once. The Directus schema definitions generate their
 * select options from these, the server validates with them and the client
 * renders them — so the database and the UI cannot disagree.
 */
export interface EnumOption<V extends string = string> {
  value: V;
  label: string;
}

function defineEnum<const V extends readonly string[]>(values: V, labels: Record<V[number], string>) {
  const options: EnumOption<V[number]>[] = values.map((value: V[number]) => ({ value, label: labels[value] }));
  return { values, labels, options };
}

export const Tier = defineEnum(['free', 'pro'], { free: 'Free', pro: 'Pro' });
export type Tier = (typeof Tier.values)[number];

/** A person's own account, or a shared workspace that several people manage. */
export const AccountKind = defineEnum(['person', 'workspace'], { person: 'Person', workspace: 'Workspace' });
export type AccountKind = (typeof AccountKind.values)[number];

/** Highest first. What each role may do is decided in shared/workspaces.ts, once. */
export const WorkspaceRole = defineEnum(['owner', 'admin', 'editor', 'contributor', 'viewer'], {
  owner: 'Owner',
  admin: 'Admin',
  editor: 'Editor',
  contributor: 'Contributor',
  viewer: 'Viewer',
});
export type WorkspaceRole = (typeof WorkspaceRole.values)[number];

export const MemberStatus = defineEnum(['active', 'suspended', 'removed'], { active: 'Active', suspended: 'Suspended', removed: 'Removed' });
export type MemberStatus = (typeof MemberStatus.values)[number];

/** How someone came to be a member. 'sso' is reserved for directory sync. */
export const MemberSource = defineEnum(['created', 'invite', 'import', 'domain', 'sso'], {
  created: 'Created the workspace',
  invite: 'Invited',
  import: 'Imported',
  domain: 'Joined with company email',
  sso: 'Company sign-in',
});
export type MemberSource = (typeof MemberSource.values)[number];

/** 'members' projects are seen only by the workspace's members: never by visitors, the directory or search engines. */
export const ProjectVisibility = defineEnum(['public', 'members'], { public: 'Everyone', members: 'Members only' });
export type ProjectVisibility = (typeof ProjectVisibility.values)[number];

export const ProjectKind = defineEnum(['app', 'website', 'dashboard', 'script', 'widget', 'library', 'other'], {
  app: 'App',
  website: 'Website',
  dashboard: 'Dashboard',
  script: 'Script',
  widget: 'Widget',
  library: 'Library',
  other: 'Other',
});
export type ProjectKind = (typeof ProjectKind.values)[number];

export const ProjectStatus = defineEnum(['draft', 'published'], { draft: 'Draft', published: 'Published' });
export type ProjectStatus = (typeof ProjectStatus.values)[number];

/** Where a project's automatic screenshot stands. Null means "never asked". */
export const ScreenshotStatus = defineEnum(['pending', 'ready', 'failed', 'skipped'], {
  pending: 'Queued',
  ready: 'Ready',
  failed: 'Failed',
  skipped: 'No link to capture',
});
export type ScreenshotStatus = (typeof ScreenshotStatus.values)[number];

export const LinkPlatform = defineEnum(
  ['website', 'github', 'gitlab', 'x', 'linkedin', 'youtube', 'instagram', 'mastodon', 'bluesky', 'discord', 'kofi', 'buymeacoffee', 'email', 'other'],
  {
    website: 'Website',
    github: 'GitHub',
    gitlab: 'GitLab',
    x: 'X',
    linkedin: 'LinkedIn',
    youtube: 'YouTube',
    instagram: 'Instagram',
    mastodon: 'Mastodon',
    bluesky: 'Bluesky',
    discord: 'Discord',
    kofi: 'Ko-fi',
    buymeacoffee: 'Buy Me a Coffee',
    email: 'Email',
    other: 'Other',
  },
);
export type LinkPlatform = (typeof LinkPlatform.values)[number];

export const FeedbackStatus = defineEnum(['new', 'read', 'archived'], { new: 'New', read: 'Read', archived: 'Archived' });
export type FeedbackStatus = (typeof FeedbackStatus.values)[number];

export const PageAccent = defineEnum(['ink', 'cobalt', 'forest', 'ember', 'plum'], {
  ink: 'Ink',
  cobalt: 'Cobalt',
  forest: 'Forest',
  ember: 'Ember',
  plum: 'Plum',
});
export type PageAccent = (typeof PageAccent.values)[number];

export const PageLayout = defineEnum(['grid', 'list'], { grid: 'Grid', list: 'List' });
export type PageLayout = (typeof PageLayout.values)[number];

/** 'custom' is the member's own order (sort_order), set by dragging on the dashboard. It is the default. */
export const ProjectSort = defineEnum(['custom', 'featured', 'newest', 'oldest', 'title'], {
  custom: 'Default order',
  featured: 'Featured first',
  newest: 'Newest',
  oldest: 'Oldest',
  title: 'Title A–Z',
});
export type ProjectSort = (typeof ProjectSort.values)[number];

/** Image variants the file proxy will serve. Nothing else is accepted. */
export const ImageVariant = defineEnum(['thumb', 'cover', 'full'], { thumb: 'Thumbnail', cover: 'Cover', full: 'Full' });
export type ImageVariant = (typeof ImageVariant.values)[number];

/** Directory sort orders. Here, not in schemas.ts, so the browser can use them without loading zod. */
export const DirectorySort = ['newest', 'updated', 'name'] as const;
export type DirectorySort = (typeof DirectorySort)[number];
