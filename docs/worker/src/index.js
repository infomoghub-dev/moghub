// MogHub API: a Cloudflare Worker with a D1 database.

const HOUR = 36e5;
const DAY = 24 * HOUR;
const COOLDOWN = 12 * HOUR;          // one vote every 12 hours
const SESSION = 30 * DAY;            // stay logged in for 30 days
const MAX_PHOTO = 200 * 1024;        // bytes; the site shrinks photos before sending
const RESERVED = ['admin', 'moghub', 'moderator', 'support'];
const REASONS = ['fake', 'underage', 'offensive', 'other'];
const POLL = 'next-update-1';
const POLL_CHOICES = ['cosmetics', 'boosts'];
const ANSWERS_PER_NETWORK = 10;      // answers without an account from one network
const COMING_PER_NETWORK = 10;       // "I'll be there" clicks from one network

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const cors = allowed.includes(origin) ? {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin'
    } : {};
    if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: cors});

    let response;
    try {
      if (!env.PEPPER) throw new Error('The PEPPER secret is not set');
      if (request.method !== 'GET' && !allowed.includes(origin)) fail(403, 'This website is not allowed to use the server.');
      response = await route(request, env, new URL(request.url));
    } catch (error) {
      if (!error.status) console.error(error);
      response = json({error: error.status ? error.message : 'Server error', ...error.extra}, error.status || 500);
    }
    for (const [key, value] of Object.entries(cors)) response.headers.set(key, value);
    return response;
  },

  // Daily clean-up (see the cron line in wrangler.toml)
  async scheduled(_event, env) {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE expires < ?').bind(now),
      env.DB.prepare('DELETE FROM hits WHERE at < ?').bind(now - DAY),
      env.DB.prepare('UPDATE votes SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND at < ?').bind(now - COOLDOWN),
      env.DB.prepare('UPDATE rsvps SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND at < ?').bind(now - DAY),
      env.DB.prepare('UPDATE poll_votes SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND at < ?').bind(now - DAY)
    ]);
  }
};

async function route(request, env, url) {
  const path = url.pathname;
  const is = (method, name) => request.method === method && path === name;

  if (is('GET', '/api/launch')) return launch(env);
  if (is('POST', '/api/coming')) return coming(request, env);

  // Before the launch nothing else works, whatever the browser does
  if (launchTime(env) > Date.now()) fail(423, 'MogHub is not open yet.');

  if (is('GET', '/api/leaderboard')) return leaderboard(env);
  if (request.method === 'GET' && path.startsWith('/api/photo/')) return servePhoto(env, path.slice('/api/photo/'.length));
  if (is('POST', '/api/register')) return register(request, env);
  if (is('POST', '/api/login')) return login(request, env);
  if (is('POST', '/api/vote')) return vote(request, env);
  if (is('POST', '/api/report')) return report(request, env);
  if (is('POST', '/api/poll')) return poll(request, env);

  // Everything below needs a logged-in user
  const user = await currentUser(request, env);
  if (!user) fail(401, 'Please log in.');

  if (is('GET', '/api/me')) return json(await profile(env, user.id));
  if (is('POST', '/api/logout')) return logout(request, env);
  if (is('PUT', '/api/photo')) return savePhoto(request, env, user);
  if (is('DELETE', '/api/photo')) return removePhoto(env, user);
  if (is('POST', '/api/listing')) return setListing(request, env, user);
  if (is('DELETE', '/api/account')) return deleteAccount(request, env, user);

  fail(404, 'Not found');
}

/* ---------- Launch ---------- */

const launchTime = env => Date.parse(env.LAUNCH_AT || '') || 0;
const comingCount = async env => (await env.DB.prepare('SELECT COUNT(*) AS n FROM rsvps').first()).n;

async function launch(env) {
  return json({launchAt: launchTime(env), now: Date.now(), coming: await comingCount(env)});
}

// A headcount only: one per browser, nothing to sign up for
async function coming(request, env) {
  const {device} = await readJson(request);
  if (!/^[0-9a-f]{32}$/.test(device || '')) fail(400, 'Try that again.');
  const ip = await ipHash(request, env);
  await env.DB.prepare(`INSERT OR IGNORE INTO rsvps (device, ip_hash, at)
    SELECT ?1, ?2, ?3 WHERE (SELECT COUNT(*) FROM rsvps WHERE ip_hash = ?2) < ?4`)
    .bind(device, ip, Date.now(), COMING_PER_NETWORK).run();
  if (!await env.DB.prepare('SELECT 1 FROM rsvps WHERE device = ?').bind(device).first())
    fail(429, 'Too many from this network already.');
  return json({coming: await comingCount(env)});
}

/* ---------- Public ---------- */

async function leaderboard(env) {
  const {results} = await env.DB.prepare(`
    SELECT name, votes, photo_key AS photo,
           (SELECT COUNT(*) FROM votes v WHERE v.target_id = u.id AND v.at > ?) AS week
    FROM users u WHERE listed = 1 AND banned = 0
    ORDER BY votes DESC, name LIMIT 500`).bind(Date.now() - 7 * DAY).all();
  return json({people: results});
}

async function servePhoto(env, key) {
  const row = await env.DB.prepare('SELECT photo FROM users WHERE photo_key = ? AND banned = 0').bind(key).first();
  if (!row?.photo) fail(404, 'Not found');
  return new Response(new Uint8Array(row.photo), {headers: {
    'Content-Type': 'image/jpeg',
    'Cache-Control': 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff'
  }});
}

/* ---------- Accounts ----------
   The browser never sends the real password. It sends a slow PBKDF2 "key" made
   from it, and we store an HMAC of that key with a random salt and a secret.   */

async function register(request, env) {
  const {name, key} = await readJson(request);
  if (!/^[A-Za-z0-9_]{3,18}$/.test(name || '')) fail(400, 'Usernames are 3-18 letters, numbers or _.');
  if (RESERVED.includes(name.toLowerCase())) fail(409, 'That username is taken.');
  checkKey(key);
  await limit(env, `signup:${await ipHash(request, env)}`, 5, DAY, 'Too many new accounts from your network today.');

  const salt = randomHex(16);
  let result;
  try {
    result = await env.DB.prepare('INSERT INTO users (name, salt, pass_hash, created) VALUES (?, ?, ?, ?)')
      .bind(name, salt, await hmac(env, salt + key), Date.now()).run();
  } catch (error) {
    if (String(error).includes('UNIQUE')) fail(409, 'That username is taken.');
    throw error;
  }
  return startSession(env, result.meta.last_row_id);
}

async function login(request, env) {
  const {name, key} = await readJson(request);
  checkKey(key);
  const ip = await ipHash(request, env);
  const wait = 'Too many tries. Wait 15 minutes and try again.';
  await limit(env, `login:${ip}`, 30, HOUR / 4, wait);
  await limit(env, `login:${ip}:${String(name).toLowerCase()}`, 8, HOUR / 4, wait);

  const user = await env.DB.prepare('SELECT id, salt, pass_hash FROM users WHERE name = ?').bind(String(name)).first();
  if (!user || !same(user.pass_hash, await hmac(env, user.salt + key))) fail(401, 'Wrong username or password.');
  return startSession(env, user.id);
}

async function startSession(env, userId) {
  const token = randomHex(32);
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires) VALUES (?, ?, ?)')
    .bind(await sha256(token), userId, Date.now() + SESSION).run();
  return json({token, me: await profile(env, userId)});
}

async function currentUser(request, env) {
  const token = request.headers.get('Authorization')?.replace(/^Bearer /, '');
  if (!token) return null;
  return env.DB.prepare(`SELECT u.id, u.salt, u.pass_hash, u.banned, u.listed FROM sessions s
    JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ?`)
    .bind(await sha256(token), Date.now()).first();
}

async function profile(env, id) {
  const u = await env.DB.prepare('SELECT name, listed, banned, votes, photo_key, last_vote FROM users WHERE id = ?').bind(id).first();
  return {name: u.name, listed: !!u.listed, banned: !!u.banned, votes: u.votes, photo: u.photo_key, nextVoteAt: u.last_vote + COOLDOWN};
}

async function logout(request, env) {
  const token = request.headers.get('Authorization').replace(/^Bearer /, '');
  await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return json({ok: true});
}

async function savePhoto(request, env, user) {
  if (user.banned) fail(403, 'This account has been blocked.');
  if (Number(request.headers.get('Content-Length')) > MAX_PHOTO) fail(413, 'That photo is too large.');
  await limit(env, `photo:${user.id}`, 10, DAY, 'You changed your photo too often today.');
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_PHOTO) fail(413, 'That photo is too large.');
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) fail(400, 'That is not a JPEG photo.');
  await env.DB.prepare('UPDATE users SET photo = ?, photo_key = ? WHERE id = ?').bind(bytes.buffer, randomHex(16), user.id).run();
  return json(await profile(env, user.id));
}

async function removePhoto(env, user) {
  await env.DB.prepare('UPDATE users SET photo = NULL, photo_key = NULL WHERE id = ?').bind(user.id).run();
  return json(await profile(env, user.id));
}

async function setListing(request, env, user) {
  const {listed, adult} = await readJson(request);
  if (listed) {
    if (user.banned) fail(403, 'This account has been blocked.');
    if (adult !== true) fail(400, 'You must confirm that you are 18 or older.');
  }
  await env.DB.prepare('UPDATE users SET listed = ? WHERE id = ?').bind(listed ? 1 : 0, user.id).run();
  return json(await profile(env, user.id));
}

async function deleteAccount(request, env, user) {
  const {key} = await readJson(request);
  checkKey(key);
  await limit(env, `delete:${user.id}`, 5, HOUR, 'Too many tries. Wait an hour.');
  if (!same(user.pass_hash, await hmac(env, user.salt + key))) fail(403, 'Wrong password.');
  await env.DB.batch(['DELETE FROM sessions WHERE user_id = ?', 'DELETE FROM votes WHERE target_id = ?',
    'DELETE FROM reports WHERE target_id = ?', 'UPDATE poll_votes SET user_id = NULL WHERE user_id = ?',
    'DELETE FROM users WHERE id = ?']
    .map(sql => env.DB.prepare(sql).bind(user.id)));
  return json({ok: true});
}

/* ---------- Voting ---------- */

async function vote(request, env) {
  const {name} = await readJson(request);
  const user = await currentUser(request, env);
  if (request.headers.get('Authorization') && !user) fail(401, 'Please log in again.');

  const target = await env.DB.prepare('SELECT id FROM users WHERE name = ? AND listed = 1 AND banned = 0').bind(String(name)).first();
  if (!target) fail(404, 'That person is no longer on the leaderboard.');

  const now = Date.now();
  if (user) {
    if (user.id === target.id) fail(400, "You can't vote for yourself.");
    // The check and the update are one statement, so double clicks can't vote twice
    const claim = await env.DB.prepare('UPDATE users SET last_vote = ? WHERE id = ? AND last_vote <= ?')
      .bind(now, user.id, now - COOLDOWN).run();
    if (!claim.meta.changes) {
      const row = await env.DB.prepare('SELECT last_vote FROM users WHERE id = ?').bind(user.id).first();
      fail(429, 'You already voted. Come back later.', {nextVoteAt: row.last_vote + COOLDOWN});
    }
    await env.DB.prepare('INSERT INTO votes (target_id, at) VALUES (?, ?)').bind(target.id, now).run();
  } else {
    // The visitor's own timer lives in their browser. This cap stops one network from flooding votes.
    const ip = await ipHash(request, env);
    const max = Number(env.ANON_VOTES_PER_NETWORK || 5);
    const added = await env.DB.prepare(`INSERT INTO votes (target_id, ip_hash, at) SELECT ?, ?, ?
      WHERE (SELECT COUNT(*) FROM votes WHERE ip_hash = ? AND at > ?) < ?`)
      .bind(target.id, ip, now, ip, now - COOLDOWN, max).run();
    if (!added.meta.changes) fail(429, 'Too many votes from your network. Try again later, or log in.');
  }
  await env.DB.prepare('UPDATE users SET votes = votes + 1 WHERE id = ?').bind(target.id).run();
  return json({ok: true, nextVoteAt: now + COOLDOWN});
}

async function report(request, env) {
  const {name, reason} = await readJson(request);
  if (!REASONS.includes(reason)) fail(400, 'Pick a reason.');
  await limit(env, `report:${await ipHash(request, env)}`, 10, DAY, 'You have sent a lot of reports today.');
  const target = await env.DB.prepare('SELECT id FROM users WHERE name = ?').bind(String(name)).first();
  if (target) await env.DB.prepare('INSERT INTO reports (target_id, reason, at) VALUES (?, ?, ?)').bind(target.id, reason, Date.now()).run();
  return json({ok: true});
}

// One answer per account and per browser. Only you can see the results, in the database.
async function poll(request, env) {
  const {choice, device} = await readJson(request);
  if (!POLL_CHOICES.includes(choice) || !/^[0-9a-f]{32}$/.test(device || '')) fail(400, 'Pick an answer.');
  const user = await currentUser(request, env);
  const ip = await ipHash(request, env);
  const added = await env.DB.prepare(`INSERT INTO poll_votes (poll, user_id, device, ip_hash, choice, at)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6
    WHERE NOT EXISTS (SELECT 1 FROM poll_votes WHERE poll = ?1 AND (device = ?3 OR user_id = ?2))
      AND (?2 IS NOT NULL OR (SELECT COUNT(*) FROM poll_votes WHERE poll = ?1 AND ip_hash = ?4 AND user_id IS NULL) < ?7)`)
    .bind(POLL, user?.id ?? null, device, ip, choice, Date.now(), ANSWERS_PER_NETWORK).run();
  if (!added.meta.changes) fail(409, 'You already answered.', {answered: true});
  return json({ok: true});
}

/* ---------- Helpers ---------- */

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}
});

function fail(status, message, extra) {
  throw Object.assign(new Error(message), {status, extra});
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > 2000) fail(413, 'Request too large.');
  try { return JSON.parse(text) || {}; } catch { fail(400, 'Bad request.'); }
}

function checkKey(key) {
  if (!/^[0-9a-f]{64}$/.test(key || '')) fail(400, 'Bad request.');
}

async function limit(env, bucket, max, windowMs, message) {
  const now = Date.now();
  const added = await env.DB.prepare(`INSERT INTO hits (bucket, at) SELECT ?, ?
    WHERE (SELECT COUNT(*) FROM hits WHERE bucket = ? AND at > ?) < ?`)
    .bind(bucket, now, bucket, now - windowMs, max).run();
  if (!added.meta.changes) fail(429, message);
}

const toHex = buffer => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');
const randomHex = bytes => toHex(crypto.getRandomValues(new Uint8Array(bytes)));
const encode = text => new TextEncoder().encode(text);
const sha256 = async text => toHex(await crypto.subtle.digest('SHA-256', encode(text)));

async function hmac(env, text) {
  const key = await crypto.subtle.importKey('raw', encode(env.PEPPER), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, encode(text)));
}

// IP addresses are never stored as-is
const ipHash = (request, env) => hmac(env, 'ip:' + (request.headers.get('CF-Connecting-IP') || 'local'));

function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
