/**
 * Gateway planner integration test. Runs against the live API
 * (`docker compose up -d api`), like the other integration tests:
 *   pnpm --filter @aq/api test:integration
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const API = process.env.API_URL ?? 'http://localhost:3000';
const ORIGIN = process.env.CORS_ORIGIN ?? 'http://localhost:5173';
const admin = {
  'Content-Type': 'application/json',
  'X-API-Key': process.env.ADMIN_API_KEY ?? 'ci-test-admin-key',
};

const radio = {
  freqMHz: 868,
  nodeTxDbm: 12,
  nodeGainDbi: 2,
  gatewayTxDbm: 11,
  gatewayGainDbi: 3,
  cableLossDb: 0.5,
  fadeMarginDb: 10,
  clutterDb: 10,
};
const site = (id: string, kind: 'gateway' | 'node') => ({
  id,
  kind,
  name: id,
  lat: 34.44,
  lon: 35.85,
  heightM: 3,
  mount: 'ground',
});
const planBody = (name: string) => ({ name, data: { sites: [site('gw-1', 'gateway')], radio } });

interface Member {
  id: string;
  token: string;
}

const bearer = (m: Member) => ({
  'Content-Type': 'application/json',
  Authorization: `Bearer ${m.token}`,
});

async function call(
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown>; cookie: string | null }> {
  const res = await fetch(`${API}/planner${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  return { status: res.status, json, cookie: res.headers.get('set-cookie') };
}

describe('gateway planner API', () => {
  let editor: Member;
  let viewer: Member;
  const created: string[] = [];
  const stamp = Date.now();

  beforeAll(async () => {
    const make = async (role: string): Promise<Member> => {
      const res = await call('POST', '/members', admin, { name: `test ${role} ${stamp}`, role });
      expect(res.status).toBe(201);
      return res.json as unknown as Member;
    };
    editor = await make('editor');
    viewer = await make('viewer');
  });

  afterAll(async () => {
    for (const id of created) await call('DELETE', `/plans/${id}`, bearer(editor));
    for (const m of [editor, viewer]) if (m) await call('DELETE', `/members/${m.id}`, admin);
  });

  it('mints a key once and never lists it again', async () => {
    expect(editor.token).toMatch(/^agp_[A-Za-z0-9_-]{43}$/);
    const list = await fetch(`${API}/planner/members`, { headers: admin });
    const text = await list.text();
    expect(list.status).toBe(200);
    expect(text).toContain(editor.id);
    expect(text).not.toContain(editor.token);
    expect(text).not.toContain('tokenHash');
  });

  it('keeps member management behind the admin key', async () => {
    expect((await call('GET', '/members')).status).toBe(401);
    expect((await call('GET', '/members', bearer(editor))).status).toBe(401);
    expect(
      (await call('POST', '/members', bearer(editor), { name: 'x', role: 'editor' })).status,
    ).toBe(401);
  });

  it('turns away strangers and unknown keys', async () => {
    expect((await call('GET', '/plans')).status).toBe(401);
    const fake = { Authorization: `Bearer agp_${'A'.repeat(43)}` };
    expect((await call('GET', '/plans', fake)).status).toBe(401);
    expect((await call('POST', '/session', admin, { token: `agp_${'A'.repeat(43)}` })).status).toBe(
      401,
    );
  });

  it('lets a viewer read and only an editor write', async () => {
    expect((await call('POST', '/plans', bearer(viewer), planBody('viewer plan'))).status).toBe(
      403,
    );
    const made = await call('POST', '/plans', bearer(editor), planBody(`plan ${stamp}`));
    expect(made.status).toBe(201);
    const id = String(made.json.id);
    created.push(id);
    expect(made.json).toMatchObject({ version: 1, visibility: 'team', gateways: 1, nodes: 0 });
    expect(made.json.createdBy).toBe(`test editor ${stamp}`);

    expect((await call('GET', `/plans/${id}`, bearer(viewer))).status).toBe(200);
    expect((await call('GET', '/plans', bearer(viewer))).status).toBe(200);
    expect((await call('PUT', `/plans/${id}`, bearer(viewer), { version: 1, name: 'v' })).status).toBe(
      403,
    );
    expect((await call('DELETE', `/plans/${id}`, bearer(viewer))).status).toBe(403);
  });

  it('refuses a save over a version that has moved on, and says who moved it', async () => {
    const made = await call('POST', '/plans', bearer(editor), planBody(`conflict ${stamp}`));
    const id = String(made.json.id);
    created.push(id);
    const data = { sites: [site('gw-1', 'gateway'), site('n-1', 'node')], radio };

    const first = await call('PUT', `/plans/${id}`, bearer(editor), { version: 1, data });
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({ version: 2, nodes: 1 });

    const stale = await call('PUT', `/plans/${id}`, bearer(editor), { version: 1, name: 'lost' });
    expect(stale.status).toBe(409);
    expect(stale.json).toMatchObject({ version: 2, updatedBy: `test editor ${stamp}` });
    const after = await call('GET', `/plans/${id}`, bearer(editor));
    expect(after.json.name).toBe(`conflict ${stamp}`);
    expect(after.json.nodes).toBe(1);
  });

  it('rejects a plan that is malformed', async () => {
    const bad = async (body: unknown): Promise<number> =>
      (await call('POST', '/plans', bearer(editor), body)).status;
    expect(await bad({ name: 'x', data: { sites: [], radio }, extra: 1 })).toBe(400);
    expect(await bad({ name: '', data: { sites: [], radio } })).toBe(400);
    expect(await bad({ name: 'x', data: { sites: [{ ...site('a', 'node'), lat: 200 }], radio } })).toBe(
      400,
    );
    expect(
      await bad({ name: 'x', data: { sites: [site('a', 'node'), site('a', 'node')], radio } }),
    ).toBe(400);
    expect(await bad({ name: 'x', data: { sites: [{ ...site('a', 'node'), kind: 'tower' }], radio } })).toBe(
      400,
    );
  });

  it('shows a team plan to nobody outside, and a public plan to anyone, read-only', async () => {
    const made = await call('POST', '/plans', bearer(editor), planBody(`shared ${stamp}`));
    const id = String(made.json.id);
    created.push(id);
    // Hidden and missing look the same from outside.
    expect((await call('GET', `/plans/${id}`)).status).toBe(404);
    expect((await call('GET', '/plans/00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await call('GET', '/plans/not-an-id')).status).toBe(404);

    const shared = await call('PUT', `/plans/${id}`, bearer(editor), {
      version: 1,
      visibility: 'public',
    });
    expect(shared.status).toBe(200);
    const open = await call('GET', `/plans/${id}`);
    expect(open.status).toBe(200);
    expect(open.json.name).toBe(`shared ${stamp}`);
    expect(
      (await call('PUT', `/plans/${id}`, { 'Content-Type': 'application/json' }, { version: 2, name: 'x' }))
        .status,
    ).toBe(401);
    expect((await call('GET', '/plans')).status).toBe(401);
  });

  it('signs a browser in with a cookie scripts cannot read, and checks where changes come from', async () => {
    const signIn = await call('POST', '/session', admin, { token: editor.token });
    expect(signIn.status).toBe(200);
    expect(signIn.json).toEqual({ name: `test editor ${stamp}`, role: 'editor' });
    expect(signIn.cookie).toMatch(/HttpOnly/i);
    expect(signIn.cookie).toMatch(/SameSite=Strict/i);
    const cookie = String(signIn.cookie).split(';')[0];

    const me = await call('GET', '/session', { Cookie: cookie });
    expect(me.json).toEqual({ name: `test editor ${stamp}`, role: 'editor' });

    const made = await call('POST', '/plans', bearer(editor), planBody(`cookie ${stamp}`));
    const id = String(made.json.id);
    created.push(id);
    const put = (headers: Record<string, string>) =>
      call('PUT', `/plans/${id}`, { 'Content-Type': 'application/json', Cookie: cookie, ...headers }, {
        version: 1,
        name: `cookie ${stamp} renamed`,
      });
    // A cookie alone is not enough to change something: the request must come from our own pages.
    expect((await put({})).status).toBe(403);
    expect((await put({ Origin: 'https://evil.example' })).status).toBe(403);
    expect((await put({ Origin: ORIGIN })).status).toBe(200);

    const out = await call('DELETE', '/session', { Cookie: cookie });
    expect(out.status).toBe(204);
    expect(out.cookie).toMatch(/Max-Age=0/);
  });

  it('shuts a key out the moment it is revoked', async () => {
    const res = await call('POST', '/members', admin, { name: `temp ${stamp}`, role: 'viewer' });
    const temp = res.json as unknown as Member;
    expect((await call('GET', '/plans', bearer(temp))).status).toBe(200);
    expect((await call('DELETE', `/members/${temp.id}`, admin)).status).toBe(204);
    expect((await call('GET', '/plans', bearer(temp))).status).toBe(401);
    expect((await call('DELETE', `/members/${temp.id}`, admin)).status).toBe(404);
  });

  it('deletes a plan for everyone', async () => {
    const made = await call('POST', '/plans', bearer(editor), planBody(`gone ${stamp}`));
    const id = String(made.json.id);
    expect((await call('DELETE', `/plans/${id}`, bearer(editor))).status).toBe(204);
    expect((await call('GET', `/plans/${id}`, bearer(editor))).status).toBe(404);
    const list = await call('GET', '/plans', bearer(editor));
    expect(JSON.stringify(list.json)).not.toContain(id);
  });
});
