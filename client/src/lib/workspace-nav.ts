import type { MyWorkspace } from '@shared/types';
import { can } from '@shared/workspaces';
import { setManagedPage } from './curation';
import { queryClient } from './queryClient';

/** Switches the whole dashboard onto a workspace: every screen then works on it, at this person's role. */
export function openWorkspace(ws: Pick<MyWorkspace, 'id' | 'name' | 'username' | 'role'>, navigate: (to: string) => void) {
  setManagedPage({ accountId: ws.id, username: ws.username, displayName: ws.name, workspace: true });
  queryClient.clear();
  navigate(can(ws.role, 'dashboard') ? '/dashboard' : '/dashboard/preview');
}
