import type { FeedbackStatus, LinkPlatform, MemberSource, MemberStatus, PageAccent, PageLayout, ProjectKind, ProjectStatus, ProjectVisibility, ScreenshotStatus, Tier, WorkspaceRole } from './enums';
import type { TierLimits } from './limits';

/** API shapes (camelCase). Storage rows are snake_case and never leave the server. */

export interface Profile {
  id: string;
  username: string;
  displayName: string;
  headline: string | null;
  bio: string | null;
  avatar: string | null;
  accent: PageAccent;
  layout: PageLayout;
  isPublic: boolean;
  /** Opted in to the directory (home page) and to search engines. */
  listed: boolean;
  /** Pro only: the member switched off the “Built with Atoolia” badge and footer. */
  hideBranding: boolean;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  sortOrder: number;
}

export interface SocialLink {
  id: string;
  platform: LinkPlatform;
  url: string;
  label: string | null;
  projectId: string | null;
  sortOrder: number;
}

export interface Screenshot {
  id: string;
  file: string;
  caption: string | null;
  sortOrder: number;
}

export interface Project {
  id: string;
  title: string;
  slug: string;
  summary: string | null;
  description: string | null;
  kind: ProjectKind;
  status: ProjectStatus;
  projectUrl: string | null;
  repoUrl: string | null;
  embedUrl: string | null;
  embedEnabled: boolean;
  embedHeight: number;
  coverImage: string | null;
  /** Taken by the screenshot job; shown wherever coverImage is null (see displayImage). */
  autoScreenshot: string | null;
  screenshotStatus: ScreenshotStatus | null;
  featured: boolean;
  /** Shown in the directory when the profile is listed. */
  listed: boolean;
  feedbackEnabled: boolean;
  sortOrder: number;
  categoryIds: string[];
  /** 'members': only the workspace's members see it. Always 'public' on a person's own page. */
  visibility: ProjectVisibility;
  /** Who added it (an account id); lets contributors edit only their own. */
  createdBy: string | null;
  dateCreated: string | null;
  dateUpdated: string | null;
}

export interface ProjectDetail extends Project {
  screenshots: Screenshot[];
  links: SocialLink[];
}

export interface Feedback {
  id: string;
  projectId: string;
  projectTitle: string | null;
  authorName: string | null;
  authorEmail: string | null;
  rating: number | null;
  message: string;
  status: FeedbackStatus;
  dateCreated: string | null;
}

export interface Usage {
  projects: number;
  categories: number;
  embeds: number;
  feedbackThisMonth: number;
}

export interface Me {
  id: string;
  email: string | null;
  tier: Tier;
  isAdmin: boolean;
  limits: TierLimits;
  usage: Usage;
  profile: Profile;
  billingEnabled: boolean;
  /** An admin is managing this curated page on the owner's behalf; billing is off while they do. */
  managing: boolean;
  /** Set up by an admin and not yet claimed. */
  curated: boolean;
  /** The signed-in person (not the account being managed). */
  personId: string;
  /** Set while managing a workspace: which one, and the person's role in it. */
  workspace: { id: string; name: string; username: string; role: WorkspaceRole } | null;
}

/** A workspace the signed-in person belongs to. */
export interface MyWorkspace {
  id: string;
  name: string;
  username: string;
  role: WorkspaceRole;
  isPublic: boolean;
  memberCount: number;
}
/** An invitation waiting for the signed-in person (matched by their verified email). */
export interface PendingInvite {
  id: string;
  workspaceId: string;
  workspaceName: string;
  role: WorkspaceRole;
  expiresAt: string | null;
}
export interface Workspaces {
  workspaces: MyWorkspace[];
  invitations: PendingInvite[];
  /** How many more this person may create on their plan. */
  canCreate: number;
}

export interface WorkspaceMember {
  id: string;
  accountId: string;
  name: string | null;
  email: string | null;
  role: WorkspaceRole;
  status: MemberStatus;
  source: MemberSource;
  joinedAt: string | null;
  isMe: boolean;
}
export interface WorkspaceInvite {
  id: string;
  email: string;
  role: WorkspaceRole;
  source: MemberSource;
  expiresAt: string | null;
  invitedBy: string | null;
  dateCreated: string | null;
}
export interface WorkspaceAdmin {
  id: string;
  name: string;
  username: string;
  myRole: WorkspaceRole;
  joinDomains: string[];
  joinRole: WorkspaceRole;
  members: WorkspaceMember[];
  invites: WorkspaceInvite[];
  seats: { used: number; max: number };
}
/** A freshly made invitation: the link carries the token, shown once. */
export interface IssuedInvite {
  email: string;
  role: WorkspaceRole;
  url: string;
  expiresAt: string;
}
export interface InviteResult {
  issued: IssuedInvite[];
  /** Already members, or lines that were not an email. */
  skipped: { line: string; reason: string }[];
}
export interface InviteCheck {
  workspaceName: string;
  username: string;
  role: WorkspaceRole;
  email: string;
}

export type CuratedStatus = 'no_link' | 'link_open' | 'link_expired' | 'claimed';

/** A curated page, as the admin list shows it. Never carries a token. */
export interface CuratedPage {
  accountId: string;
  username: string;
  displayName: string;
  tier: Tier;
  projectCount: number;
  status: CuratedStatus;
  /** The email an open link is locked to, if any. */
  lockedTo: string | null;
  expiresAt: string | null;
  claimedAt: string | null;
}

/** What a visitor holding a claim link may learn before signing in. */
export interface ClaimCheck {
  username: string;
  displayName: string;
  emailLocked: boolean;
}

export interface PublicPortfolio {
  profile: Omit<Profile, 'isPublic' | 'listed' | 'hideBranding'>;
  links: SocialLink[];
  categories: Category[];
  projects: Project[];
  /** Free pages carry the “Built with Atoolia” badge and footer; Pro pages do not. */
  showBranding: boolean;
  /** Present on a workspace's page: the viewer's place in it. */
  workspace?: { id: string; role: WorkspaceRole | null; canJoin: boolean };
}

export interface PublicProject {
  profile: Omit<Profile, 'isPublic' | 'listed' | 'hideBranding'>;
  project: ProjectDetail;
  categories: Category[];
  showBranding: boolean;
}

/** A maker in the directory, with a glimpse of their work. */
export interface DirectoryMaker {
  username: string;
  displayName: string;
  headline: string | null;
  avatar: string | null;
  projectCount: number;
  /** Up to three image ids (cover, else screenshot) from their listed projects. */
  previews: string[];
}

/** A project in the directory, with who made it. */
export interface DirectoryProject {
  id: string;
  title: string;
  slug: string;
  summary: string | null;
  kind: ProjectKind;
  image: string | null;
  dateCreated: string | null;
  /** An admin picked it for the home page's Featured tab. */
  picked: boolean;
  maker: { username: string; displayName: string; avatar: string | null };
}

export interface DirectoryPage<T> {
  items: T[];
  hasMore: boolean;
}

export interface AppStatus {
  status: 'healthy' | 'degraded' | 'down';
  pendingFields: string[];
  checkedAt: string;
}

export interface EmbedCheck {
  url: string;
  embeddable: boolean;
  reason: string | null;
}

/** Suggested title and description read from a project's own page. */
export interface UrlPreview {
  url: string;
  title: string | null;
  description: string | null;
  /** Why nothing was found, in words a member can act on. */
  error: string | null;
}

export interface ApiError {
  error: string;
  code?: string;
  issues?: { path: string; message: string }[];
}

export interface ProjectStatusSummary {
  id: string;
  status: ScreenshotStatus;
  error?: string;
}

export interface ImportSkip {
  url: string;
  reason: string;
}

export interface ImportResult {
  created: Project[];
  skipped: ImportSkip[];
  /** Lines or words that held no usable link. */
  invalid: string[];
  /** Links beyond the per-import limit, not looked at. */
  overflow: number;
}
