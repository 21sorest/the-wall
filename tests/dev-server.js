// Starts the Worker with `wrangler dev` on a free port, with a fresh local D1 that has
// every migration applied. Used by the API tests and the browser smoke test.
// seed is SQL run on that D1 before the Worker starts, such as users and sessions for sign-in tests.
const {spawn, spawnSync} = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const freePort = () => new Promise(resolve => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const {port} = server.address(); server.close(() => resolve(port)); });
});

// A Better Auth user with one session per token, as seed SQL, and the cookie for a token. Nothing calls
// Google: the cookie is signed with the dummy secret in .dev.vars, the way Better Auth signs it.
exports.fakeUser = (id, name, ...tokens) => {
  const now = new Date().toISOString(), later = new Date(Date.now() + 864e5).toISOString();
  return [`INSERT INTO "user" VALUES ('${id}', '${name}', '${id}@example.com', 1, NULL, '${now}', '${now}');`,
    ...tokens.map(token => `INSERT INTO "session" VALUES ('s-${token}', '${later}', '${token}', '${now}', '${now}', NULL, NULL, '${id}');`)].join('\n');
};
exports.sessionCookie = token => {
  const secret = /^BETTER_AUTH_SECRET=(.+)$/m.exec(fs.readFileSync(path.join(root, '.dev.vars'), 'utf8'))[1].trim();
  return 'better-auth.session_token=' + encodeURIComponent(token + '.' + require('node:crypto').createHmac('sha256', secret).update(token).digest('base64'));
};

exports.startWorker = async function startWorker({seed} = {}) {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'wall-d1-'));
  const env = {...process.env, WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false'};
  const wrangler = args => ['npx --yes wrangler@4', ...args, '--persist-to', state].join(' ');   // one string, since Windows needs a shell for npx
  const migrate = spawnSync(wrangler(['d1', 'migrations', 'apply', 'wall', '--local']), {cwd: root, env, shell: true, encoding: 'utf8'});
  if (migrate.status) throw new Error('migrations failed: ' + migrate.stdout + migrate.stderr);
  if (seed) {
    fs.writeFileSync(path.join(state, 'seed.sql'), seed);
    const run = spawnSync(wrangler(['d1', 'execute', 'wall', '--local', '--file', path.join(state, 'seed.sql')]), {cwd: root, env, shell: true, encoding: 'utf8'});
    if (run.status) throw new Error('seed failed: ' + run.stdout + run.stderr);
  }
  const [port, inspector] = [await freePort(), await freePort()];
  const dev = spawn(wrangler(['dev', '--ip', '127.0.0.1', '--port', port, '--inspector-port', inspector]),
    {cwd: root, env, shell: true, stdio: 'ignore', detached: process.platform !== 'win32'});
  const stop = () => {
    // npx starts wrangler, which starts workerd, so stop the whole tree.
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(dev.pid), '/T', '/F']);
    else try { process.kill(-dev.pid); } catch {}
    try { fs.rmSync(state, {recursive: true, force: true}); } catch {}
  };
  const origin = 'http://127.0.0.1:' + port;
  const sql = query => JSON.parse(spawnSync(wrangler(['d1', 'execute', 'wall', '--local', '--json', '--command', `"${query}"`]), {cwd: root, env, shell: true, encoding: 'utf8'}).stdout);
  for (let i = 0; i < 300; i++) {
    try { if ((await fetch(origin + '/api/walls/none')).status === 404) return {origin, stop, sql}; } catch {}
    if (dev.exitCode !== null) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  stop();
  throw new Error('wrangler dev did not start');
};
