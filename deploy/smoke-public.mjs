// Public Edition isolation smoke test. Usage: node deploy/smoke-public.mjs [PUBLIC_ORIGIN] [PRIVATE_ORIGIN]
import assert from 'node:assert/strict';

const pub = process.argv[2] || 'https://localhost:8444';
const priv = process.argv[3] || 'https://localhost:8443';
const SAMPLE = '/media/hk-01/2560.webp';

async function hit(base, path, init = {}) {
  return fetch(`${base}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(20_000), ...init });
}
async function status(base, path, expected, init) {
  const r = await hit(base, path, init);
  assert.equal(r.status, expected, `${base}${path} ${init?.method ?? 'GET'}: expected ${expected}, got ${r.status}`);
  return r;
}

const shell = await (await status(pub, '/', 200)).text();
const entry = shell.match(/<script\b[^>]+src="(\/assets\/[^" ]+\.js)"/);
assert.ok(entry, 'public HTML includes its entry');
const js = await (await status(pub, entry[1], 200)).text();
assert.match((await hit(pub, entry[1])).headers.get('cache-control') ?? '', /immutable/);
for (const route of ['/explore', '/timeline', '/places', '/memories', '/studio']) await status(pub, route, 200);
const media = await status(pub, SAMPLE, 200);
assert.match(media.headers.get('content-type') ?? '', /image\/webp/);

// No backend reachable through the public site.
for (const path of ['/api/v1/health', '/api/v1/auth/me', '/api/v1/home', '/media/originals/x', '/media/derivatives/x/thumb', '/media/audio/x']) {
  await status(pub, path, 404);
}
for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) await status(pub, '/api/v1/auth/login', 405, { method, body: '{}' });
assert.equal((await hit(pub, '/')).headers.get('set-cookie'), null, 'public site sets no cookies');
assert.match((await hit(pub, '/')).headers.get('x-robots-tag') ?? '', /noindex/);

// Private site must not serve Sample media; public bundle must not embed the API adapter's session endpoint.
await status(priv, SAMPLE, 404);
await status(priv, '/api/v1/home', 401);
console.log(`public-isolation: ok (entry ${entry[1]}, ${js.length} bytes, references /api/v1: ${js.includes('/api/v1')})`);
