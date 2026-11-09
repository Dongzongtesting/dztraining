import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { api, fixture } from './helpers/readiness-fixture.mjs';

// Run against a local Vite/preview server. Never point this test at production.
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173';
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname));
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
let browser;
let server;
const cleanups = [];
try {
  if (process.env.TEST_START_SERVER === 'true') {
    server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', ...(process.env.TEST_PREVIEW === 'true' ? ['preview'] : []), '--host', '127.0.0.1', '--port', new URL(base).port, '--strictPort'], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Local test server did not start')), 20000);
      server.stdout.on('data', data => { if (data.toString().includes('Local:')) { clearTimeout(timer); resolve(); } });
      server.once('error', error => { clearTimeout(timer); reject(error); });
      server.once('exit', code => { clearTimeout(timer); reject(new Error('Local test server exited: ' + code)); });
    });
  }
  browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}) });
  for (const role of ['hr_admin', 'hr_agent']) {
    const f = fixture({ after: callback => cleanups.push(callback) });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    page.setDefaultTimeout(30000);
    // Fonts and other external resources are not part of this local regression.
    await page.route('**/*', route => new URL(route.request().url()).origin === new URL(base).origin ? route.fallback() : route.abort());
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.dismiss());
    let failure = 0;
    let releasePatch;
    let delayPatch;
    let signalPatch;
    let patchStarted;
    await page.route('**/api/**', async route => {
      const incoming = route.request();
      const path = new URL(incoming.url()).pathname.slice(5).split('/');
      if (path[0] === 'users' && incoming.method() === 'PATCH') {
        signalPatch?.();
        if (delayPatch) await delayPatch;
        if (failure) {
          const status = failure; failure = 0;
          return route.fulfill({ status, json: { error: status === 401 ? 'Unauthorized item write' : 'Simulated save failure' } });
        }
      }
      const request = new Request(incoming.url(), { method: incoming.method(), headers: incoming.headers(), ...(incoming.postData() ? { body: incoming.postData() } : {}) });
      const response = path[0] === 'auth' ? await api.handleAuth(request, f.env, path)
        : path[0] === 'state' ? await api.handleState(request, f.env, path)
        : path[0] === 'users' ? await api.handleItemResource(request, f.env, 'users', path)
        : new Response('{}', { status: 404 });
      const body = await response.text();
      assert.doesNotMatch(body, /fixture-(staff|hr_admin|hr_agent|control-password)/, 'API must not expose saved credentials');
      await route.fulfill({ status: response.status, contentType: 'application/json', body });
    });
    await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.getByRole('button', { name: 'English', exact: false }).click();
    await page.locator('input[type=email]').fill(role + '@example.test');
    await page.locator('input[type=password]').fill('fixture-' + role);
    await page.getByRole('button', { name: 'Sign In To Account' }).click();
    const registry = () => page.getByRole('button', { name: /Staff Register Station|职员账号创建中心/ });
    const checkbox = () => page.locator('input[aria-label="Inactive: staff@example.test"]:visible');
    const openRegistry = async () => { await registry().click(); await checkbox().waitFor(); };
    await openRegistry();
    const roster = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Registered Email', exact: true }) });
    assert.deepEqual(await roster.getByRole('columnheader').allTextContents(), ['Staff Profile', 'Registered Email', 'Target', 'Role', 'Status', 'Actions']);
    for (const row of await roster.locator('tbody tr').all()) assert.equal(await row.locator('td').count(), 6);
    assert.equal(await page.getByText('Not displayed', { exact: true }).count(), 0, 'remove password placeholders from both layouts');
    if (role === 'hr_admin') assert.equal(await page.locator('input[autocomplete="new-password"]').count(), 1, 'retain the password creation/reset control');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await checkbox().isVisible(), true, 'mobile account status control remains available');
    assert.equal(await page.getByText('Access Key', { exact: true }).count(), 0, 'mobile roster must omit the password section');
    await page.setViewportSize({ width: 1440, height: 1100 });
    console.log('PASS: ' + role + ' desktop/mobile roster omits password section and preserves account controls');
    assert.equal(await checkbox().isChecked(), false);
    assert.doesNotMatch(await page.locator('body').innerText(), /fixture-(staff|hr_admin|hr_agent|control-password)/);
    // Delay a real persisted write: no optimistic status or second write is allowed.
    delayPatch = new Promise(resolve => { releasePatch = resolve; });
    patchStarted = new Promise(resolve => { signalPatch = resolve; });
    await checkbox().click();
    await patchStarted;
    assert.equal(await checkbox().isChecked(), false, 'must wait for the server before showing inactive');
    assert.equal(await checkbox().isDisabled(), true);
    releasePatch(); delayPatch = undefined; signalPatch = undefined;
    await page.waitForFunction(() => [...document.querySelectorAll('input[aria-label="Inactive: staff@example.test"]')].some(el => el.checked && !el.disabled));
    await page.reload();
    await openRegistry();
    assert.equal(await checkbox().isChecked(), true, 'deactivation must survive reload');
    await checkbox().click();
    await page.waitForFunction(() => [...document.querySelectorAll('input[aria-label="Inactive: staff@example.test"]')].some(el => !el.checked && !el.disabled));
    await page.reload();
    await openRegistry();
    assert.equal(await checkbox().isChecked(), false, 'restoration must survive reload');
    // Server error: unchanged status in both UI and database; no false success.
    failure = 500;
    await checkbox().click();
    await page.getByText(/Save was not confirmed|未确认保存/).waitFor();
    assert.equal(await checkbox().isChecked(), false);
    assert.equal(JSON.parse(f.db.prepare('SELECT payload FROM users WHERE id=?').get('staff').payload).isInactive, false);
    // Invalid session: clear legacy credentials and account data, without recursion.
    await page.evaluate(() => localStorage.setItem('dz_admin_password', 'legacy-sensitive-value'));
    failure = 401;
    await checkbox().click();
    await page.getByRole('button', { name: /Sign In To Account|安全验证登录/ }).waitFor();
    assert.deepEqual(await page.evaluate(() => ['dz_session_token', 'dz_active_user', 'dz_users', 'dz_admin_password'].flatMap(key => [localStorage.getItem(key), sessionStorage.getItem(key)])), Array(8).fill(null));
    assert.deepEqual(errors, []);
    console.log('PASS: ' + role + ' save confirmation, deactivate/reload/restore, failed save, session expiry, credential redaction');
    await page.close();
  }
} finally {
  await browser?.close();
  server?.kill();
  for (const cleanup of cleanups) cleanup();
}
