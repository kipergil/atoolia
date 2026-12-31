import type { WorkspaceRole } from '@shared/enums';
import { can, type WorkspaceAction } from '@shared/workspaces';
import { useMe } from './hooks';

/**
 * What the signed-in person may do on the account the dashboard is showing.
 * Only decides what to show: the server checks the same rules on every request.
 * On their own account a person is its owner.
 */
export function useAccess() {
  const me = useMe();
  const role: WorkspaceRole | null = me.data ? (me.data.workspace?.role ?? 'owner') : null;
  return {
    role,
    workspace: me.data?.workspace ?? null,
    can: (action: WorkspaceAction, project?: { createdBy: string | null }) =>
      can(role, action, { createdByMe: project ? project.createdBy === me.data?.personId : undefined }),
  };
}
