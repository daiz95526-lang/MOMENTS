/**
 * End-to-end Docker Compose smoke & persistence verifier for MOMENTS. 此刻 (CI & local).
 *
 * Uses strictly synthetic ephemeral credentials and a freshly generated in-memory PNG
 * (zero real personal media, zero hardcoded shared passwords). Tests:
 *   1. Default HTTPS access (https://localhost:8443/api/v1/health)
 *   2. Uninitialized state (ownerConfigured=false), 401 on /api/v1/home, 404 on Sample media
 *   3. Owner initialization (/api/v1/auth/setup) + HttpOnly/SameSite/Secure cookie check
 *   4. Synthetic photo upload (/api/v1/studio/assets/import) + private derivative ACL (200 vs 401)
 *   5. Real data persistence check across container stop + recreate (invoked in --phase=after-restart)
 *   6. Static Public Demo container isolation (--phase=demo on https://localhost:8444)
 *
 * Usage:
 *   node deploy/ci-docker-smoke.mjs --phase=initial --state-file=/tmp/smoke-state.json
 *   node deploy/ci-docker-smoke.mjs --phase=after-restart --state-file=/tmp/smoke-state.json
 *   node deploy/ci-docker-smoke.mjs --phase=demo
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';

// Allow Caddy's local self-signed `tls internal` certificate strictly for loopback smoke tests.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

function argVal(prefix) {
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
}

const phase = argVal('--phase=') || 'initial';
const stateFile = argVal('--state-file=') || '/tmp/moments-ci-smoke-state.json';
const privateOrigin = process.env.MOMENTS_SMOKE_PRIVATE_ORIGIN || 'https://localhost:8443';
const demoOrigin = process.env.MOMENTS_SMOKE_DEMO_ORIGIN || 'https://localhost:8444';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

/** Generate a valid 64x64 synthetic RGB PNG using only built-in node:zlib. */
function makeSyntheticPng(width = 64, height = 64) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const off = y * stride + 1 + x * 3;
      raw[off] = (x * 4) & 0xff;
      raw[off + 1] = (y * 4) & 0xff;
      raw[off + 2] = ((x + y) * 2) & 0xff;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function extractSessionCookie(res) {
  const list = res.headers.getSetCookie
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean);
  const found = list.find((c) => c.startsWith('moments_session='));
  assert.ok(found, 'Expected Set-Cookie header with moments_session');
  return { pair: found.split(';')[0], raw: found };
}

async function waitForHealth(origin, path = '/api/v1/health', timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = '';
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${origin}${path}`, { signal: AbortSignal.timeout(3000) });
      if (r.ok) return r;
      lastErr = `HTTP ${r.status}`;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Endpoint ${origin}${path} did not become ready within ${timeoutMs}ms (last: ${lastErr})`);
}

if (phase === 'initial') {
  const healthRes = await waitForHealth(privateOrigin, '/api/v1/health');
  const healthJson = await healthRes.json();
  assert.equal(healthJson.ok, true, 'Health endpoint must return ok:true');

  // 1. Verify uninitialized state & zero default password
  const authMeBefore = await (await fetch(`${privateOrigin}/api/v1/auth/me`)).json();
  assert.equal(authMeBefore.ownerConfigured, false, 'Fresh Docker volume must start uninitialized');

  const anonHome = await fetch(`${privateOrigin}/api/v1/home`);
  assert.equal(anonHome.status, 401, 'Anonymous /api/v1/home must return 401');

  const sampleProbe = await fetch(`${privateOrigin}/media/hk-01/2560.webp`);
  assert.equal(sampleProbe.status, 404, 'Private Edition container must not serve Sample media');

  // 2. Initialize owner with an ephemeral random password (never logged)
  const syntheticPassword = `CI-${crypto.randomBytes(16).toString('base64url')}!`;
  const setupRes = await fetch(`${privateOrigin}/api/v1/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: privateOrigin },
    body: JSON.stringify({ password: syntheticPassword, displayName: 'CI Smoke Owner' }),
  });
  assert.equal(setupRes.status, 201, `Owner setup expected 201, got ${setupRes.status}`);
  const cookie = extractSessionCookie(setupRes);
  assert.match(cookie.raw, /HttpOnly/i, 'Session cookie must be HttpOnly');
  assert.match(cookie.raw, /SameSite=Lax/i, 'Session cookie must be SameSite=Lax');
  assert.match(cookie.raw, /Secure/i, 'HTTPS Docker deployment must issue Secure cookies');

  // 3. Import synthetic PNG photo via Studio API
  const pngBytes = makeSyntheticPng(96, 64);
  const fd = new FormData();
  fd.append('files', new Blob([pngBytes], { type: 'image/png' }), 'ci-synthetic-frame.png');
  const importRes = await fetch(`${privateOrigin}/api/v1/studio/assets/import`, {
    method: 'POST',
    headers: { Cookie: cookie.pair, Origin: privateOrigin },
    body: fd,
  });
  assert.equal(importRes.status, 201, `Synthetic upload failed: ${importRes.status}`);
  const importJson = await importRes.json();
  assert.equal(importJson.imported, 1, 'Expected exactly 1 imported synthetic photo');

  const assetsRes = await fetch(`${privateOrigin}/api/v1/studio/assets?limit=10`, {
    headers: { Cookie: cookie.pair },
  });
  assert.equal(assetsRes.status, 200);
  const assetsJson = await assetsRes.json();
  assert.equal(assetsJson.items.length, 1, 'Studio must list 1 persisted synthetic asset');
  const assetId = assetsJson.items[0].id;

  // 4. Verify private media access control (200 w/ private, no-store vs 401 anonymous)
  const derivUrl = `${privateOrigin}/media/derivatives/${assetId}/thumb`;
  const mediaAuthed = await fetch(derivUrl, { headers: { Cookie: cookie.pair } });
  assert.equal(mediaAuthed.status, 200, 'Authenticated derivative fetch must return 200');
  assert.match(mediaAuthed.headers.get('content-type') || '', /image\/webp/);
  assert.match(mediaAuthed.headers.get('cache-control') || '', /no-store/i);

  const mediaAnon = await fetch(derivUrl);
  assert.equal(mediaAnon.status, 401, 'Anonymous derivative fetch must return 401');
  assert.match(mediaAnon.headers.get('cache-control') || '', /no-store/i);

  // Persist ephemeral test state to local temp file (mode 0600, never printed) for phase 2
  fs.writeFileSync(
    stateFile,
    JSON.stringify({ password: syntheticPassword, assetId }),
    { encoding: 'utf8', mode: 0o600 },
  );

  console.log(
    JSON.stringify(
      {
        phase: 'initial',
        ok: true,
        health: healthJson,
        ownerConfiguredBeforeSetup: false,
        anonHomeStatus: anonHome.status,
        sampleMediaStatus: sampleProbe.status,
        cookieFlagsVerified: ['HttpOnly', 'SameSite=Lax', 'Secure'],
        importedAssetId: assetId,
        privateDerivativeAuthedStatus: mediaAuthed.status,
        privateDerivativeCacheControl: mediaAuthed.headers.get('cache-control'),
        privateDerivativeAnonStatus: mediaAnon.status,
      },
      null,
      2,
    ),
  );
} else if (phase === 'after-restart') {
  const { password, assetId } = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  await waitForHealth(privateOrigin, '/api/v1/health');

  // 1. Confirm owner credential persisted across container stop + recreate
  const authMeAfter = await (await fetch(`${privateOrigin}/api/v1/auth/me`)).json();
  assert.equal(authMeAfter.ownerConfigured, true, 'Owner config must persist after container recreate');

  // 2. Log back in with the synthetic password created before container recreation
  const loginRes = await fetch(`${privateOrigin}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: privateOrigin },
    body: JSON.stringify({ password }),
  });
  assert.equal(loginRes.status, 200, `Login after container recreate failed: ${loginRes.status}`);
  const cookie = extractSessionCookie(loginRes);

  // 3. Read back the exact imported photo + derivative from the persistent named volume
  const assetsJson = await (
    await fetch(`${privateOrigin}/api/v1/studio/assets?limit=10`, {
      headers: { Cookie: cookie.pair },
    })
  ).json();
  assert.equal(assetsJson.items.length, 1, 'Expected 1 persisted asset after recreate');
  assert.equal(assetsJson.items[0].id, assetId, 'Persisted asset ID must match pre-restart upload');

  const derivRes = await fetch(`${privateOrigin}/media/derivatives/${assetId}/thumb`, {
    headers: { Cookie: cookie.pair },
  });
  assert.equal(derivRes.status, 200, 'Persisted derivative must remain readable after recreate');
  assert.match(derivRes.headers.get('content-type') || '', /image\/webp/);

  // Remove ephemeral credential state file immediately
  fs.rmSync(stateFile, { force: true });

  console.log(
    JSON.stringify(
      {
        phase: 'after-restart',
        ok: true,
        ownerConfiguredAfterRecreate: true,
        reLoginStatus: loginRes.status,
        persistedAssetCount: assetsJson.items.length,
        persistedAssetIdMatched: true,
        persistedDerivativeStatus: derivRes.status,
      },
      null,
      2,
    ),
  );
} else if (phase === 'demo') {
  const rootRes = await waitForHealth(demoOrigin, '/');
  assert.equal(rootRes.headers.get('set-cookie'), null, 'Demo container must set zero cookies');
  const html = await rootRes.text();
  assert.match(html, /MOMENTS/, 'Demo root HTML should render MOMENTS app shell');

  const sampleMedia = await fetch(`${demoOrigin}/media/hk-01/2560.webp`);
  assert.equal(sampleMedia.status, 200, 'Demo container must serve licensed sample media');
  assert.match(sampleMedia.headers.get('content-type') || '', /image\/webp/);

  const apiProbe = await fetch(`${demoOrigin}/api/v1/health`);
  assert.equal(apiProbe.status, 404, 'Demo container must block /api/v1/* with 404');

  console.log(
    JSON.stringify(
      {
        phase: 'demo',
        ok: true,
        demoRootStatus: rootRes.status,
        setCookieHeader: null,
        sampleMediaStatus: sampleMedia.status,
        blockedApiStatus: apiProbe.status,
      },
      null,
      2,
    ),
  );
} else {
  throw new Error(`Unknown --phase=${phase}`);
}
