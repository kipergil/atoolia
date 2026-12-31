/**
 * HTTP layer: check auth, validate with the shared Zod schema, call a service,
 * map errors to status codes. No Directus calls in here.
 */
import express, { type NextFunction, type Request, type RequestHandler, type Response, type Router } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { Readable } from 'node:stream';
import { z, ZodError, type ZodTypeAny } from 'zod';
import { ImageVariant } from '../shared/enums';
import { limitsFor, MAX_UPLOAD_BYTES } from '../shared/limits';
import {
  categoryInputSchema,
  directoryQuerySchema,
  embedCheckSchema,
  importLinksSchema,
  urlPreviewSchema,
  feedbackCreateSchema,
  feedbackUpdateSchema,
  linkInputSchema,
  profileUpdateSchema,
  projectCreateSchema,
  projectOrderSchema,
  projectUpdateSchema,
  screenshotUpdateSchema,
  claimLinkSchema,
  claimTokenSchema,
  curatedCreateSchema,
  inviteCreateSchema,
  inviteImportSchema,
  inviteTokenSchema,
  memberUpdateSchema,
  workspaceCreateSchema,
  workspaceSettingsSchema,
} from '../shared/schemas';
import type { WorkspaceRole } from '../shared/enums';
import { parseInviteList, type WorkspaceAction } from '../shared/workspaces';
import * as workspaces from './services/workspaces';
import { checkClaim, createCuratedPage, issueClaimLink, listCuratedPages, redeemClaim, revokeClaimLinks } from './services/claims';
import type { AppStatus, Me } from '../shared/types';
import type { createAuthHelpers } from './lib/auth';
import { checkEmbeddable } from './lib/embed-check';
import { timingSafeEqual } from 'node:crypto';
import type { ScreenshotProvider } from './lib/screenshot';
import { billingEnabled, createCheckoutUrl, createPortalUrl, type BillingConfig } from './services/billing';
import { directoryFeatured, directoryMakers, directoryProjects, setHomePick } from './services/directory';
import { AppError, forbidden, notFound } from './services/errors';
import * as feedback from './services/feedback';
import { importLinks, type MetaFetcher } from './services/import';
import { captureScreenshot, queueScreenshot, runScreenshotJob } from './services/screenshots';
import { toProfile } from './services/mappers';
import { getPublicPortfolio, getPublicProject } from './services/portfolio';
import * as projects from './services/projects';
import { usageFor } from './services/quota';
import { ensureProfile } from './services/users';
import type { Storage, UserRow } from './storage';

export interface RouteDeps {
  storage: Storage;
  auth: ReturnType<typeof createAuthHelpers>;
  billing: BillingConfig;
  /** Off in tests, where every request comes from one address. */
  rateLimits: boolean;
  screenshots: ScreenshotProvider | null;
  fetchMeta: MetaFetcher;
  /** Runs a task after the response; never throws. */
  background: (task: Promise<unknown>) => void;
  cronSecret?: string;
}

/** Per background kick: enough for a handful of captures inside one function's lifetime. */
const KICK = { limit: 6, budgetMs: 40_000 };
/** Per cron run, across every member. */
const SWEEP = { limit: 8, budgetMs: 45_000 };

function bearerMatches(header: string | undefined, secret: string): boolean {
  const given = Buffer.from(header ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

const uuid = z.string().uuid();

function limiter(enabled: boolean, windowMs: number, limit: number): RequestHandler {
  if (!enabled) return (_req, _res, next) => next();
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests — slow down a little.', code: 'rate_limited' },
  });
}

const h =
  (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

function parse<S extends ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
  return schema.parse(value);
}

const idParam = (req: Request, name = 'id') => parse(uuid, req.params[name]);

export function apiRouter(deps: RouteDeps): Router {
  const { storage, auth, billing } = deps;
  const router = express.Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

  const minute = 60_000;
  const general = limiter(deps.rateLimits, minute, 240);
  const authLimit = limiter(deps.rateLimits, minute, 60); // session resolution / first-request sync
  const writeLimit = limiter(deps.rateLimits, minute, 60);
  const uploadLimit = limiter(deps.rateLimits, 10 * minute, 40);
  const fetchLimit = limiter(deps.rateLimits, minute, 10); // fetches a user-supplied URL
  const paidLimit = limiter(deps.rateLimits, minute, 10); // calls Stripe
  const feedbackLimit = limiter(deps.rateLimits, 10 * minute, 6);

  /** The signed-in person themselves, never an account they manage. Admin, billing and claim routes use this. */
  const self = async (req: Request): Promise<UserRow> => {
    const user = await auth.getCurrentUser(req);
    if (!user) throw new AppError(401, 'unauthenticated', 'Sign in to continue');
    return user;
  };
  /** Which account a request acts for: an admin may manage a curated (unclaimed) page with x-act-as. */
  const actingFor = (req: Request) => {
    const value = req.headers['x-act-as'];
    return typeof value === 'string' && value ? value : null;
  };
  /**
   * For routes behind isAuthenticated: who is asking, the account the request
   * works on, and their role on it. Normally the member themselves (as owner).
   * With x-act-as: a workspace they belong to, at their membership role, or for
   * an admin a curated page nobody has claimed yet. Any other x-act-as is
   * refused, never ignored. `action` is what the route is about to do: the role
   * must allow it (shared/workspaces.ts).
   */
  const access = async (req: Request, action: WorkspaceAction = 'dashboard'): Promise<{ person: UserRow; account: UserRow; role: WorkspaceRole }> => {
    const person = await self(req);
    const target = actingFor(req);
    if (!target || target === person.id) return { person, account: person, role: 'owner' };
    const account = await storage.getUserById(target);
    if (account && workspaces.isWorkspace(account)) {
      const role = await workspaces.roleOn(storage, person, account);
      workspaces.requireCan(role, action);
      return { person, account, role: role! };
    }
    if (!person.is_admin) throw forbidden('Only admins can manage another page');
    if (!account?.curated) throw forbidden('Only curated pages that have not been claimed can be managed');
    return { person, account, role: 'owner' };
  };
  const member = async (req: Request, action: WorkspaceAction = 'dashboard'): Promise<UserRow> => (await access(req, action)).account;
  /** Editing one project: editors and up edit any; a contributor only the ones they added. */
  const projectEditor = async (req: Request, projectId: string | null | undefined): Promise<UserRow> => {
    const a = await access(req, 'dashboard');
    if (a.role !== 'contributor') {
      workspaces.requireCan(a.role, 'project.edit');
      return a.account;
    }
    const row = projectId ? await storage.getProject(projectId) : null;
    workspaces.requireCan(a.role, 'project.edit', { createdByMe: Boolean(row && row.owner === a.account.id && row.created_by === a.person.id) });
    return a.account;
  };
  const screenshotEditor = async (req: Request) => projectEditor(req, (await storage.getScreenshot(idParam(req)))?.project);
  /** Billing always belongs to the person signed in, and never while managing someone else's page. */
  const billingMember = async (req: Request): Promise<UserRow> => {
    const user = await self(req);
    if (actingFor(req) && actingFor(req) !== user.id) throw forbidden('Plans cannot be changed while managing a curated page');
    return user;
  };

  router.use(general);

  // ---- health ------------------------------------------------------------------------
  router.get(
    '/app-status',
    h(async (_req, res) => {
      const checkedAt = new Date().toISOString();
      try {
        const pendingFields = await storage.pendingFields();
        const body: AppStatus = { status: pendingFields.length ? 'degraded' : 'healthy', pendingFields, checkedAt };
        res.json(body);
      } catch {
        const body: AppStatus = { status: 'down', pendingFields: [], checkedAt };
        res.status(503).json(body);
      }
    }),
  );

  // ---- public ------------------------------------------------------------------------
  // The directory is the same for everyone: a short shared cache keeps the home page cheap.
  const directoryCache = (res: Response) => res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30, stale-while-revalidate=120');
  router.get(
    '/directory/projects',
    h(async (req, res) => {
      const page = await directoryProjects(storage, parse(directoryQuerySchema, req.query));
      directoryCache(res);
      res.json(page);
    }),
  );
  router.get(
    '/directory/featured',
    h(async (req, res) => {
      const page = await directoryFeatured(storage, parse(directoryQuerySchema, req.query));
      directoryCache(res);
      res.json(page);
    }),
  );
  router.get(
    '/directory/makers',
    h(async (req, res) => {
      const page = await directoryMakers(storage, parse(directoryQuerySchema, req.query));
      directoryCache(res);
      res.json(page);
    }),
  );
  /**
   * A signed-in viewer may be the owner or a workspace member, who see more: their answer is never
   * cached. An anonymous answer is the same for everyone, so Vercel's edge may keep it for half a
   * minute. (The edge never serves or stores requests that carry an Authorization header, so
   * signed-in people, owners checking their own page included, always get a fresh answer.)
   * Set only on success: a not-found is not cached.
   */
  const publicCache = (res: Response, viewer: UserRow | null) =>
    res.setHeader('Cache-Control', viewer ? 'private, no-store' : 'public, max-age=0, s-maxage=30, stale-while-revalidate=300');
  router.get(
    '/public/u/:username',
    h(async (req, res) => {
      const viewer = await auth.getCurrentUser(req);
      const page = await getPublicPortfolio(storage, req.params.username, viewer, () => auth.currentIdentity(req));
      publicCache(res, viewer);
      res.json(page);
    }),
  );
  router.get(
    '/public/u/:username/:slug',
    h(async (req, res) => {
      const viewer = await auth.getCurrentUser(req);
      const page = await getPublicProject(storage, req.params.username, req.params.slug, viewer);
      publicCache(res, viewer);
      res.json(page);
    }),
  );
  router.post(
    '/public/projects/:id/feedback',
    feedbackLimit,
    h(async (req, res) => {
      await feedback.submitFeedback(storage, idParam(req), parse(feedbackCreateSchema, req.body));
      res.status(201).json({ ok: true });
    }),
  );
  router.get(
    '/files/:id',
    h(async (req, res) => {
      const id = idParam(req);
      const variant = parse(z.enum(ImageVariant.values).default('cover'), req.query.v);
      let stream: ReadableStream<Uint8Array>;
      try {
        stream = await storage.readImage(id, variant);
      } catch {
        throw notFound('Image not found');
      }
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      Readable.fromWeb(stream as any).on('error', () => res.destroy()).pipe(res);
    }),
  );

  // ---- scheduled jobs (Vercel Cron) ---------------------------------------------------
  router.get(
    '/jobs/screenshots',
    h(async (req, res) => {
      if (!deps.cronSecret) throw new AppError(503, 'not_configured', 'CRON_SECRET is not set');
      if (!bearerMatches(req.headers.authorization, deps.cronSecret)) throw new AppError(401, 'unauthenticated', 'Not allowed');
      res.json(await runScreenshotJob(storage, deps.screenshots, SWEEP));
    }),
  );

  // ---- claim links (public check) ----------------------------------------------------
  const claimLimit = limiter(deps.rateLimits, 10 * minute, 20); // guessing tokens is pointless, and slow
  router.post(
    '/claims/check',
    claimLimit,
    h(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await checkClaim(storage, parse(claimTokenSchema, req.body).token));
    }),
  );

  router.post(
    '/invites/check',
    claimLimit,
    h(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await workspaces.checkInvite(storage, parse(inviteTokenSchema, req.body).token));
    }),
  );

  // ---- everything below needs a session ----------------------------------------------
  router.use(authLimit, auth.isAuthenticated);

  router.post(
    '/claims/redeem',
    claimLimit,
    h(async (req, res) => {
      const { token } = parse(claimTokenSchema, req.body);
      const identity = await auth.currentIdentity(req);
      if (!identity) throw new AppError(401, 'unauthenticated', 'Sign in to continue');
      res.setHeader('Cache-Control', 'no-store');
      res.json(await redeemClaim(storage, identity, token));
    }),
  );

  // ---- admin: curated pages ---------------------------------------------------------
  router.get('/admin/curated', h(async (req, res) => res.json(await listCuratedPages(storage, await self(req)))));
  router.post(
    '/admin/curated',
    writeLimit,
    h(async (req, res) => res.status(201).json(await createCuratedPage(storage, await self(req), parse(curatedCreateSchema, req.body)))),
  );
  router.post(
    '/admin/curated/:id/link',
    writeLimit,
    h(async (req, res) => {
      const { token, expiresAt } = await issueClaimLink(storage, await self(req), idParam(req), parse(claimLinkSchema, req.body ?? {}));
      const profile = await storage.getProfileByOwner(idParam(req));
      res.setHeader('Cache-Control', 'no-store');
      // The token is in the part after #: browsers never send it to a server or put it in a Referer.
      res.json({ url: `${billing.appUrl}/u/${profile?.username ?? ''}#claim=${token}`, expiresAt });
    }),
  );
  router.delete(
    '/admin/curated/:id/link',
    writeLimit,
    h(async (req, res) => {
      await revokeClaimLinks(storage, await self(req), idParam(req));
      res.status(204).end();
    }),
  );

  router.get(
    '/me',
    h(async (req, res) => {
      const { person, account: user, role } = await access(req);
      const [profile, usage] = await Promise.all([ensureProfile(storage, user), usageFor(storage, user)]);
      const body: Me = {
        id: user.id,
        email: user.email,
        tier: user.tier ?? 'free',
        isAdmin: Boolean(person.is_admin),
        managing: person.id !== user.id,
        curated: Boolean(user.curated),
        limits: limitsFor(user.tier),
        usage,
        profile: toProfile(profile),
        billingEnabled: billingEnabled(billing),
        personId: person.id,
        workspace: workspaces.isWorkspace(user) ? { id: user.id, name: profile.display_name, username: profile.username, role } : null,
      };
      res.json(body);
    }),
  );
  router.patch(
    '/me/profile',
    writeLimit,
    h(async (req, res) => res.json(await projects.updateProfile(storage, await member(req, 'page.manage'), parse(profileUpdateSchema, req.body)))),
  );

  // ---- workspaces: always the signed-in person, never an account they manage ---------
  const identityOf = async (req: Request) => {
    const identity = await auth.currentIdentity(req);
    if (!identity) throw new AppError(401, 'unauthenticated', 'Sign in to continue');
    return identity;
  };
  const wsId = (req: Request) => idParam(req, 'workspace');
  router.get('/workspaces', h(async (req, res) => res.json(await workspaces.listMyWorkspaces(storage, await self(req), await auth.currentIdentity(req)))));
  router.post(
    '/workspaces',
    writeLimit,
    h(async (req, res) => res.status(201).json(await workspaces.createWorkspace(storage, await self(req), parse(workspaceCreateSchema, req.body)))),
  );
  router.get('/workspaces/:workspace/admin', h(async (req, res) => res.json(await workspaces.workspaceAdmin(storage, await self(req), wsId(req)))));
  router.patch(
    '/workspaces/:workspace/settings',
    writeLimit,
    h(async (req, res) => res.json(await workspaces.updateWorkspaceSettings(storage, await self(req), wsId(req), parse(workspaceSettingsSchema, req.body)))),
  );
  router.post(
    '/workspaces/:workspace/invites',
    writeLimit,
    h(async (req, res) => {
      const { email, role, days } = parse(inviteCreateSchema, req.body);
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json(await workspaces.inviteMembers(storage, await self(req), wsId(req), [{ email, role }], { source: 'invite', days, appUrl: billing.appUrl }));
    }),
  );
  router.post(
    '/workspaces/:workspace/invites/import',
    writeLimit,
    h(async (req, res) => {
      const input = parse(inviteImportSchema, req.body);
      const { rows, rejected } = parseInviteList(input.text, input.role);
      if (rows.length > 200) throw new AppError(400, 'too_many', 'Import up to 200 people at a time');
      const result = await workspaces.inviteMembers(storage, await self(req), wsId(req), rows, { source: 'import', days: 14, appUrl: billing.appUrl });
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({ ...result, skipped: [...rejected.map((line) => ({ line, reason: 'Not an email, or an unknown role' })), ...result.skipped] });
    }),
  );
  router.delete(
    '/workspaces/:workspace/invites/:id',
    writeLimit,
    h(async (req, res) => {
      await workspaces.revokeInvite(storage, await self(req), wsId(req), idParam(req));
      res.status(204).end();
    }),
  );
  router.patch(
    '/workspaces/:workspace/members/:id',
    writeLimit,
    h(async (req, res) => res.json(await workspaces.updateMember(storage, await self(req), wsId(req), idParam(req), parse(memberUpdateSchema, req.body)))),
  );
  router.delete(
    '/workspaces/:workspace/members/:id',
    writeLimit,
    h(async (req, res) => {
      await workspaces.updateMember(storage, await self(req), wsId(req), idParam(req), { status: 'removed' });
      res.status(204).end();
    }),
  );
  router.post(
    '/workspaces/:workspace/leave',
    writeLimit,
    h(async (req, res) => {
      await workspaces.leaveWorkspace(storage, await self(req), wsId(req));
      res.status(204).end();
    }),
  );
  router.post(
    '/workspaces/:workspace/join',
    claimLimit,
    h(async (req, res) => res.json(await workspaces.joinByDomain(storage, await self(req), await identityOf(req), wsId(req)))),
  );
  router.post(
    '/invites/accept',
    claimLimit,
    h(async (req, res) => {
      const { token } = parse(inviteTokenSchema, req.body);
      res.setHeader('Cache-Control', 'no-store');
      res.json(await workspaces.acceptInviteToken(storage, await self(req), await identityOf(req), token));
    }),
  );
  router.post(
    '/invites/:id/accept',
    claimLimit,
    h(async (req, res) => res.json(await workspaces.acceptInviteById(storage, await self(req), await identityOf(req), idParam(req)))),
  );

  /** Captures this member's queued screenshots after the response has gone. */
  const kickScreenshots = (user: UserRow) => {
    if (deps.screenshots) deps.background(runScreenshotJob(storage, deps.screenshots, { owner: user.id, ...KICK }));
  };

  router.get('/projects', h(async (req, res) => res.json(await projects.listProjects(storage, await member(req)))));
  router.post(
    '/projects',
    writeLimit,
    h(async (req, res) => {
      const { person, account: user } = await access(req, 'project.create');
      const created = await projects.createProject(storage, user, parse(projectCreateSchema, req.body), { createdBy: person.id });
      if (created.screenshotStatus === 'pending') kickScreenshots(user);
      res.status(201).json(created);
    }),
  );
  router.put(
    '/projects/order',
    writeLimit,
    h(async (req, res) => res.json(await projects.reorderProjects(storage, await member(req, 'catalog.manage'), parse(projectOrderSchema, req.body).ids))),
  );
  router.post(
    '/projects/import',
    fetchLimit,
    h(async (req, res) => {
      const { person, account: user } = await access(req, 'project.create');
      const result = await importLinks(storage, user, parse(importLinksSchema, req.body).text, deps.fetchMeta, person.id);
      if (result.created.length) kickScreenshots(user);
      res.status(201).json(result);
    }),
  );
  router.post(
    '/projects/:id/auto-screenshot',
    fetchLimit,
    h(async (req, res) => {
      if (!deps.screenshots) throw new AppError(503, 'not_configured', 'Automatic screenshots are not set up on this server.');
      const user = await projectEditor(req, idParam(req));
      const row = await queueScreenshot(storage, user, idParam(req));
      deps.background(captureScreenshot(storage, deps.screenshots, row));
      res.status(202).json(await projects.projectDetail(storage, row));
    }),
  );
  // ---- admin -------------------------------------------------------------------------
  router.put(
    '/admin/projects/:id/home-pick',
    writeLimit,
    h(async (req, res) => {
      const { picked } = parse(z.object({ picked: z.boolean() }), req.body);
      res.json(await setHomePick(storage, await self(req), idParam(req), picked));
    }),
  );
  router.get(
    '/projects/:id',
    h(async (req, res) => {
      const row = await projects.loadOwnedProject(storage, await member(req), idParam(req));
      res.json(await projects.projectDetail(storage, row));
    }),
  );
  router.patch(
    '/projects/:id',
    writeLimit,
    h(async (req, res) => {
      const user = await projectEditor(req, idParam(req));
      const input = parse(projectUpdateSchema, req.body);
      const updated = await projects.updateProject(storage, user, idParam(req), input);
      // Only a link change queues a capture; other edits of a still-queued project do not start a second one.
      if (input.projectUrl !== undefined && updated.screenshotStatus === 'pending') kickScreenshots(user);
      res.json(updated);
    }),
  );
  router.delete(
    '/projects/:id',
    writeLimit,
    h(async (req, res) => {
      await projects.deleteProject(storage, await projectEditor(req, idParam(req)), idParam(req));
      res.status(204).end();
    }),
  );

  router.post(
    '/projects/:id/screenshots',
    uploadLimit,
    upload.single('file'),
    h(async (req, res) => res.status(201).json(await projects.addScreenshot(storage, await projectEditor(req, idParam(req)), idParam(req), req.file))),
  );
  router.patch(
    '/screenshots/:id',
    writeLimit,
    h(async (req, res) => res.json(await projects.updateScreenshot(storage, await screenshotEditor(req), idParam(req), parse(screenshotUpdateSchema, req.body)))),
  );
  router.delete(
    '/screenshots/:id',
    writeLimit,
    h(async (req, res) => {
      await projects.deleteScreenshot(storage, await screenshotEditor(req), idParam(req));
      res.status(204).end();
    }),
  );
  router.post(
    '/uploads',
    uploadLimit,
    upload.single('file'),
    h(async (req, res) => res.status(201).json({ fileId: await projects.uploadImage(storage, await member(req, 'project.create'), req.file) })),
  );

  router.get('/categories', h(async (req, res) => res.json(await projects.listCategories(storage, await member(req)))));
  router.post(
    '/categories',
    writeLimit,
    h(async (req, res) => res.status(201).json(await projects.createCategory(storage, await member(req, 'catalog.manage'), parse(categoryInputSchema, req.body)))),
  );
  router.patch(
    '/categories/:id',
    writeLimit,
    h(async (req, res) => res.json(await projects.renameCategory(storage, await member(req, 'catalog.manage'), idParam(req), parse(categoryInputSchema, req.body)))),
  );
  router.delete(
    '/categories/:id',
    writeLimit,
    h(async (req, res) => {
      await projects.deleteCategory(storage, await member(req, 'catalog.manage'), idParam(req));
      res.status(204).end();
    }),
  );

  router.get('/links', h(async (req, res) => res.json(await projects.listProfileLinks(storage, await member(req)))));
  router.post(
    '/links',
    writeLimit,
    h(async (req, res) => res.status(201).json(await projects.createLink(storage, await member(req, 'catalog.manage'), parse(linkInputSchema, req.body)))),
  );
  router.delete(
    '/links/:id',
    writeLimit,
    h(async (req, res) => {
      await projects.deleteLink(storage, await member(req, 'catalog.manage'), idParam(req));
      res.status(204).end();
    }),
  );

  router.get('/feedback', h(async (req, res) => res.json(await feedback.listFeedback(storage, await member(req, 'catalog.manage')))));
  router.patch(
    '/feedback/:id',
    writeLimit,
    h(async (req, res) =>
      res.json(await feedback.setFeedbackStatus(storage, await member(req, 'catalog.manage'), idParam(req), parse(feedbackUpdateSchema, req.body).status)),
    ),
  );
  router.delete(
    '/feedback/:id',
    writeLimit,
    h(async (req, res) => {
      await feedback.deleteFeedback(storage, await member(req, 'catalog.manage'), idParam(req));
      res.status(204).end();
    }),
  );

  router.post(
    '/embed-check',
    fetchLimit,
    h(async (req, res) => {
      await member(req);
      res.json(await checkEmbeddable(parse(embedCheckSchema, req.body).url));
    }),
  );

  // Suggests a title and description from the project's own page. Same guard and limiter as the embed check.
  router.post(
    '/url-preview',
    fetchLimit,
    h(async (req, res) => {
      await member(req);
      res.json(await deps.fetchMeta(parse(urlPreviewSchema, req.body).url));
    }),
  );

  router.post('/billing/checkout', paidLimit, h(async (req, res) => res.json({ url: await createCheckoutUrl(billing, await billingMember(req)) })));
  router.post('/billing/portal', paidLimit, h(async (req, res) => res.json({ url: await createPortalUrl(billing, await billingMember(req)) })));

  router.use((_req, res) => {
    res.status(404).json({ error: 'Not found', code: 'not_found' });
  });

  router.use(errorHandler);
  return router;
}

export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  if (error instanceof ZodError) {
    res.status(400).json({
      error: error.issues[0]?.message ?? 'Invalid input',
      code: 'invalid_input',
      issues: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }
  if (error instanceof AppError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  if (error instanceof multer.MulterError) {
    res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Images can be up to 4 MB.' : 'Upload failed', code: 'bad_upload' });
    return;
  }
  if ((error as { type?: string })?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Malformed JSON', code: 'bad_request' });
    return;
  }
  console.error('[api]', error);
  res.status(500).json({ error: 'Something went wrong on our side.', code: 'internal' });
}
