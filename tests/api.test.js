// The saved-wall API, through real HTTP requests to the Worker under `wrangler dev`.
const {test, before, after} = require('node:test');
const assert = require('node:assert');
const {startWorker} = require('./dev-server.js');

let worker;
before(async () => { worker = await startWorker(); });
after(() => worker?.stop());

const call = (path, {key, ...options} = {}) =>
  fetch(worker.origin + path, {...options, headers: key === undefined ? {} : {authorization: 'Bearer ' + key}});
const wall = name => JSON.stringify({name, theme: 'comic', albums: [{id: 'a1', name: 'Album'}], artists: []});
const create = body => call('/api/walls', {method: 'POST', body});

test('create returns a short id and an edit key, and anyone can read the wall', async () => {
  const response = await create(wall('First'));
  assert.strictEqual(response.status, 201);
  const {id, key} = await response.json();
  assert.match(id, /^[a-z0-9]{8}$/);
  assert.match(key, /^[0-9a-f]{64}$/);
  const read = await call('/api/walls/' + id);
  assert.strictEqual(read.status, 200);
  assert.strictEqual(await read.text(), wall('First'));
});

test('replace needs the right key', async () => {
  const {id, key} = await (await create(wall('Before'))).json();
  const put = (body, key) => call('/api/walls/' + id, {method: 'PUT', body, key});
  assert.strictEqual((await put(wall('Wrong'), 'f'.repeat(64))).status, 403);
  assert.strictEqual((await put(wall('No key'))).status, 403);
  assert.strictEqual(await (await call('/api/walls/' + id)).text(), wall('Before'));
  assert.strictEqual((await put(wall('After'), key)).status, 200);
  assert.strictEqual(await (await call('/api/walls/' + id)).text(), wall('After'));
});

test('a read with a key checks it, for the edit link', async () => {
  const {id, key} = await (await create(wall('Keyed'))).json();
  const right = await call('/api/walls/' + id, {key});
  assert.strictEqual(right.status, 200);
  assert.strictEqual(await right.text(), wall('Keyed'));
  const wrong = await call('/api/walls/' + id, {key: 'f'.repeat(64)});
  assert.strictEqual(wrong.status, 403);
  assert.match((await wrong.json()).error, /edit key/);
});

test('a missing wall is a plain not-found', async () => {
  const response = await call('/api/walls/nosuchid');
  assert.strictEqual(response.status, 404);
  assert.deepStrictEqual(await response.json(), {error: "This wall isn't here."});
});

test('a wall over 2 MB is refused', async () => {
  const response = await create('{"name":"' + 'x'.repeat(2_000_000) + '"}');
  assert.strictEqual(response.status, 413);
  assert.match((await response.json()).error, /too big/);
});

test('the share path serves the wall page with a base for its files', async () => {
  const response = await call('/w/k3x9q2ab');
  assert.strictEqual(response.status, 200);
  const html = await response.text();
  assert.match(html, /<head><base href="\/">/);
  assert.match(html, /data-page="wall"/);
});

test('building a wall is counted without using up the saves', async () => {
  for (let i = 0; i < 6; i++) assert.strictEqual((await call('/api/made', {method: 'POST'})).status, 204);
  assert.strictEqual((await call('/api/made')).status, 404);
  const [{results: [row]}] = worker.sql("SELECT walls FROM made WHERE day = date('now')");
  assert.ok(row.walls >= 1 && row.walls <= 6, 'counted ' + row.walls);
});

test('each step of making a wall is counted, and only known steps', async () => {
  for (const step of ['opened', 'opened', 'exportify']) assert.strictEqual((await call('/api/step/' + step, {method: 'POST'})).status, 204);
  assert.strictEqual((await call('/api/step/other', {method: 'POST'})).status, 404);
  const [{results}] = worker.sql('SELECT step, times FROM steps ORDER BY step');
  assert.deepStrictEqual(results, [{step: 'exportify', times: 1}, {step: 'opened', times: 2}]);
});

// Runs last: it uses up this visitor's new walls for the minute.
test('creating walls is rate limited per visitor', async () => {
  // 11 creates hold at least 6 in one minute window, even if a new window starts midway.
  const responses = [];
  for (let i = 0; i < 11; i++) responses.push(await create(wall('Many ' + i)));
  const refused = responses.find(response => response.status === 429);
  assert.ok(refused, 'no 429 in ' + responses.map(response => response.status));
  assert.match((await refused.json()).error, /Too many new walls/);
});
