import request from 'supertest';
import { createHarness, headerAuth, type Harness } from './harness';

/** Requests as a signed-in person, optionally acting for a workspace (x-act-as), as the browser does. */
const as = (h: Harness, who: string, actAs?: string) => {
  const r = (req: request.Test) => {
    req.set('x-test-user', who);
    if (actAs) req.set('x-act-as', actAs);
    return req;
  };
  return {
    get: (url: string) => r(request(h.app).get(url)),
    post: (url: string, body: object = {}) => r(request(h.app).post(url)).send(body),
    patch: (url: string, body: object = {}) => r(request(h.app).patch(url)).send(body),
    put: (url: string, body: object = {}) => r(request(h.app).put(url)).send(body),
    del: (url: string) => r(request(h.app).delete(url)),
  };
};
const tokenOf = (url: string) => url.split('#token=')[1]!;
const users = (h: Harness) => h.fake.table('vitrin_users');
const personId = (h: Harness, externalId: string) => users(h).find((u) => u.external_user_id === externalId)!.id as string;

async function workspace(h: Harness, owner = 'user_owner', body: object = {}) {
  const res = await as(h, owner).post('/api/workspaces', { name: 'Acme Studio', username: 'acme', ...body });
  expect(res.status).toBe(201);
  return res.body.id as string;
}
/** Invites `who` (email who@example.com) and has them accept. */
async function join(h: Harness, ws: string, who: string, role: string, by = 'user_owner') {
  const inv = await as(h, by).post(`/api/workspaces/${ws}/invites`, { email: `${who}@example.com`, role });
  expect(inv.status).toBe(201);
  const ok = await as(h, who).post('/api/invites/accept', { token: tokenOf(inv.body.issued[0].url) });
  expect(ok.status).toBe(200);
}
async function project(h: Harness, who: string, ws: string, body: object = {}) {
  const res = await as(h, who, ws).post('/api/projects', { title: 'Tool', status: 'published', ...body });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

describe('workspaces', () => {
  it('a person creates one on their plan: they own it, its page starts members-only, and a second needs Pro', async () => {
    const h = createHarness();
    const ws = await workspace(h);
    const list = await as(h, 'user_owner').get('/api/workspaces');
    expect(list.body.workspaces).toEqual([expect.objectContaining({ id: ws, name: 'Acme Studio', username: 'acme', role: 'owner', isPublic: false, memberCount: 1 })]);
    expect(list.body.canCreate).toBe(0);
    expect((await request(h.app).get('/api/public/u/acme')).status).toBe(404);

    const second = await as(h, 'user_owner').post('/api/workspaces', { name: 'Other', username: 'other-co' });
    expect(second.status).toBe(403);
    expect(second.body.code).toBe('quota_exceeded');

    // The dashboard works on the workspace through x-act-as, with the owner's role.
    const me = await as(h, 'user_owner', ws).get('/api/me');
    expect(me.body.workspace).toEqual({ id: ws, name: 'Acme Studio', username: 'acme', role: 'owner' });
    expect(me.body.managing).toBe(true);
  });

  it('an invitation works once, only for the email it was sent to, and only once that email is verified', async () => {
    const h = createHarness({ auth: headerAuth({ unverified: ['user_unverified'] }) });
    const ws = await workspace(h);
    const inv = await as(h, 'user_owner').post(`/api/workspaces/${ws}/invites`, { email: 'user_ed@example.com', role: 'editor' });
    const token = tokenOf(inv.body.issued[0].url);

    expect((await request(h.app).post('/api/invites/check').send({ token })).body).toEqual({ workspaceName: 'Acme Studio', username: 'acme', role: 'editor', email: 'u…@example.com' });
    const wrong = await as(h, 'user_other').post('/api/invites/accept', { token });
    expect(wrong.status).toBe(403);
    expect(wrong.body.code).toBe('email_mismatch');

    const ok = await as(h, 'user_ed').post('/api/invites/accept', { token });
    expect(ok.body).toMatchObject({ id: ws, role: 'editor' });
    expect((await as(h, 'user_ed').post('/api/invites/accept', { token })).status).toBe(410);
    // Only a hash of the token is stored.
    expect(JSON.stringify(h.fake.table('vitrin_invites'))).not.toContain(token);

    const inv2 = await as(h, 'user_owner').post(`/api/workspaces/${ws}/invites`, { email: 'user_unverified@example.com', role: 'viewer' });
    const unverified = await as(h, 'user_unverified').post('/api/invites/accept', { token: tokenOf(inv2.body.issued[0].url) });
    expect(unverified.status).toBe(403);
    expect(unverified.body.code).toBe('email_unverified');
  });

  it('an invitation also waits in the invitee’s own list, matched by their verified email', async () => {
    const h = createHarness();
    const ws = await workspace(h);
    await as(h, 'user_owner').post(`/api/workspaces/${ws}/invites`, { email: 'user_v@example.com', role: 'viewer' });
    const list = await as(h, 'user_v').get('/api/workspaces');
    expect(list.body.invitations).toEqual([expect.objectContaining({ workspaceId: ws, workspaceName: 'Acme Studio', role: 'viewer' })]);
    expect((await as(h, 'user_stranger').get('/api/workspaces')).body.invitations).toEqual([]);
    expect((await as(h, 'user_stranger').post(`/api/invites/${list.body.invitations[0].id}/accept`)).status).toBe(403);
    expect((await as(h, 'user_v').post(`/api/invites/${list.body.invitations[0].id}/accept`)).status).toBe(200);
    expect((await as(h, 'user_v').get('/api/workspaces')).body.workspaces[0]).toMatchObject({ id: ws, role: 'viewer' });
  });

  it('roles decide what each member may do in the dashboard', async () => {
    const h = createHarness();
    const ws = await workspace(h);
    await join(h, ws, 'user_admin', 'admin');
    await join(h, ws, 'user_ed', 'editor');
    await join(h, ws, 'user_con', 'contributor');
    await join(h, ws, 'user_view', 'viewer');

    // Viewers see the page, not the dashboard.
    expect((await as(h, 'user_view', ws).get('/api/projects')).status).toBe(403);
    // A stranger cannot act for the workspace at all.
    expect((await as(h, 'user_stranger', ws).get('/api/projects')).status).toBe(403);

    // Contributors add projects and edit only their own.
    const mine = await project(h, 'user_con', ws);
    const theirs = await project(h, 'user_ed', ws);
    expect((await as(h, 'user_con', ws).patch(`/api/projects/${mine}`, { title: 'Mine' })).status).toBe(200);
    expect((await as(h, 'user_con', ws).patch(`/api/projects/${theirs}`, { title: 'Nope' })).status).toBe(403);
    expect((await as(h, 'user_con', ws).del(`/api/projects/${theirs}`)).status).toBe(403);
    expect((await as(h, 'user_con', ws).post('/api/categories', { name: 'Clients' })).status).toBe(403);
    expect((await as(h, 'user_con', ws).get('/api/projects')).body).toHaveLength(2);

    // Editors edit anything and run the catalogue, but not the page or its people.
    expect((await as(h, 'user_ed', ws).patch(`/api/projects/${mine}`, { title: 'Edited' })).status).toBe(200);
    expect((await as(h, 'user_ed', ws).post('/api/categories', { name: 'Clients' })).status).toBe(201);
    expect((await as(h, 'user_ed', ws).patch('/api/me/profile', { headline: 'x' })).status).toBe(403);
    expect((await as(h, 'user_ed').get(`/api/workspaces/${ws}/admin`)).status).toBe(403);

    // Admins run the page and the people.
    expect((await as(h, 'user_admin', ws).patch('/api/me/profile', { headline: 'We build tools' })).status).toBe(200);
    expect((await as(h, 'user_admin').get(`/api/workspaces/${ws}/admin`)).body.members).toHaveLength(5);

    // Projects belong to the workspace, and record who added them.
    const row = h.fake.table('vitrin_projects').find((p) => p.id === mine)!;
    expect(row.owner).toBe(ws);
    expect(row.created_by).toBe(personId(h, 'user_con'));
  });

  it('admins manage people below admin; only owners touch admins and owners; there is always an owner', async () => {
    const h = createHarness();
    const ws = await workspace(h);
    await join(h, ws, 'user_admin', 'admin');
    await join(h, ws, 'user_ed', 'editor');
    const members = (await as(h, 'user_owner').get(`/api/workspaces/${ws}/admin`)).body.members as { id: string; role: string; isMe: boolean }[];
    const owner = members.find((m) => m.role === 'owner')!;
    const adminM = members.find((m) => m.role === 'admin')!;
    const editor = members.find((m) => m.role === 'editor')!;

    expect((await as(h, 'user_admin').patch(`/api/workspaces/${ws}/members/${editor.id}`, { role: 'contributor' })).status).toBe(200);
    expect((await as(h, 'user_admin').patch(`/api/workspaces/${ws}/members/${editor.id}`, { role: 'admin' })).status).toBe(403);
    expect((await as(h, 'user_admin').patch(`/api/workspaces/${ws}/members/${owner.id}`, { status: 'suspended' })).status).toBe(403);
    expect((await as(h, 'user_admin').post(`/api/workspaces/${ws}/invites`, { email: 'x@example.com', role: 'admin' })).body.skipped).toHaveLength(1);

    // The only owner cannot step down, be suspended or leave.
    expect((await as(h, 'user_owner').patch(`/api/workspaces/${ws}/members/${owner.id}`, { role: 'admin' })).status).toBe(409);
    expect((await as(h, 'user_owner').post(`/api/workspaces/${ws}/leave`)).status).toBe(409);
    // With a second owner, they can.
    expect((await as(h, 'user_owner').patch(`/api/workspaces/${ws}/members/${adminM.id}`, { role: 'owner' })).status).toBe(200);
    expect((await as(h, 'user_owner').post(`/api/workspaces/${ws}/leave`)).status).toBe(204);
    expect((await as(h, 'user_owner', ws).get('/api/projects')).status).toBe(403);
    // Removed people are kept as rows, never deleted.
    expect(h.fake.table('vitrin_members').find((m) => m.id === owner.id)!.status).toBe('removed');
  });

  it('a suspended member loses access at once and cannot let themselves back in', async () => {
    const h = createHarness();
    const ws = await workspace(h);
    await join(h, ws, 'user_ed', 'editor');
    await as(h, 'user_owner').patch(`/api/workspaces/${ws}/settings`, { joinDomains: 'example.com', joinRole: 'editor' });
    const ed = ((await as(h, 'user_owner').get(`/api/workspaces/${ws}/admin`)).body.members as { id: string; role: string }[]).find((m) => m.role === 'editor')!;
    await as(h, 'user_owner').patch(`/api/workspaces/${ws}/members/${ed.id}`, { status: 'suspended' });
    expect((await as(h, 'user_ed', ws).get('/api/projects')).status).toBe(403);
    expect((await as(h, 'user_ed').post(`/api/workspaces/${ws}/join`)).status).toBe(403);
  });

  it('members-only projects reach members, and never visitors, the project page or the directory', async () => {
    const h = createHarness();
    const ws = await workspace(h, 'user_owner', { isPublic: true });
    await join(h, ws, 'user_view', 'viewer');
    await as(h, 'user_owner', ws).patch('/api/me/profile', { listed: true });
    await project(h, 'user_owner', ws, { title: 'Client showcase' });
    await project(h, 'user_owner', ws, { title: 'Internal pricing tool', visibility: 'members' });

    const titles = (body: { projects: { title: string }[] }) => body.projects.map((p) => p.title);
    expect(titles((await request(h.app).get('/api/public/u/acme')).body)).toEqual(['Client showcase']);
    expect(titles((await as(h, 'user_stranger').get('/api/public/u/acme')).body)).toEqual(['Client showcase']);
    const member = await as(h, 'user_view').get('/api/public/u/acme');
    expect(titles(member.body).sort()).toEqual(['Client showcase', 'Internal pricing tool']);
    expect(member.headers['cache-control']).toContain('no-store');
    expect(member.body.workspace).toMatchObject({ id: ws, role: 'viewer' });

    expect((await request(h.app).get('/api/public/u/acme/internal-pricing-tool')).status).toBe(404);
    expect((await as(h, 'user_view').get('/api/public/u/acme/internal-pricing-tool')).status).toBe(200);

    const dir = await request(h.app).get('/api/directory/projects');
    expect(dir.body.items.map((p: { title: string }) => p.title)).toEqual(['Client showcase']);
  });

  it('a members-only workspace page opens for its members and stays a 404 for everyone else', async () => {
    const h = createHarness();
    await workspace(h);
    const ws = users(h).find((u) => u.kind === 'workspace')!.id as string;
    await join(h, ws, 'user_view', 'viewer');
    expect((await as(h, 'user_view').get('/api/public/u/acme')).status).toBe(200);
    expect((await as(h, 'user_stranger').get('/api/public/u/acme')).status).toBe(404);
  });

  it('inviting the same email again cancels the earlier link, and a cancelled invitation leaves the invitee’s list', async () => {
    const h = createHarness();
    const ws = await workspace(h);
    const first = tokenOf((await as(h, 'user_owner').post(`/api/workspaces/${ws}/invites`, { email: 'user_v@example.com' })).body.issued[0].url);
    const second = tokenOf((await as(h, 'user_owner').post(`/api/workspaces/${ws}/invites`, { email: 'user_v@example.com' })).body.issued[0].url);
    expect((await request(h.app).post('/api/invites/check').send({ token: first })).status).toBe(410);
    expect((await request(h.app).post('/api/invites/check').send({ token: second })).status).toBe(200);
    expect((await as(h, 'user_v').get('/api/workspaces')).body.invitations).toHaveLength(1);

    const open = (await as(h, 'user_owner').get(`/api/workspaces/${ws}/admin`)).body.invites as { id: string }[];
    await as(h, 'user_owner').del(`/api/workspaces/${ws}/invites/${open[0]!.id}`);
    expect((await as(h, 'user_v').get('/api/workspaces')).body.invitations).toEqual([]);
  });

  it('an expired invitation stops working and leaves the invitee’s list', async () => {
    const h = createHarness();
    const ws = await workspace(h);
    const token = tokenOf((await as(h, 'user_owner').post(`/api/workspaces/${ws}/invites`, { email: 'user_v@example.com' })).body.issued[0].url);
    h.fake.table('vitrin_invites')[0]!.expires_at = new Date(Date.now() - 1000).toISOString();
    expect((await as(h, 'user_v').get('/api/workspaces')).body.invitations).toEqual([]);
    expect((await as(h, 'user_v').post('/api/invites/accept', { token })).status).toBe(410);
    expect((await as(h, 'user_owner').get(`/api/workspaces/${ws}/admin`)).body.seats.used).toBe(1);
  });

  it('members-only is refused on a person’s own page', async () => {
    const h = createHarness();
    const res = await as(h, 'user_solo').post('/api/projects', { title: 'Hidden', visibility: 'members' });
    expect(res.status).toBe(400);
  });

  it('people with a listed company email domain may join themselves, at the role the admins chose', async () => {
    const h = createHarness({ auth: headerAuth({ unverified: ['user_unverified'] }) });
    const ws = await workspace(h, 'user_owner', { isPublic: true });
    expect((await as(h, 'user_new').get('/api/public/u/acme')).body.workspace.canJoin).toBe(false);
    expect((await as(h, 'user_new').post(`/api/workspaces/${ws}/join`)).status).toBe(403);

    const set = await as(h, 'user_owner').patch(`/api/workspaces/${ws}/settings`, { joinDomains: '@Example.com, not a domain', joinRole: 'contributor' });
    expect(set.body.joinDomains).toEqual(['example.com']);
    expect((await as(h, 'user_new').get('/api/public/u/acme')).body.workspace.canJoin).toBe(true);
    expect((await as(h, 'user_new').post(`/api/workspaces/${ws}/join`)).body).toMatchObject({ role: 'contributor' });
    expect((await as(h, 'user_unverified').post(`/api/workspaces/${ws}/join`)).status).toBe(403);
    // Joining can never hand out admin.
    expect((await as(h, 'user_owner').patch(`/api/workspaces/${ws}/settings`, { joinRole: 'admin' })).status).toBe(400);
  });

  it('bulk import invites each new email once, skips members and bad lines, and stops at the seat limit', async () => {
    const h = createHarness();
    const ws = await workspace(h);
    await join(h, ws, 'user_ed', 'editor');
    const res = await as(h, 'user_owner').post(`/api/workspaces/${ws}/invites/import`, {
      text: 'a@acme.com, editor\nA@acme.com\nuser_ed@example.com\nnot-an-email\nb@acme.com, contributor\nc@acme.com\nd@acme.com',
      role: 'viewer',
    });
    expect(res.status).toBe(201);
    // Free: 5 seats. Owner + editor + a + b + c fill them; d does not fit.
    expect(res.body.issued.map((i: { email: string; role: string }) => `${i.email}:${i.role}`)).toEqual(['a@acme.com:viewer', 'b@acme.com:contributor', 'c@acme.com:viewer']);
    expect(res.body.skipped.map((s: { line: string }) => s.line)).toEqual(['not-an-email', 'user_ed@example.com', 'd@acme.com']);
    // Revoking an invitation frees its seat.
    const open = (await as(h, 'user_owner').get(`/api/workspaces/${ws}/admin`)).body.invites as { id: string }[];
    expect(open).toHaveLength(3);
    expect((await as(h, 'user_owner').del(`/api/workspaces/${ws}/invites/${open[0]!.id}`)).status).toBe(204);
    expect((await as(h, 'user_owner').get(`/api/workspaces/${ws}/admin`)).body.seats).toEqual({ used: 4, max: 5 });
  });
});
