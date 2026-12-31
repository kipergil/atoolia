import { Copy, MailPlus, Upload, UserMinus, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { MemberSource, MemberStatus, WorkspaceRole } from '@shared/enums';
import type { IssuedInvite, InviteResult, WorkspaceAdmin, WorkspaceMember } from '@shared/types';
import { assignableRoles, canManageMember, DOMAIN_JOIN_ROLES, parseInviteList } from '@shared/workspaces';
import { PageHeader, UsageMeter } from '@/components/AppShell';
import { DisclosureSection } from '@/components/DisclosureSection';
import { Field, NativeSelect } from '@/components/Field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useImportInvites, useInvite, useMe, useRemoveMember, useRevokeInvite, useUpdateMember, useWorkspaceAdmin, useWorkspaceSettings } from '@/lib/hooks';
import { errorMessage } from '@/lib/queryClient';

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const ROLE_HELP: Record<WorkspaceRole, string> = {
  owner: 'Everything, including other owners and admins.',
  admin: 'Runs the page, the people and the settings.',
  editor: 'Edits every project, category, link and feedback.',
  contributor: 'Adds projects and edits only their own.',
  viewer: 'Sees members-only projects. No dashboard.',
};

function copy(text: string, what = 'Link copied') {
  navigator.clipboard?.writeText(text).then(
    () => toast.success(what),
    () => toast.error('Could not copy. Select the link and copy it yourself.'),
  );
}

/** The workspace's people: members and their roles, invitations, bulk import and company-email joining. Admins and owners only. */
export default function Members() {
  const me = useMe();
  const ws = me.data?.workspace ?? null;
  const admin = useWorkspaceAdmin(ws && (ws.role === 'owner' || ws.role === 'admin') ? ws.id : null);

  if (me.data && !ws) return <p className="text-muted-foreground">Open a workspace first, from Workspaces.</p>;
  if (ws && ws.role !== 'owner' && ws.role !== 'admin') return <p className="text-muted-foreground">Only owners and admins of {ws.name} manage its people.</p>;

  return (
    <>
      <PageHeader
        title="Members"
        description="Who works on this workspace, and what each of them may do. Invitations are links you send yourself."
        action={admin.data && <UsageMeter label="Seats" used={admin.data.seats.used} max={admin.data.seats.max} />}
      />
      {admin.isPending ? (
        <div aria-busy="true" aria-label="Loading members" className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : admin.isError ? (
        <p role="alert" className="text-destructive">
          {errorMessage(admin.error)}
        </p>
      ) : (
        <div className="space-y-10">
          <InviteForm data={admin.data} />
          <MemberList data={admin.data} />
          {admin.data.invites.length > 0 && <OpenInvites data={admin.data} />}
          <div className="space-y-3">
            <DisclosureSection title="Import a list" hint="Paste many emails at once, one per line">
              <ImportForm data={admin.data} />
            </DisclosureSection>
            <DisclosureSection
              title="Join with a company email"
              hint="People with a verified email at your domain join without an invitation"
              badge={admin.data.joinDomains.length ? <Badge variant="success">On</Badge> : undefined}
            >
              <DomainSettings data={admin.data} />
            </DisclosureSection>
            <DisclosureSection title="What each role may do" hint="Owner, admin, editor, contributor, viewer">
              <dl className="grid gap-2 text-sm sm:grid-cols-[8rem_1fr]">
                {WorkspaceRole.values.map((r) => (
                  <div key={r} className="contents">
                    <dt className="font-semibold">{WorkspaceRole.labels[r]}</dt>
                    <dd className="text-muted-foreground">{ROLE_HELP[r]}</dd>
                  </div>
                ))}
              </dl>
            </DisclosureSection>
          </div>
        </div>
      )}
    </>
  );
}

function RoleSelect({ id, value, roles, onChange, label }: { id: string; value: WorkspaceRole; roles: readonly WorkspaceRole[]; onChange: (r: WorkspaceRole) => void; label?: string }) {
  return (
    <NativeSelect id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value as WorkspaceRole)}>
      {roles.map((r) => (
        <option key={r} value={r}>
          {WorkspaceRole.labels[r]}
        </option>
      ))}
    </NativeSelect>
  );
}

/** The links just made. Shown once: only their fingerprints are kept, so they cannot be shown again. */
function Issued({ result, onDone }: { result: InviteResult; onDone: () => void }) {
  const all = result.issued.map((i: IssuedInvite) => `${i.email}\t${i.url}`).join('\n');
  return (
    <div role="status" className="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">
          {result.issued.length} invitation link{result.issued.length === 1 ? '' : 's'} ready. Send each to its person; this is the only time they are shown.
        </p>
        <div className="flex gap-2">
          {result.issued.length > 1 && (
            <Button size="sm" variant="outline" onClick={() => copy(all, 'All links copied')}>
              <Copy /> Copy all
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onDone} aria-label="Close">
            <X />
          </Button>
        </div>
      </div>
      <ul className="space-y-2 text-sm">
        {result.issued.map((i) => (
          <li key={i.email} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 truncate">
              {i.email} <Badge variant="secondary">{WorkspaceRole.labels[i.role]}</Badge>
            </span>
            <Button size="sm" variant="outline" onClick={() => copy(i.url)}>
              <Copy /> Copy link
            </Button>
          </li>
        ))}
      </ul>
      {result.skipped.length > 0 && (
        <div className="text-sm">
          <p className="font-semibold">Skipped</p>
          <ul className="list-inside list-disc text-muted-foreground">
            {result.skipped.map((s) => (
              <li key={s.line}>
                {s.line}: {s.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function InviteForm({ data }: { data: WorkspaceAdmin }) {
  const invite = useInvite(data.id);
  const roles = assignableRoles(data.myRole);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<WorkspaceRole>('contributor');
  const [result, setResult] = useState<InviteResult | null>(null);
  const full = data.seats.used >= data.seats.max;

  return (
    <section aria-labelledby="m-invite" className="space-y-3">
      <h2 id="m-invite" className="text-lg font-semibold">
        Invite someone
      </h2>
      {result && <Issued result={result} onDone={() => setResult(null)} />}
      {result?.issued.length === 0 && result.skipped.length > 0 && <p className="text-sm text-destructive">{result.skipped[0]!.reason}</p>}
      <form
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          invite.mutate(
            { email: email.trim(), role },
            {
              onSuccess: (r) => {
                setResult(r);
                if (r.issued.length) setEmail('');
              },
              onError: (err) => toast.error(errorMessage(err)),
            },
          );
        }}
      >
        <Field label="Email" htmlFor="m-email" className="flex-1">
          <Input id="m-email" type="email" required placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Role" htmlFor="m-role" className="sm:w-44">
          <RoleSelect id="m-role" value={role} roles={roles} onChange={setRole} />
        </Field>
        <Button type="submit" disabled={invite.isPending || full || !email.trim()}>
          <MailPlus /> Make invitation link
        </Button>
      </form>
      <p className="text-sm text-muted-foreground">
        {full
          ? `All ${data.seats.max} seats are taken, counting open invitations. Remove someone or cancel an invitation first.`
          : 'The link works once, for 14 days, and only for someone signed in with that email, verified.'}
      </p>
    </section>
  );
}

function MemberList({ data }: { data: WorkspaceAdmin }) {
  return (
    <section aria-labelledby="m-list">
      <h2 id="m-list" className="mb-3 text-lg font-semibold">
        People <span className="tabular text-muted-foreground">({data.members.length})</span>
      </h2>
      <ul className="divide-y rounded-lg border">
        {data.members.map((m) => (
          <MemberRow key={m.id} member={m} data={data} />
        ))}
      </ul>
    </section>
  );
}

function MemberRow({ member: m, data }: { member: WorkspaceMember; data: WorkspaceAdmin }) {
  const update = useUpdateMember(data.id);
  const remove = useRemoveMember(data.id);
  const editable = !m.isMe && canManageMember(data.myRole, m.role);
  const roles = assignableRoles(data.myRole);
  const fail = (e: unknown) => toast.error(errorMessage(e));
  const suspended = m.status === 'suspended';

  return (
    <li className={`flex flex-wrap items-center gap-3 p-4 ${suspended ? 'bg-muted/50' : ''}`}>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">
          {m.name || m.email || 'Unnamed member'} {m.isMe && <span className="font-normal text-muted-foreground">(you)</span>}
        </p>
        <p className="truncate text-sm text-muted-foreground">
          {m.name && m.email ? `${m.email} · ` : ''}
          {MemberSource.labels[m.source]}
          {m.joinedAt ? ` ${date(m.joinedAt)}` : ''}
        </p>
      </div>
      {suspended && <Badge variant="outline">{MemberStatus.labels.suspended}</Badge>}
      {editable ? (
        <>
          <div className="w-40">
            <RoleSelect
              id={`role-${m.id}`}
              label={`Role of ${m.name || m.email}`}
              value={m.role}
              roles={roles.includes(m.role) ? roles : [m.role, ...roles]}
              onChange={(role) => update.mutate({ memberId: m.id, role }, { onSuccess: () => toast.success('Role changed'), onError: fail })}
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={update.isPending}
            onClick={() => update.mutate({ memberId: m.id, status: suspended ? 'active' : 'suspended' }, { onError: fail })}
          >
            {suspended ? 'Restore' : 'Suspend'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Remove ${m.name || m.email}`}
            disabled={remove.isPending}
            onClick={() => {
              if (window.confirm(`Remove ${m.name || m.email} from ${data.name}? The projects they added stay.`)) remove.mutate(m.id, { onError: fail });
            }}
          >
            <UserMinus />
          </Button>
        </>
      ) : (
        <Badge variant="secondary">{WorkspaceRole.labels[m.role]}</Badge>
      )}
    </li>
  );
}

function OpenInvites({ data }: { data: WorkspaceAdmin }) {
  const revoke = useRevokeInvite(data.id);
  return (
    <section aria-labelledby="m-open">
      <h2 id="m-open" className="mb-3 text-lg font-semibold">
        Open invitations <span className="tabular text-muted-foreground">({data.invites.length})</span>
      </h2>
      <ul className="divide-y rounded-lg border">
        {data.invites.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-3 p-4">
            <div className="min-w-0 flex-1">
              <p className="truncate">{i.email}</p>
              <p className="tabular text-sm text-muted-foreground">Expires {date(i.expiresAt)}</p>
            </div>
            <Badge variant="secondary">{WorkspaceRole.labels[i.role]}</Badge>
            <Button
              size="sm"
              variant="ghost"
              disabled={revoke.isPending}
              onClick={() => revoke.mutate(i.id, { onSuccess: () => toast.success('Invitation cancelled'), onError: (e) => toast.error(errorMessage(e)) })}
            >
              Cancel
            </Button>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-muted-foreground">Lost a link? Invite the same email again: a new link replaces the old one.</p>
    </section>
  );
}

function ImportForm({ data }: { data: WorkspaceAdmin }) {
  const run = useImportInvites(data.id);
  const roles = assignableRoles(data.myRole);
  const [text, setText] = useState('');
  const [role, setRole] = useState<WorkspaceRole>('viewer');
  const [result, setResult] = useState<InviteResult | null>(null);
  const parsed = parseInviteList(text, role);

  return (
    <div className="space-y-3">
      {result && <Issued result={result} onDone={() => setResult(null)} />}
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          run.mutate(
            { text, role },
            {
              onSuccess: (r) => {
                setResult(r);
                setText('');
              },
              onError: (err) => toast.error(errorMessage(err)),
            },
          );
        }}
      >
        <Field label="Emails" htmlFor="m-import" hint="One per line. Add a role after a comma to override the default: ada@acme.com, editor">
          <Textarea id="m-import" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={'ada@acme.com\nlin@acme.com, editor'} />
        </Field>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Default role" htmlFor="m-import-role" className="w-44">
            <RoleSelect id="m-import-role" value={role} roles={roles} onChange={setRole} />
          </Field>
          <Button type="submit" disabled={run.isPending || parsed.rows.length === 0}>
            <Upload /> Make {parsed.rows.length || ''} invitation{parsed.rows.length === 1 ? '' : 's'}
          </Button>
        </div>
        {parsed.rejected.length > 0 && <p className="text-sm text-muted-foreground">{parsed.rejected.length} line(s) are not an email and will be skipped.</p>}
      </form>
    </div>
  );
}

function DomainSettings({ data }: { data: WorkspaceAdmin }) {
  const save = useWorkspaceSettings(data.id);
  const [domains, setDomains] = useState(data.joinDomains.join(', '));
  const [role, setRole] = useState<WorkspaceRole>(data.joinRole);
  const allowed = data.myRole === 'owner' || data.myRole === 'admin';

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(
          { joinDomains: domains, joinRole: role },
          {
            onSuccess: (d) => {
              setDomains(d.joinDomains.join(', '));
              toast.success(d.joinDomains.length ? `People at ${d.joinDomains.join(', ')} can join` : 'Joining by email domain is off');
            },
            onError: (err) => toast.error(errorMessage(err)),
          },
        );
      }}
    >
      <Field label="Domains" htmlFor="m-domains" hint="Comma-separated, like acme.com. Leave empty to turn this off. They see a Join button on the workspace page.">
        <Input id="m-domains" value={domains} onChange={(e) => setDomains(e.target.value)} placeholder="acme.com" />
      </Field>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="They join as" htmlFor="m-domain-role" className="w-44">
          <RoleSelect id="m-domain-role" value={role} roles={DOMAIN_JOIN_ROLES} onChange={setRole} />
        </Field>
        <Button type="submit" variant="outline" disabled={save.isPending || !allowed}>
          Save
        </Button>
      </div>
    </form>
  );
}
