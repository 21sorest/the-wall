// Google sign-in and wall owners, through real HTTP requests to the Worker under `wrangler dev`.
// Nothing here calls Google: the users and sessions are written into the local D1 before the Worker starts.
const {test, before, after} = require('node:test');
const assert = require('node:assert');
const {startWorker, fakeUser, sessionCookie: cookie} = require('./dev-server.js');
// The Worker allows 5 new walls a minute from one visitor, and this file makes 5.

const ada = cookie('ada-token'), bo = cookie('bo-token');
let worker;
before(async () => { worker = await startWorker({seed: fakeUser('ada', 'Ada', 'ada-token', 'ada-other') + fakeUser('bo', 'Bo', 'bo-token')}); });
after(() => worker?.stop());

const call = (path, {as, key, ...options} = {}) => fetch(worker.origin + path, {...options,
  headers: {...as && {cookie: as}, ...key && {authorization: 'Bearer ' + key}, origin: worker.origin, ...options.body && {'content-type': 'application/json'}}});
const wall = name => JSON.stringify({name, theme: 'comic', albums: [{id: 'a1', name: 'Album'}], artists: []});
const create = async as => (await call('/api/walls', {method: 'POST', body: wall('New'), as})).json();
const replace = (id, options) => call('/api/walls/' + id, {method: 'PUT', body: wall('Replaced'), ...options});
const me = (as, keys = {}) => call('/api/me', {method: 'POST', body: JSON.stringify(keys), as}).then(response => response.json());
const name = async (as, keys) => (await me(as, keys)).name;

test('a session cookie signs the visitor in, and no cookie or a forged one does not', async () => {
  assert.strictEqual(await name(ada), 'Ada');
  assert.deepStrictEqual(await me(undefined), {name: null});
  assert.deepStrictEqual(await me(cookie('made-up-token')), {name: null});
  assert.deepStrictEqual(await me('better-auth.session_token=ada-token.' + 'A'.repeat(43) + '%3D'), {name: null});
  const session = await (await call('/api/auth/get-session', {as: ada})).json();
  assert.strictEqual(session.user.name, 'Ada');
});

test('signing in claims the walls whose keys fit, and only those', async () => {
  const good = await create(), bad = await create();
  await me(ada, {[good.id]: good.key, [bad.id]: 'f'.repeat(64)});
  assert.strictEqual((await replace(good.id, {as: ada})).status, 200);
  assert.strictEqual((await replace(bad.id, {as: ada})).status, 403);
  assert.strictEqual((await replace(good.id, {as: bo})).status, 403);
  // Another account with the key can still edit by key, but can't take the wall over.
  await me(bo, {[good.id]: good.key});
  assert.strictEqual((await replace(good.id, {as: bo})).status, 403);
  assert.strictEqual((await replace(good.id, {as: ada})).status, 200);
  assert.strictEqual((await replace(good.id, {key: good.key})).status, 200);
});

test('a wall saved while signed in belongs to that account', async () => {
  const {id} = await create(ada);
  assert.strictEqual((await replace(id, {as: ada})).status, 200);
  assert.strictEqual((await replace(id, {as: bo})).status, 403);
  assert.strictEqual((await replace(id, {})).status, 403);
});

test("the account lists its own walls with their names and sizes, and not other accounts' walls", async () => {
  const {id} = await create(ada);
  const walls = (await me(ada)).walls;
  const listed = walls.find(item => item.id === id);
  assert.strictEqual(listed.name, 'New');
  assert.strictEqual(listed.albums, 1);
  assert.ok(Math.abs(listed.saved - Date.now() / 1000) < 600, 'saved ' + listed.saved);
  assert.ok(!(await me(bo)).walls.some(item => item.id === id));
});

test('only the signed-in owner can delete a wall, and its link then finds nothing', async () => {
  const {id, key} = await create(ada);
  const remove = options => call('/api/walls/' + id, {method: 'DELETE', ...options});
  assert.strictEqual((await remove({as: bo})).status, 403);
  assert.strictEqual((await remove({key})).status, 403);
  assert.strictEqual((await remove({})).status, 403);
  assert.strictEqual((await call('/api/walls/' + id)).status, 200);
  assert.strictEqual((await remove({as: ada})).status, 200);
  assert.strictEqual((await call('/api/walls/' + id)).status, 404);
  assert.ok(!(await me(ada)).walls.some(item => item.id === id));
  assert.strictEqual((await remove({as: ada})).status, 403);
});

test('sign-in sends the visitor to Google with this client and callback', async () => {
  const response = await call('/api/auth/sign-in/social', {method: 'POST', body: JSON.stringify({provider: 'google', callbackURL: '/wall'})});
  assert.strictEqual(response.status, 200);
  const url = new URL((await response.json()).url);
  assert.strictEqual(url.origin, 'https://accounts.google.com');
  assert.strictEqual(url.searchParams.get('client_id'), 'test-client-id');
  assert.strictEqual(url.searchParams.get('redirect_uri'), worker.origin + '/api/auth/callback/google');
});

test('sign out ends the session', async () => {
  const other = cookie('ada-other');
  assert.strictEqual(await name(other), 'Ada');
  assert.strictEqual((await call('/api/auth/sign-out', {method: 'POST', as: other})).status, 200);
  assert.deepStrictEqual(await me(other), {name: null});
  assert.strictEqual(await name(ada), 'Ada');
});
