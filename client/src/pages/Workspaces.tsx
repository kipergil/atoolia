import { Building2, Check, LogOut, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useLocation } from 'wouter';
import { WorkspaceRole } from '@shared/enums';
import { slugify } from '@shared/logic';
import type { MyWorkspace } from '@shared/types';
import { can } from '@shared/workspaces';
import { PageHeader } from '@/components/AppShell';
import { Field, ToggleRow } from '@/components/Field';
import { LockedHint } from '@/components/LockedHint';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { setManagedPage } from '@/lib/curation';
import { useAcceptInvite, useCreateWorkspace, useLeaveWorkspace, useMe, useWorkspaces } from '@/lib/hooks';
import { errorMessage, queryClient } from '@/lib/queryClient';

/** Switches the whole dashboard onto a workspace: every screen then works on it, at this person's role. */
export function openWorkspace(ws: Pick<MyWorkspace, 'id' | 'name' | 'username' | 'role'>, navigate: (to: string) => void) {
  setManagedPage({ accountId: ws.id, username: ws.username, displayName: ws.name, workspace: true });
  queryClient.clear();
  navigate(can(ws.role, 'dashboard') ? '/dashboard' : '/dashboard/preview');
}

export default function Workspaces() {
  const me = useMe();
  const list = useWorkspaces();
  const [, navigate] = useLocation();

  return (
    <>
      <PageHeader
        title="Workspaces"
        description="A shared page for your studio, agency or team. Everyone you invite works on the same projects, with the role you give them."
      />
      {list.isPending ? (
        <div aria-busy="true" aria-label="Loading workspaces" className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : list.isError ? (
        <p role="alert" className="text-destructive">
          {errorMessage(list.error)}
        </p>
      ) : (
        <div className="space-y-10">
          {list.data.invitations.length > 0 && <Invitations invitations={list.data.invitations} />}
          <section aria-labelledby="ws-mine">
            <h2 id="ws-mine" className="mb-3 text-lg font-semibold">
              Your workspaces
            </h2>
            {list.data.workspaces.length === 0 ? (
              <p className="rounded-lg border border-dashed px-6 py-10 text-center text-muted-foreground">You are not in a workspace yet. Create one below, or accept an invitation.</p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {list.data.workspaces.map((ws) => (
                  <WorkspaceRow key={ws.id} ws={ws} onOpen={() => openWorkspace(ws, navigate)} />
                ))}
              </ul>
            )}
          </section>
          <CreateWorkspace canCreate={list.data.canCreate} isPro={me.data?.tier === 'pro'} onCreated={(ws) => openWorkspace(ws, navigate)} />
        </div>
      )}
    </>
  );
}

function Invitations({ invitations }: { invitations: { id: string; workspaceName: string; role: WorkspaceRole; expiresAt: string | null; workspaceId: string }[] }) {
  const accept = useAcceptInvite();
  const [, navigate] = useLocation();
  return (
    <section aria-labelledby="ws-invites" className="rounded-lg border border-primary/40 bg-primary/5 p-4">
      <h2 id="ws-invites" className="mb-3 text-lg font-semibold">
        Waiting for you
      </h2>
      <ul className="space-y-2">
        {invitations.map((inv) => (
          <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3">
            <span>
              <span className="font-semibold">{inv.workspaceName}</span> invited you as <Badge variant="secondary">{WorkspaceRole.labels[inv.role]}</Badge>
            </span>
            <Button
              size="sm"
              disabled={accept.isPending}
              onClick={() =>
                accept.mutate(
                  { id: inv.id },
                  {
                    onSuccess: (ws) => {
                      toast.success(`You joined ${ws.name}.`);
                      openWorkspace(ws, navigate);
                    },
                    onError: (e) => toast.error(errorMessage(e)),
                  },
                )
              }
            >
              <Check /> Accept
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function WorkspaceRow({ ws, onOpen }: { ws: MyWorkspace; onOpen: () => void }) {
  const leave = useLeaveWorkspace();
  return (
    <li className="flex flex-wrap items-center gap-3 p-4">
      <Building2 aria-hidden className="h-5 w-5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{ws.name}</p>
        <p className="tabular text-sm text-muted-foreground">
          /u/{ws.username} · {ws.memberCount} {ws.memberCount === 1 ? 'person' : 'people'} · {ws.isPublic ? 'Public page' : 'Members only'}
        </p>
      </div>
      <Badge variant="secondary">{WorkspaceRole.labels[ws.role]}</Badge>
      <Button size="sm" onClick={onOpen}>
        Open
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Leave ${ws.name}`}
        disabled={leave.isPending}
        onClick={() => {
          if (!window.confirm(`Leave ${ws.name}? You will need a new invitation to come back.`)) return;
          leave.mutate(ws.id, { onSuccess: () => toast.success(`You left ${ws.name}.`), onError: (e) => toast.error(errorMessage(e)) });
        }}
      >
        <LogOut />
      </Button>
    </li>
  );
}

function CreateWorkspace({ canCreate, isPro, onCreated }: { canCreate: number; isPro: boolean; onCreated: (ws: MyWorkspace) => void }) {
  const create = useCreateWorkspace();
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [touched, setTouched] = useState(false);
  const [isPublic, setIsPublic] = useState(false);
  const address = touched ? username : slugify(name);

  return (
    <section aria-labelledby="ws-new">
      <h2 id="ws-new" className="mb-3 text-lg font-semibold">
        New workspace
      </h2>
      {canCreate <= 0 ? (
        <LockedHint>{isPro ? 'You have created as many workspaces as Pro allows.' : 'The free plan includes one workspace. Pro includes five.'}</LockedHint>
      ) : (
        <form
          className="max-w-lg space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate(
              { name: name.trim(), username: address, isPublic },
              { onSuccess: (ws) => onCreated({ ...ws, isPublic, memberCount: 1 }), onError: (err) => toast.error(errorMessage(err)) },
            );
          }}
        >
          <Field label="Name" htmlFor="ws-name">
            <Input id="ws-name" required maxLength={80} placeholder="Acme Studio" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Address" htmlFor="ws-username" hint={`atoolia.com/u/${address || 'your-team'}`}>
            <Input
              id="ws-username"
              required
              pattern="[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])?"
              value={address}
              onChange={(e) => {
                setTouched(true);
                setUsername(e.target.value.toLowerCase());
              }}
            />
          </Field>
          <ToggleRow id="ws-public" label="Public page" hint="Off: only members see the page. You can change this later.">
            <Switch id="ws-public" checked={isPublic} onCheckedChange={setIsPublic} />
          </ToggleRow>
          <Button type="submit" disabled={create.isPending || !name.trim() || !address}>
            <Plus /> Create workspace
          </Button>
        </form>
      )}
    </section>
  );
}
