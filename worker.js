// The wall Worker. Cloudflare serves the files in site/ before this runs, so it only
// sees the saved-wall API and the share page:
//   POST /api/walls        save a new wall, returns {id, key}
//   GET  /api/walls/<id>   read a wall, open to anyone; with a key, 403 unless it is the wall's (the edit link)
//   PUT  /api/walls/<id>   replace a wall, with "Authorization: Bearer <key>" or as its signed-in owner
//   POST /api/me           {id: key, ...} -> {name}: who is signed in; they become the owner of each unowned wall whose key fits
//   /api/auth/*            Better Auth: Google sign-in, the session cookie, sign out
//   GET  /w/<id>           the wall page; app.js loads the wall through the API
// A wall is stored and served as text, never parsed here, to stay inside the free plan's CPU time.
import {betterAuth} from 'better-auth';

const MAX_BYTES = 1_990_000;   // D1 holds a row up to 2,000,000 bytes

// Built once per isolate, on the first request that needs it. Its tables are in migrations/0002_auth.sql.
let auth;
const getAuth = env => auth ??= betterAuth({
  database: env.DB,
  secret: env.BETTER_AUTH_SECRET,
  baseURL: {allowedHosts: ['wall.your-wall.workers.dev', '127.0.0.1:*', 'localhost:*']},
  socialProviders: {google: {clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET}},
  telemetry: {enabled: false},
});
// The signed-in user, or null. Visitors without a session cookie never start Better Auth.
const signedIn = async (request, env) => /session_token=/.test(request.headers.get('cookie')) &&
  (await getAuth(env).api.getSession({headers: request.headers}))?.user || null;
const userId = async (request, env) => (await signedIn(request, env))?.id ?? null;

const json = (body, status = 200) => Response.json(body, {status});
const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha256 = async text => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const bearer = request => (request.headers.get('authorization') || '').replace(/^Bearer /, '');
const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => '0123456789abcdefghijklmnopqrstuvwxyz'[b % 36]).join('');

// The wall in the request body, or the Response that refuses it.
async function readWall(request) {
  const tooBig = json({error: 'This wall is too big to save. The limit is 2 MB.'}, 413);
  if (+request.headers.get('content-length') > MAX_BYTES) return tooBig;
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_BYTES) return tooBig;
  const data = new TextDecoder().decode(body);
  return data.startsWith('{') ? data : json({error: "That isn't a wall."}, 400);
}

export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url);
    // The share page is wall.html. Its links are relative to the site root, so it gets a <base>.
    if (/^\/w\/[^/]+$/.test(pathname) && request.method === 'GET') {
      const page = await env.ASSETS.fetch(new URL('/wall', request.url));
      return new HTMLRewriter().on('head', {element: head => { head.prepend('<base href="/">', {html: true}); }}).transform(page);
    }
    if (pathname.startsWith('/api/auth/')) return getAuth(env).handler(request);
    if (pathname === '/api/me' && request.method === 'POST') {
      const user = await signedIn(request, env);
      if (!user) return json({name: null});
      const keys = Object.entries(await request.json().catch(() => ({})) || {}).slice(0, 100);   // shortcut: claims the first 100 walls a browser holds, raise it if anyone saves more
      if (keys.length) await env.DB.batch(await Promise.all(keys.map(async ([wall, key]) =>
        env.DB.prepare('UPDATE walls SET owner_id = ? WHERE id = ? AND key_hash = ? AND owner_id IS NULL').bind(user.id, wall, await sha256(String(key))))));
      return json({name: user.name});
    }
    const api = /^\/api\/walls(?:\/([^/]+))?$/.exec(pathname);
    if (!api) return pathname.startsWith('/api/') ? json({error: 'Not found.'}, 404) : env.ASSETS.fetch(request);
    const id = api[1];

    if (!id && request.method === 'POST') {
      const {success} = await env.CREATE_LIMIT.limit({key: request.headers.get('cf-connecting-ip') || 'local'});
      if (!success) return json({error: 'Too many new walls from here. Wait a minute, then save again.'}, 429);
      const data = await readWall(request);
      if (data instanceof Response) return data;
      const wall = newId(), key = hex(crypto.getRandomValues(new Uint8Array(32)));
      await env.DB.prepare('INSERT INTO walls (id, data, key_hash, owner_id) VALUES (?, ?, ?, ?)').bind(wall, data, await sha256(key), await userId(request, env)).run();
      return json({id: wall, key}, 201);
    }
    if (id && request.method === 'GET') {
      const row = await env.DB.prepare('SELECT data, key_hash FROM walls WHERE id = ?').bind(id).first();
      if (!row) return json({error: "This wall isn't here."}, 404);
      const key = bearer(request);
      if (key && await sha256(key) !== row.key_hash) return json({error: "That edit key isn't this wall's."}, 403);
      return new Response(row.data, {headers: {'content-type': 'application/json', 'x-content-type-options': 'nosniff'}});
    }
    if (id && request.method === 'PUT') {
      const data = await readWall(request);
      if (data instanceof Response) return data;
      const {meta} = await env.DB.prepare('UPDATE walls SET data = ?, updated_at = unixepoch() WHERE id = ? AND (key_hash = ? OR owner_id = ?)')
        .bind(data, id, await sha256(bearer(request)), await userId(request, env)).run();
      return meta.changes ? json({id}) : json({error: "This browser can't change that wall."}, 403);
    }
    return json({error: 'Not found.'}, 404);
  },
};
