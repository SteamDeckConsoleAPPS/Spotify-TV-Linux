'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { Catalog, REDIRECT_URI, SCOPES } = require('../src/main/catalog.cjs');

const CLIENT = 'a'.repeat(32), ID = 'b'.repeat(22), SECRET_ACCESS = 'PRIVATE_ACCESS_DO_NOT_EXPOSE', SECRET_REFRESH = 'PRIVATE_REFRESH_DO_NOT_EXPOSE';
function tokenRecord(overrides = {}) {
  return { clientId: CLIENT, accessToken: SECRET_ACCESS, refreshToken: SECRET_REFRESH, expiresAt: Date.now() + 3600000, scope: SCOPES.join(' '), ...overrides };
}
function response(status, data = {}, headers = {}) {
  return { status, headers: { get: key => headers[key.toLowerCase()] ?? null }, text: async () => JSON.stringify(data) };
}
function fixture(t, options = {}) {
  const saved = [], opened = [], requests = []; let callback, serverCloses = 0;
  const store = options.store || { load: async () => options.record ?? null, save: async record => { saved.push(structuredClone(record)); } };
  const catalog = new Catalog({ clientId: options.clientId ?? CLIENT, store,
    fetch: async (url, init) => { requests.push({ url, init }); return options.fetch ? options.fetch(url, init) : response(200, { access_token: SECRET_ACCESS, refresh_token: SECRET_REFRESH, token_type: 'Bearer', expires_in: 3600, scope: SCOPES.join(' ') }); },
    openExternal: options.openExternal || (async url => { opened.push(new URL(url)); }),
    listen: options.listen || (async (handler, settings) => {
      assert.deepEqual(settings, { host: '127.0.0.1', port: 43829 }); callback = handler;
      return { close() { serverCloses++; } };
    })
  });
  t.after(() => catalog.close());
  async function redirect(query, override = {}) {
    const request = { method: 'GET', url: '/callback?' + new URLSearchParams(query), headers: { host: '127.0.0.1:43829' }, ...override };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Callback response did not complete')), 2000);
      const result = { status: 0, headers: {}, body: '' };
      callback(request, { writableEnded: false, destroyed: false, writeHead(status, headers) { result.status = status; result.headers = headers; },
        end(body) { this.writableEnded = true; result.body = body; clearTimeout(timer); resolve(result); } });
    });
  }
  return { catalog, opened, requests, saved, redirect, closes: () => serverCloses };
}

test('missing configuration produces setup status without login, requests or private token fields', async t => {
  const f = fixture(t, { clientId: 'invalid' });
  assert.equal((await f.catalog.beginLogin()).status, 'needs-setup');
  await assert.rejects(f.catalog.search('music'), { code: 'NEEDS_SETUP' });
  assert.equal(f.requests.length, 0); assert.equal(f.opened.length, 0);
  assert.deepEqual(Object.keys(f.catalog.status()).sort(), ['capabilities', 'code', 'redirectUri', 'status']);
});

test('PKCE uses a single loopback sign-in and stores tokens only after a matching one-time callback', async t => {
  const f = fixture(t);
  assert.equal((await f.catalog.beginLogin()).status, 'authorizing');
  await f.catalog.beginLogin(); assert.equal(f.opened.length, 1);
  const url = f.opened[0], state = url.searchParams.get('state');
  assert.equal(url.origin, 'https://accounts.spotify.com'); assert.equal(url.pathname, '/authorize');
  assert.equal(url.searchParams.get('redirect_uri'), REDIRECT_URI);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256'); assert.match(state, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(url.searchParams.get('scope').split(' '), SCOPES);
  const wrong = await f.redirect({ state: 'x'.repeat(43), code: 'PRIVATE_AUTH_CODE' });
  assert.equal(wrong.status, 400); assert.equal(f.requests.length, 0); assert.equal(f.catalog.status().status, 'authorizing');
  const okay = await f.redirect({ state, code: 'PRIVATE_AUTH_CODE' });
  assert.equal(okay.status, 200); assert.equal(okay.headers['Cache-Control'], 'no-store');
  const request = f.requests[0], parameters = new URLSearchParams(request.init.body);
  assert.equal(request.url, 'https://accounts.spotify.com/api/token');
  assert.equal(request.init.redirect, 'error'); assert.equal(parameters.get('grant_type'), 'authorization_code');
  assert.equal(parameters.get('client_secret'), null); assert.equal(parameters.get('redirect_uri'), REDIRECT_URI);
  assert.equal(crypto.createHash('sha256').update(parameters.get('code_verifier')).digest('base64url'), url.searchParams.get('code_challenge'));
  assert.equal(f.saved[0].accessToken, SECRET_ACCESS); assert.equal(f.catalog.status().status, 'ready');
  assert.ok(!JSON.stringify(f.catalog.status()).includes('PRIVATE')); assert.ok(!okay.body.includes('PRIVATE'));
  assert.equal(f.closes(), 1);
  assert.equal((await f.redirect({ state, code: 'replay' })).status, 409); assert.equal(f.requests.length, 1);
});

test('Unicode state, wrong hosts, duplicate state and unexpected routes never exchange a code', async t => {
  const f = fixture(t); await f.catalog.beginLogin(); const state = f.opened[0].searchParams.get('state');
  assert.equal((await f.redirect({ state: 'é'.repeat(43), code: 'private' })).status, 400);
  assert.equal((await f.redirect({ state, code: 'private' }, { headers: { host: 'evil.invalid:43829' } })).status, 404);
  assert.equal((await f.redirect({ state, code: 'private' }, { method: 'POST' })).status, 404);
  assert.equal((await f.redirect({}, { url: '/callback?state=' + state + '&state=' + state + '&code=private' })).status, 400);
  assert.equal((await f.redirect({}, { url: 'https://evil.invalid/callback?state=' + state + '&code=private' })).status, 404);
  assert.equal(f.requests.length, 0);
});

test('cancelled sign-in never reflects service error descriptions or keeps a listener open', async t => {
  const f = fixture(t); await f.catalog.beginLogin();
  const result = await f.redirect({ state: f.opened[0].searchParams.get('state'), error: 'access_denied', error_description: SECRET_ACCESS });
  assert.equal(result.status, 400); assert.ok(!result.body.includes(SECRET_ACCESS));
  assert.equal(f.catalog.status().code, 'AUTH_CANCELLED'); assert.equal(f.saved.length, 0); assert.equal(f.closes(), 1);
});

test('a malformed token response cannot authenticate and raw responses stay private', async t => {
  const f = fixture(t, { fetch: async () => response(200, { token_type: 'Bearer', expires_in: 3600, private: SECRET_ACCESS }) });
  await f.catalog.beginLogin();
  const result = await f.redirect({ state: f.opened[0].searchParams.get('state'), code: 'private' });
  assert.equal(result.status, 400); assert.equal(f.catalog.status().code, 'AUTH_FAILED');
  assert.equal(f.saved.length, 0); assert.ok(!JSON.stringify(result).includes(SECRET_ACCESS));
});

test('search returns bounded real summaries with constrained images and constructed Spotify URIs', async t => {
  const values = Array.from({ length: 10 }, (_, n) => ({ id: ID, type: 'track', name: 'Song\u0000 ' + n,
    uri: 'javascript:private', artists: [{ name: 'Artist' }], album: { images: [{ url: 'https://i.scdn.co/image/cover' }] }, private: SECRET_ACCESS }));
  const f = fixture(t, { record: tokenRecord(), fetch: async (url, init) => {
    assert.equal(init.headers.Authorization, 'Bearer ' + SECRET_ACCESS);
    const parsed = new URL(url); assert.equal(parsed.pathname, '/v1/search'); assert.equal(parsed.searchParams.get('limit'), '5');
    assert.equal(parsed.searchParams.get('q'), 'music & sound');
    return response(200, { tracks: { items: values }, albums: { items: [{ id: ID, type: 'album', name: 'Album', images: [{ url: 'file:///private' }] }] },
      playlists: { items: [{ id: '../private', type: 'playlist', name: 'invalid' }] }, artists: { items: [{ id: ID, type: 'artist', name: 'Artist' }] } });
  } });
  const result = await f.catalog.search(' music & sound ');
  assert.equal(result.tracks.length, 5); assert.equal(result.tracks[0].name, 'Song 0'); assert.equal(result.tracks[0].uri, 'spotify:track:' + ID);
  assert.equal(result.tracks[0].image, 'https://i.scdn.co/image/cover'); assert.equal(result.albums[0].image, '');
  assert.equal(result.playlists.length, 0); assert.equal(result.artists.length, 1);
  assert.ok(!JSON.stringify(result).includes('PRIVATE')); assert.ok(!JSON.stringify(result).includes('javascript:'));
});

test('playlists use the current-user endpoint and scope without adding catalog assumptions', async t => {
  const f = fixture(t, { record: tokenRecord(), fetch: async url => {
    assert.equal(url, 'https://api.spotify.com/v1/me/playlists?limit=20');
    return response(200, { items: [null, { type: 'playlist', id: ID, name: 'Playlist', images: [] }] });
  } });
  assert.equal((await f.catalog.playlists())[0].uri, 'spotify:playlist:' + ID);
});

test('malformed numeric identifiers are excluded and catalog not-found errors do not claim a missing player', async t => {
  const f = fixture(t, { record: tokenRecord(), fetch: async () => response(200, { items: [
    { type: 'playlist', id: 1234567890123456789012, name: 'Invalid ID' }, { type: 'playlist', id: ID, name: 'Valid ID' }
  ] }) });
  assert.deepEqual((await f.catalog.playlists()).map(value => value.id), [ID]);
  const unavailable = fixture(t, { record: tokenRecord(), fetch: async () => response(404, { error: SECRET_ACCESS }) });
  await assert.rejects(unavailable.catalog.search('music'), { code: 'API_UNAVAILABLE' });
  await assert.rejects(unavailable.catalog.play('spotify:track:' + ID), { code: 'DEVICE_UNAVAILABLE' });
});

test('parallel expired-token requests share a refresh and retain an unrotated refresh token', async t => {
  let tokenCalls = 0;
  const f = fixture(t, { record: tokenRecord({ expiresAt: Date.now() - 1000 }), fetch: async (url, init) => {
    if (url.endsWith('/api/token')) {
      tokenCalls++; const p = new URLSearchParams(init.body);
      assert.equal(p.get('grant_type'), 'refresh_token'); assert.equal(p.get('refresh_token'), SECRET_REFRESH);
      return response(200, { access_token: 'NEW_PRIVATE_ACCESS', token_type: 'Bearer', expires_in: 3600 });
    }
    assert.equal(init.headers.Authorization, 'Bearer NEW_PRIVATE_ACCESS'); return response(200, { items: [] });
  } });
  await Promise.all([f.catalog.search('music'), f.catalog.playlists()]);
  assert.equal(tokenCalls, 1); assert.equal(f.saved[0].refreshToken, SECRET_REFRESH);
  assert.equal(f.catalog.status().status, 'ready'); assert.ok(!JSON.stringify(f.catalog.status()).includes('PRIVATE'));
});

test('one API 401 refreshes and retries; a second 401 signs out without a retry loop', async t => {
  let apiCalls = 0, tokenCalls = 0;
  const f = fixture(t, { record: tokenRecord(), fetch: async url => {
    if (url.endsWith('/api/token')) { tokenCalls++; return response(200, { access_token: 'ROTATED_PRIVATE', token_type: 'Bearer', expires_in: 3600 }); }
    apiCalls++; return response(401, { message: SECRET_ACCESS });
  } });
  await assert.rejects(f.catalog.search('music'), { code: 'AUTH_REQUIRED' });
  assert.equal(apiCalls, 2); assert.equal(tokenCalls, 1); assert.equal(f.catalog.status().status, 'signed-out');
  assert.equal(f.saved.at(-1), null);
});

test('invalid refresh credentials are discarded rather than repeatedly retried', async t => {
  const f = fixture(t, { record: tokenRecord({ expiresAt: 0 }), fetch: async () => response(400, { error_description: SECRET_REFRESH }) });
  await assert.rejects(f.catalog.search('music'), { code: 'AUTH_REQUIRED' });
  await assert.rejects(f.catalog.search('music'), { code: 'AUTH_REQUIRED' });
  assert.equal(f.requests.length, 1); assert.equal(f.saved.at(-1), null);
});

test('API access and rate-limit errors never expose response bodies', async t => {
  for (const [status, code] of [[403, 'ACCESS_DENIED'], [429, 'RATE_LIMITED'], [500, 'API_UNAVAILABLE']]) {
    const f = fixture(t, { record: tokenRecord(), fetch: async () => response(status, { error: SECRET_ACCESS }, { 'retry-after': '99999' }) });
    await assert.rejects(f.catalog.search('music'), error => {
      assert.equal(error.code, code); assert.ok(!error.message.includes('PRIVATE'));
      if (status === 429) assert.equal(error.retryAfterMs, 60000);
      return true;
    });
  }
});

test('play sends only valid track/context bodies to the selected device', async t => {
  const f = fixture(t, { record: tokenRecord(), fetch: async (url, init) => {
    assert.equal(init.method, 'PUT'); assert.equal(new URL(url).pathname, '/v1/me/player/play'); return response(204);
  } });
  await f.catalog.play('spotify:track:' + ID, 'device-1');
  assert.deepEqual(JSON.parse(f.requests[0].init.body), { uris: ['spotify:track:' + ID] });
  assert.equal(new URL(f.requests[0].url).searchParams.get('device_id'), 'device-1');
  await f.catalog.play('spotify:playlist:' + ID);
  assert.deepEqual(JSON.parse(f.requests[1].init.body), { context_uri: 'spotify:playlist:' + ID });
  await assert.rejects(f.catalog.play('https://evil.invalid'), { code: 'INVALID_URI' });
  await assert.rejects(f.catalog.play('spotify:track:' + ID, '../device'), { code: 'INVALID_DEVICE' });
  assert.equal(f.requests.length, 2);
});

test('insufficient scopes and invalid queries fail before sending a request', async t => {
  const f = fixture(t, { record: tokenRecord({ scope: '' }) });
  await assert.rejects(f.catalog.playlists(), { code: 'SCOPE_REQUIRED' });
  await assert.rejects(f.catalog.play('spotify:track:' + ID), { code: 'SCOPE_REQUIRED' });
  for (const q of ['', ' ', 'x'.repeat(201), 'x\nprivate']) await assert.rejects(f.catalog.search(q), { code: 'INVALID_QUERY' });
  assert.equal(f.requests.length, 0);
});

test('foreign-client tokens, missing access tokens and store failures never authenticate', async t => {
  for (const record of [tokenRecord({ clientId: 'c'.repeat(32) }), tokenRecord({ accessToken: undefined })]) {
    const f = fixture(t, { record }); await f.catalog.loaded;
    assert.equal(f.catalog.status().status, 'signed-out'); await assert.rejects(f.catalog.search('music'), { code: 'AUTH_REQUIRED' });
  }
  const f = fixture(t, { store: { load: async () => { throw new Error(SECRET_ACCESS); }, save: async () => {} } });
  await f.catalog.loaded;
  assert.equal(f.catalog.status().code, 'TOKEN_STORAGE_UNAVAILABLE');
  await assert.rejects(f.catalog.beginLogin(), error => error.code === 'TOKEN_STORAGE_UNAVAILABLE' && !error.message.includes('PRIVATE'));
});

test('response and network failures are bounded and use fixed errors', async t => {
  for (const fetch of [
    async () => { throw new Error(SECRET_ACCESS); },
    async () => ({ status: 200, headers: { get: () => null }, text: async () => 'INVALID_PRIVATE_JSON' }),
    async () => ({ status: 200, headers: { get: () => '2000000' }, text: async () => { throw new Error('must not read oversized response'); } })
  ]) {
    const f = fixture(t, { record: tokenRecord(), fetch });
    await assert.rejects(f.catalog.search('music'), error => ['NETWORK_UNAVAILABLE', 'RESPONSE_INVALID'].includes(error.code) && !error.message.includes('PRIVATE'));
  }
});

test('listener/browser failure cleans up and cannot expose raw platform errors', async t => {
  const brokenListener = fixture(t, { listen: async () => { throw new Error(SECRET_ACCESS); } });
  await assert.rejects(brokenListener.catalog.beginLogin(), { code: 'AUTH_LISTENER_UNAVAILABLE' });
  assert.ok(!JSON.stringify(brokenListener.catalog.status()).includes('PRIVATE'));
  const brokenBrowser = fixture(t, { openExternal: async () => { throw new Error(SECRET_ACCESS); } });
  await assert.rejects(brokenBrowser.catalog.beginLogin(), { code: 'AUTH_BROWSER_UNAVAILABLE' });
  assert.equal(brokenBrowser.closes(), 1);
});

test('closing aborts an in-flight API request and clears pending authorization', async t => {
  let started;
  const signalReady = new Promise(resolve => { started = resolve; });
  const f = fixture(t, { record: tokenRecord(), fetch: async (_url, init) => new Promise((_resolve, reject) => {
    started(); init.signal.addEventListener('abort', () => reject(new Error(SECRET_ACCESS)), { once: true });
  }) });
  const operation = f.catalog.search('music'); await signalReady; f.catalog.close();
  await assert.rejects(operation, { code: 'CLOSED' });
  await assert.rejects(f.catalog.search('music'), { code: 'CLOSED' });
  assert.ok(!JSON.stringify(f.catalog.status()).includes('PRIVATE'));
  const other = fixture(t); await other.catalog.beginLogin(); other.catalog.close(); assert.equal(other.closes(), 1);
});

test('the real callback server binds loopback and rejects a forged host without contacting Spotify', async t => {
  const catalog = new Catalog({ clientId: CLIENT, store: { load: async () => null, save: async () => {} },
    openExternal: async () => {}, fetch: async () => { throw new Error('must not contact Spotify'); } });
  t.after(() => catalog.close());
  await catalog.beginLogin();
  const result = await new Promise((resolve, reject) => {
    const request = http.get(REDIRECT_URI + '?state=wrong&code=private', { headers: { Host: 'evil.invalid' } }, response => {
      response.resume(); response.on('end', () => resolve(response.statusCode));
    }); request.on('error', reject);
  });
  assert.equal(result, 404); assert.equal(catalog.status().status, 'authorizing');
});
