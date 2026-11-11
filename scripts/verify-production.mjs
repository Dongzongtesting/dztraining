import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// No account credentials or business writes: this checks public release evidence
// and confirms that anonymous/cross-origin requests are rejected.
const site = 'https://dztraining.pages.dev';
const get = (path, options = {}) => fetch(site + path, {
  cache: 'no-store', signal: AbortSignal.timeout(30000), ...options,
});
const homepage = await get('/?release=' + encodeURIComponent(process.argv[2] || Date.now()));
assert.equal(homepage.status, 200);
assert.equal(homepage.headers.get('x-content-type-options'), 'nosniff');
assert.equal(homepage.headers.get('x-frame-options'), 'DENY');
assert.equal(homepage.headers.get('referrer-policy'), 'no-referrer');
assert.match(homepage.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
const html = await homepage.text();
const assetPattern = /src="(\/assets\/index-[^"]+\.js)"/;
const asset = html.match(assetPattern)?.[1];
const expectedAsset = readFileSync('dist/index.html', 'utf8').match(assetPattern)?.[1];
assert.ok(expectedAsset);
assert.equal(asset, expectedAsset, 'production must serve the verified release');
const deployed = await get(asset);
assert.equal(deployed.status, 200);
const hash = input => createHash('sha256').update(input).digest('hex');
assert.equal(hash(Buffer.from(await deployed.arrayBuffer())), hash(readFileSync('dist' + asset)));
console.log('PASS: homepage and security headers; JavaScript matches the tested build exactly:', asset);

const health = await get('/api/health');
assert.equal(health.status, 200);
assert.match(health.headers.get('cache-control') || '', /no-store/);
assert.deepEqual(await health.json(), {
  ok: true, service: 'dz-training-api', schema: 6, release: 'basic-account-protection-2026-11-12',
});
for (const path of ['/api/state', '/api/backup', '/api/files/release-access-check']) {
  const response = await get(path);
  assert.equal(response.status, 401, path + ' must require authentication');
  assert.match(response.headers.get('cache-control') || '', /no-store/);
}
const password = await get('/api/auth/admin-password', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
});
assert.equal(password.status, 401, 'password endpoint must require authentication');
const foreign = await get('/api/records', {
  method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://invalid.example' }, body: '{}',
});
assert.equal(foreign.status, 403, 'cross-origin writes must be rejected before processing');
console.log('PASS: schema-aware API health, protected endpoints, and cross-origin write rejection.');
