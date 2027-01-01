import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Category, ClaimCheck, InviteCheck, InviteResult, WorkspaceAdmin, Workspaces, CuratedPage, DirectoryMaker, DirectoryPage, DirectoryProject, EmbedCheck, ImportResult, UrlPreview, Feedback, Me, Profile, Project, ProjectDetail, PublicPortfolio, PublicProject, Screenshot, SocialLink,
} from '@shared/types';
import type { FeedbackStatus, WorkspaceRole } from '@shared/enums';
import { api } from './queryClient';
import { useSession } from '@/lib/auth';
import { track } from '@/lib/analytics';

/** All server state goes through TanStack Query. Keys are listed once, here. */
export const keys = {
  me: ['me'] as const,
  projects: ['projects'] as const,
  project: (id: string) => ['projects', id] as const,
  categories: ['categories'] as const,
  links: ['links'] as const,
  feedback: ['feedback'] as const,
  // Public pages differ for a signed-in viewer (owner, workspace member), so the answer is kept per sign-in state.
  portfolio: (username: string, signedIn = false) => ['public', username, { signedIn }] as const,
  publicProject: (username: string, slug: string, signedIn = false) => ['public', username, slug, { signedIn }] as const,
};

export function useMe() {
  const { isSignedIn } = useSession();
  return useQuery({ queryKey: keys.me, queryFn: () => api<Me>('/me'), enabled: isSignedIn });
}
/**
 * While a screenshot is queued the list re-reads itself every few seconds, so the
 * image appears without a reload. Capped, so a capture that never lands does not poll forever.
 */
const whileCapturing = (data: Project[] | Project | undefined, fetches: number) =>
  fetches < 60 && [data ?? []].flat().some((p) => p.screenshotStatus === 'pending') ? 5000 : false;

export const useProjects = () =>
  useQuery({
    queryKey: keys.projects,
    queryFn: () => api<Project[]>('/projects'),
    refetchInterval: (q) => whileCapturing(q.state.data, q.state.dataUpdateCount),
  });
export const useProject = (id: string) =>
  useQuery({
    queryKey: keys.project(id),
    queryFn: () => api<ProjectDetail>(`/projects/${id}`),
    refetchInterval: (q) => whileCapturing(q.state.data, q.state.dataUpdateCount),
  });
export const useCategories = () => useQuery({ queryKey: keys.categories, queryFn: () => api<Category[]>('/categories') });
export const useProfileLinks = () => useQuery({ queryKey: keys.links, queryFn: () => api<SocialLink[]>('/links') });
export const useFeedback = (enabled = true) => useQuery({ queryKey: keys.feedback, queryFn: () => api<Feedback[]>('/feedback'), enabled });
/**
 * Waits until the sign-in state is known: asking earlier would send a signed-in
 * owner or member the anonymous answer (without their token, and possibly
 * from the edge cache).
 */
export const usePortfolio = (username: string) => {
  const { isLoaded, isSignedIn } = useSession();
  return useQuery({
    queryKey: keys.portfolio(username, isSignedIn),
    queryFn: () => api<PublicPortfolio>(`/public/u/${encodeURIComponent(username)}`),
    retry: false,
    enabled: isLoaded,
  });
};
export const usePublicProject = (username: string, slug: string) => {
  const { isLoaded, isSignedIn } = useSession();
  return useQuery({
    enabled: isLoaded,
    queryKey: keys.publicProject(username, slug, isSignedIn),
    queryFn: () => api<PublicProject>(`/public/u/${encodeURIComponent(username)}/${encodeURIComponent(slug)}`),
    retry: false,
  });
};

export type DirectoryTab = 'featured' | 'projects' | 'makers';
export interface DirectoryParams {
  q?: string;
  kind?: string;
  sort: string;
}

/**
 * The directory sits behind a 30-second shared cache. After an admin changes a
 * pick, their next reads carry a fresh value so they see the change at once;
 * visitors catch up when the cache turns over.
 */
let directoryBust = 0;

/** The public directory, a page at a time ("Load more"). Earlier results stay on screen while a new search loads. */
/** Admins only: curated pages and their claim links. */
export function useCuratedPages(enabled: boolean) {
  return useQuery({ queryKey: ['admin', 'curated'], queryFn: () => api<CuratedPage[]>('/admin/curated'), enabled });
}
export function useCreateCuratedPage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { displayName: string; username: string }) => api<{ accountId: string; username: string }>('/admin/curated', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'curated'] }),
  });
}
export function useClaimLink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ accountId, email }: { accountId: string; email?: string }) =>
      api<{ url: string; expiresAt: string }>(`/admin/curated/${accountId}/link`, { method: 'POST', body: email ? { email } : {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'curated'] }),
  });
}
export function useRevokeClaimLink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (accountId: string) => api<void>(`/admin/curated/${accountId}/link`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'curated'] }),
  });
}

/** Whose page a claim link is for. A POST, so the token never sits in a URL. */
export function useClaimCheck(token: string | null) {
  return useQuery({
    queryKey: ['claim', token],
    queryFn: () => api<ClaimCheck>('/claims/check', { method: 'POST', body: { token } }),
    enabled: Boolean(token),
    retry: false,
    staleTime: Infinity,
  });
}
export function useRedeemClaim() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (token: string) => api<{ username: string }>('/claims/redeem', { method: 'POST', body: { token } }),
    onSuccess: () => {
      track('page_claim');
      return qc.invalidateQueries();
    },
  });
}

/** Admins only: put a project on (or take it off) the home page's Featured tab. */
export function useHomePick() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, picked }: { id: string; picked: boolean }) => api<{ picked: boolean }>(`/admin/projects/${id}/home-pick`, { method: 'PUT', body: { picked } }),
    onSuccess: () => {
      directoryBust = Date.now();
      return qc.invalidateQueries({ queryKey: ['directory'] });
    },
  });
}

export function useDirectory<T extends DirectoryTab>(tab: T, params: DirectoryParams) {
  type Item = T extends 'makers' ? DirectoryMaker : DirectoryProject;
  return useInfiniteQuery({
    queryKey: ['directory', tab, params],
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ sort: params.sort, page: String(pageParam) });
      if (params.q && tab !== 'featured') qs.set('q', params.q);
      if (params.kind && tab === 'projects') qs.set('kind', params.kind);
      if (directoryBust) qs.set('v', String(directoryBust));
      return api<DirectoryPage<Item>>(`/directory/${tab}?${qs}`);
    },
    initialPageParam: 1,
    getNextPageParam: (last, all) => (last.hasMore ? all.length + 1 : undefined),
    placeholderData: keepPreviousData,
  });
}

/** `count` names the Umami event for a change that worked; it may look at what was sent, never pass it on. */
function useInvalidating<TVars, TData>(
  fn: (vars: TVars) => Promise<TData>,
  invalidate: readonly (readonly unknown[])[],
  count?: (vars: TVars) => string | null,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (_data, vars) => {
      const name = count?.(vars);
      if (name) track(name);
      return Promise.all(invalidate.map((queryKey) => qc.invalidateQueries({ queryKey })));
    },
  });
}

export const useCreateProject = () =>
  useInvalidating((body: Record<string, unknown>) => api<ProjectDetail>('/projects', { method: 'POST', body }), [keys.projects, keys.me], () => 'project_create');
export const useUpdateProject = (id: string) =>
  useInvalidating((body: Record<string, unknown>) => api<ProjectDetail>(`/projects/${id}`, { method: 'PATCH', body }), [keys.projects, keys.me], (body) => (body.status === 'published' ? 'project_publish' : null));
/** Saves the member's project order. The list moves at once; a refused save puts it back. */
export function useReorderProjects() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => api<Project[]>('/projects/order', { method: 'PUT', body: { ids } }),
    onMutate: async (ids) => {
      await qc.cancelQueries({ queryKey: keys.projects, exact: true });
      const before = qc.getQueryData<Project[]>(keys.projects);
      if (before) {
        const byId = new Map(before.map((p) => [p.id, p]));
        qc.setQueryData(keys.projects, ids.map((id, i) => ({ ...byId.get(id)!, sortOrder: i })));
      }
      return { before };
    },
    onError: (_error, _ids, context) => {
      if (context?.before) qc.setQueryData(keys.projects, context.before);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.projects, exact: true }),
  });
}
export const useImportLinks = () =>
  useInvalidating((text: string) => api<ImportResult>('/projects/import', { method: 'POST', body: { text } }), [keys.projects, keys.me], () => 'project_import');
export const useRetakeScreenshot = (id: string) =>
  useInvalidating((_: void) => api<ProjectDetail>(`/projects/${id}/auto-screenshot`, { method: 'POST' }), [keys.projects]);
export const useDeleteProject = () =>
  useInvalidating((id: string) => api<void>(`/projects/${id}`, { method: 'DELETE' }), [keys.projects, keys.me, keys.feedback]);

export const useAddScreenshot = (projectId: string) =>
  useInvalidating((file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api<Screenshot>(`/projects/${projectId}/screenshots`, { method: 'POST', form });
  }, [keys.project(projectId)]);
export const useDeleteScreenshot = (projectId: string) =>
  useInvalidating((id: string) => api<void>(`/screenshots/${id}`, { method: 'DELETE' }), [keys.project(projectId)]);

export async function uploadImage(file: File): Promise<string> {
  const form = new FormData();
  form.append('file', file);
  return (await api<{ fileId: string }>('/uploads', { method: 'POST', form })).fileId;
}

export const useCreateCategory = () =>
  useInvalidating((name: string) => api<Category>('/categories', { method: 'POST', body: { name } }), [keys.categories, keys.me]);
export const useRenameCategory = () =>
  useInvalidating((v: { id: string; name: string }) => api<Category>(`/categories/${v.id}`, { method: 'PATCH', body: { name: v.name } }), [keys.categories]);
export const useDeleteCategory = () =>
  useInvalidating((id: string) => api<void>(`/categories/${id}`, { method: 'DELETE' }), [keys.categories, keys.projects, keys.me]);

export const useCreateLink = (projectId: string | null) =>
  useInvalidating(
    (v: { platform: string; url: string }) => api<SocialLink>('/links', { method: 'POST', body: { ...v, projectId } }),
    projectId ? [keys.project(projectId)] : [keys.links],
  );
export const useDeleteLink = (projectId: string | null) =>
  useInvalidating((id: string) => api<void>(`/links/${id}`, { method: 'DELETE' }), projectId ? [keys.project(projectId)] : [keys.links]);

export const useUpdateProfile = () =>
  useInvalidating((body: Record<string, unknown>) => api<Profile>('/me/profile', { method: 'PATCH', body }), [keys.me], () => 'profile_update');

export const useSetFeedbackStatus = () =>
  useInvalidating((v: { id: string; status: FeedbackStatus }) => api<Feedback>(`/feedback/${v.id}`, { method: 'PATCH', body: { status: v.status } }), [keys.feedback]);
export const useDeleteFeedback = () =>
  useInvalidating((id: string) => api<void>(`/feedback/${id}`, { method: 'DELETE' }), [keys.feedback, keys.me]);

export const useSendFeedback = (projectId: string) =>
  useMutation({ mutationFn: (body: Record<string, unknown>) => api<{ ok: true }>(`/public/projects/${projectId}/feedback`, { method: 'POST', body }), onSuccess: () => track('feedback_send') });
export const useUrlPreview = () =>
  useMutation({ mutationFn: (url: string) => api<UrlPreview>('/url-preview', { method: 'POST', body: { url } }) });
export const useEmbedCheck = () =>
  useMutation({ mutationFn: (url: string) => api<EmbedCheck>('/embed-check', { method: 'POST', body: { url } }) });
export const useBillingRedirect = (kind: 'checkout' | 'portal') =>
  useMutation({
    mutationFn: () => {
      track(kind === 'checkout' ? 'checkout_start' : 'billing_portal');
      return api<{ url: string }>(`/billing/${kind}`, { method: 'POST' });
    },
    onSuccess: ({ url }) => window.location.assign(url),
  });

// ---- workspaces: these always speak for the signed-in person, whatever page they manage ----
const wsKey = ['workspaces'] as const;
export function useWorkspaces() {
  const { isSignedIn } = useSession();
  return useQuery({ queryKey: wsKey, queryFn: () => api<Workspaces>('/workspaces'), enabled: isSignedIn === true });
}
export function useCreateWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; username: string; isPublic: boolean }) =>
      api<{ id: string; name: string; username: string; role: WorkspaceRole }>('/workspaces', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: wsKey }),
  });
}
export function useWorkspaceAdmin(id: string | null) {
  return useQuery({ queryKey: [...wsKey, id, 'admin'], queryFn: () => api<WorkspaceAdmin>(`/workspaces/${id}/admin`), enabled: Boolean(id) });
}
function useWsMutation<B, R>(id: string, run: (body: B) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: run, onSuccess: () => qc.invalidateQueries({ queryKey: wsKey }) });
}
export const useInvite = (id: string) =>
  useWsMutation(id, (body: { email: string; role: WorkspaceRole; days?: number }) => api<InviteResult>(`/workspaces/${id}/invites`, { method: 'POST', body }));
export const useImportInvites = (id: string) =>
  useWsMutation(id, (body: { text: string; role: WorkspaceRole }) => api<InviteResult>(`/workspaces/${id}/invites/import`, { method: 'POST', body }));
export const useRevokeInvite = (id: string) => useWsMutation(id, (inviteId: string) => api<void>(`/workspaces/${id}/invites/${inviteId}`, { method: 'DELETE' }));
export const useUpdateMember = (id: string) =>
  useWsMutation(id, ({ memberId, ...body }: { memberId: string; role?: WorkspaceRole; status?: 'active' | 'suspended' }) =>
    api<WorkspaceAdmin | null>(`/workspaces/${id}/members/${memberId}`, { method: 'PATCH', body }),
  );
export const useRemoveMember = (id: string) => useWsMutation(id, (memberId: string) => api<void>(`/workspaces/${id}/members/${memberId}`, { method: 'DELETE' }));
export const useWorkspaceSettings = (id: string) =>
  useWsMutation(id, (body: { joinDomains?: string; joinRole?: WorkspaceRole }) => api<WorkspaceAdmin>(`/workspaces/${id}/settings`, { method: 'PATCH', body }));
export function useLeaveWorkspace() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api<void>(`/workspaces/${id}/leave`, { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: wsKey }) });
}
type Joined = { id: string; name: string; username: string; role: WorkspaceRole };
export function useJoinWorkspace() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api<Joined>(`/workspaces/${id}/join`, { method: 'POST' }), onSuccess: () => qc.invalidateQueries() });
}
export function useAcceptInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (arg: { token: string } | { id: string }) =>
      'token' in arg ? api<Joined>('/invites/accept', { method: 'POST', body: arg }) : api<Joined>(`/invites/${arg.id}/accept`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: wsKey }),
  });
}
export function useInviteCheck(token: string | null) {
  return useQuery({ queryKey: ['invite', token], queryFn: () => api<InviteCheck>('/invites/check', { method: 'POST', body: { token } }), enabled: Boolean(token), retry: false });
}
