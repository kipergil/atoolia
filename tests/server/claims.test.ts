import request from 'supertest';
import { hashToken } from '../../server/services/claims';
import { createHarness, headerAuth, seedMember, type Harness } from './harness';

function admin(h: Harness) {
  const user = seedMember(h.fake, 'user_admin');
  h.fake.table('vitrin_users').find((u) => u.id === user.id)!.is_admin = true;
  return user;
}
const as = (h: Harness, who: string) => ({
  get: (url: string) => request(h.app).get(url).set('x-test-user', who),
  post: (url: string, body: object = {}) => request(h.app).post(url).set('x-test-user', who).send(body),
  del: (url: string) => request(h.app).delete(url).set('x-test-user', who),
});
const tokenOf = (url: string) => url.split('#claim=')[1];

async function curated(h: Harness, username = 'halil-turkmen') {
  admin(h);
  const made = await as(h, 'user_admin').post('/api/admin/curated', { displayName: 'Halil Türkmen', username });
  expect(made.status).toBe(201);
  return made.body.accountId as string;
}
async function link(h: Harness, accountId: string, body: object = {}) {
  const res = await as(h, 'user_admin').post(`/api/admin/curated/${accountId}/link`, body);
  expect(res.status).toBe(200);
  return tokenOf(res.body.url);
}
const userRow = (h: Harness, id: string) => h.fake.table('vitrin_users').find((u) => u.id === id)!;

describe('curated pages and claim links', () => {
  it('an admin sets a page up; the owner claims it with the link and it becomes theirs', async () => {
    const h = createHarness();
    const accountId = await curated(h);
    const page = h.fake.table('vitrin_profiles').find((p) => p.owner === accountId)!;
    expect(page).toMatchObject({ username: 'halil-turkmen', display_name: 'Halil Türkmen', listed: false });

    const res = await as(h, 'user_admin').post(`/api/admin/curated/${accountId}/link`);
    expect(res.body.url).toMatch(/^https:\/\/vitrin\.test\/u\/halil-turkmen#claim=[\w-]{40,}$/);
    const token = tokenOf(res.body.url);

    expect((await request(h.app).post('/api/claims/check').send({ token })).body).toEqual({ username: 'halil-turkmen', displayName: 'Halil Türkmen', emailLocked: false });
    expect((await request(h.app).post('/api/claims/redeem').send({ token })).status).toBe(401);

    const claim = await as(h, 'user_halil').post('/api/claims/redeem', { token });
    expect(claim.status).toBe(200);
    expect(claim.body).toEqual({ username: 'halil-turkmen' });
    expect(userRow(h, accountId)).toMatchObject({ external_user_id: 'user_halil', email: 'user_halil@example.com', curated: false });
    expect(userRow(h, accountId).claimed_at).toBeTruthy();

    const me = await as(h, 'user_halil').get('/api/me');
    expect(me.body).toMatchObject({ id: accountId, curated: false, managing: false, profile: { username: 'halil-turkmen' } });

    // Single use.
    expect((await as(h, 'user_other').post('/api/claims/redeem', { token })).status).toBe(410);
    expect((await request(h.app).post('/api/claims/check').send({ token })).status).toBe(410);
  });

  it('only a hash of the token is stored, and the admin list never shows a token', async () => {
    const h = createHarness();
    const accountId = await curated(h);
    const token = await link(h, accountId, { email: 'Halil@Example.com' });
    const row = h.fake.table('vitrin_claims')[0];
    expect(row.token_hash).toBe(hashToken(token));
    expect(JSON.stringify(h.fake.table('vitrin_claims'))).not.toContain(token);
    const list = await as(h, 'user_admin').get('/api/admin/curated');
    expect(list.body).toEqual([expect.objectContaining({ accountId, username: 'halil-turkmen', status: 'link_open', lockedTo: 'halil@example.com' })]);
    expect(JSON.stringify(list.body)).not.toContain(token);
  });

  it('a new link cancels the old one; cancelling stops it; an expired link fails', async () => {
    const h = createHarness();
    const accountId = await curated(h);
    const first = await link(h, accountId);
    const second = await link(h, accountId);
    expect((await request(h.app).post('/api/claims/check').send({ token: first })).status).toBe(410);
    expect((await request(h.app).post('/api/claims/check').send({ token: second })).status).toBe(200);

    expect((await as(h, 'user_admin').del(`/api/admin/curated/${accountId}/link`)).status).toBe(204);
    expect((await as(h, 'user_halil').post('/api/claims/redeem', { token: second })).status).toBe(410);

    const third = await link(h, accountId, { days: 1 });
    h.fake.table('vitrin_claims').find((c) => c.token_hash === hashToken(third))!.expires_at = new Date(Date.now() - 1000).toISOString();
    expect((await as(h, 'user_halil').post('/api/claims/redeem', { token: third })).status).toBe(410);
    expect((await as(h, 'user_admin').get('/api/admin/curated')).body[0].status).toBe('link_expired');
    expect(userRow(h, accountId).curated).toBe(true);
  });

  it('an email-locked link: refused for another email or an unverified one, accepted for the right one', async () => {
    const h = createHarness();
    const accountId = await curated(h);
    const token = await link(h, accountId, { email: 'USER_HALIL@example.com' });
    expect((await request(h.app).post('/api/claims/check').send({ token })).body.emailLocked).toBe(true);

    const wrong = await as(h, 'user_someone').post('/api/claims/redeem', { token });
    expect(wrong.status).toBe(403);
    expect(wrong.body.code).toBe('email_mismatch');

    expect((await as(h, 'user_halil').post('/api/claims/redeem', { token })).status).toBe(200);
    expect(userRow(h, accountId).external_user_id).toBe('user_halil');

    // The right address, but Clerk has not verified it: refused.
    const u = createHarness({ auth: headerAuth({ unverified: ['user_halil'] }) });
    const id2 = await curated(u);
    const t2 = await link(u, id2, { email: 'user_halil@example.com' });
    const res = await as(u, 'user_halil').post('/api/claims/redeem', { token: t2 });
    expect(res.status).toBe(403);
    expect(userRow(u, id2).curated).toBe(true);
  });

  it('a claimer who already has projects is refused and nothing changes; a blank account is moved aside', async () => {
    const h = createHarness();
    const accountId = await curated(h);
    const busy = seedMember(h.fake, 'user_busy');
    h.fake.table('vitrin_projects').push({ id: crypto.randomUUID(), owner: busy.id, title: 'Mine', slug: 'mine', status: 'draft', kind: 'app', featured: false, listed: true, embed_enabled: false, feedback_enabled: true, sort_order: 0 });
    const token = await link(h, accountId);
    const refused = await as(h, 'user_busy').post('/api/claims/redeem', { token });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('already_has_page');
    expect(userRow(h, accountId)).toMatchObject({ curated: true });
    expect(h.fake.table('vitrin_claims')[0].used_at).toBeNull();

    // Signed up a moment ago: the webhook made a blank account and page.
    const blank = seedMember(h.fake, 'user_new');
    const ok = await as(h, 'user_new').post('/api/claims/redeem', { token });
    expect(ok.status).toBe(200);
    expect(userRow(h, accountId).external_user_id).toBe('user_new');
    expect(userRow(h, blank.id).external_user_id).toMatch(/^retired_user_new_/);
    expect(h.fake.table('vitrin_users')).toHaveLength(4); // nothing deleted
    const blankPage = h.fake.table('vitrin_profiles').find((p) => p.owner === blank.id)!;
    expect(blankPage).toMatchObject({ is_public: false });
    expect(blankPage.username).toMatch(/^retired-/);
    expect((await as(h, 'user_new').get('/api/me')).body.profile.username).toBe('halil-turkmen');
  });

  it('a link stops working once its page is no longer curated', async () => {
    const h = createHarness();
    const accountId = await curated(h);
    const token = await link(h, accountId);
    userRow(h, accountId).curated = false; // e.g. taken out of curation by hand in Directus
    expect((await request(h.app).post('/api/claims/check').send({ token })).status).toBe(410);
    expect((await as(h, 'user_halil').post('/api/claims/redeem', { token })).status).toBe(410);
    expect(userRow(h, accountId).external_user_id).not.toBe('user_halil');
  });

  it('only admins create pages, make links or list them', async () => {
    const h = createHarness();
    const accountId = await curated(h);
    seedMember(h.fake, 'user_plain');
    expect((await as(h, 'user_plain').get('/api/admin/curated')).status).toBe(403);
    expect((await as(h, 'user_plain').post('/api/admin/curated', { displayName: 'X', username: 'someone-new' })).status).toBe(403);
    expect((await as(h, 'user_plain').post(`/api/admin/curated/${accountId}/link`)).status).toBe(403);
    expect((await as(h, 'user_plain').del(`/api/admin/curated/${accountId}/link`)).status).toBe(403);
    expect(h.fake.table('vitrin_claims')).toHaveLength(0);
    expect((await as(h, 'user_admin').post('/api/admin/curated', { displayName: 'Dup', username: 'halil-turkmen' })).status).toBe(409);
  });
});

describe('managing a curated page', () => {
  it('an admin works on a curated page with x-act-as; a non-admin cannot; a claimed or ordinary account cannot be managed', async () => {
    const h = createHarness();
    const accountId = await curated(h);
    const plain = seedMember(h.fake, 'user_plain');

    const made = await request(h.app).post('/api/projects').set('x-test-user', 'user_admin').set('x-act-as', accountId).send({ title: 'EuroStay' });
    expect(made.status).toBe(201);
    expect(h.fake.table('vitrin_projects').find((p) => p.title === 'EuroStay')!.owner).toBe(accountId);
    const me = await request(h.app).get('/api/me').set('x-test-user', 'user_admin').set('x-act-as', accountId);
    expect(me.body).toMatchObject({ id: accountId, isAdmin: true, managing: true, curated: true, profile: { username: 'halil-turkmen' } });

    expect((await request(h.app).post('/api/projects').set('x-test-user', 'user_plain').set('x-act-as', accountId).send({ title: 'Nope' })).status).toBe(403);
    expect((await request(h.app).get('/api/me').set('x-test-user', 'user_admin').set('x-act-as', plain.id)).status).toBe(403);
    expect((await request(h.app).post('/api/billing/checkout').set('x-test-user', 'user_admin').set('x-act-as', accountId)).status).toBe(403);

    const token = await link(h, accountId);
    await as(h, 'user_halil').post('/api/claims/redeem', { token });
    expect((await request(h.app).get('/api/me').set('x-test-user', 'user_admin').set('x-act-as', accountId)).status).toBe(403);
  });
});
