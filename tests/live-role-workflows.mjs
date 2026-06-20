import assert from 'node:assert/strict';

const baseUrl = process.env.DZ_TMS_URL || 'https://dztraining.pages.dev';

const request = async (path, options = {}) => {
  const response = await fetch(`${baseUrl}${path}`, options);
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { response, body };
};

const login = async (email, password) => {
  const { response, body } = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200, `login failed for ${email}: ${JSON.stringify(body)}`);
  assert.ok(body.token, `missing token for ${email}`);
  return body;
};

const authed = (token, extra = {}) => ({
  ...extra,
  headers: {
    ...(extra.headers || {}),
    authorization: `Bearer ${token}`,
  },
});

const html = await request('/');
assert.equal(html.response.status, 200, 'landing page should load');
assert.match(String(html.body), /assets\/index-[A-Za-z0-9_-]+\.js/, 'landing page should reference built JS asset');

const unauthBackup = await request('/api/backup');
assert.equal(unauthBackup.response.status, 401, 'backup export must require authentication');

const unauthUserWrite = await request('/api/users', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ id: 'unauth-test' }),
});
assert.equal(unauthUserWrite.response.status, 401, 'unauthenticated users write must be blocked');

const hrAdmin = await login('ymlow@dongzong.my', 'admin123');
assert.equal(hrAdmin.user.role, 'hr_admin');

const adminBackup = await request('/api/backup', authed(hrAdmin.token));
assert.equal(adminBackup.response.status, 200, 'HR Admin should export backup');
assert.equal(adminBackup.body.backupVersion, '1.0');
assert.ok(adminBackup.body.users.length > 0, 'backup should include users');
assert.ok(adminBackup.body.records.length > 0, 'backup should include training records');

const hrAgent = await login('dhchan@dongzong.my', 'agent123');
assert.equal(hrAgent.user.role, 'hr_agent');

const agentBackup = await request('/api/backup', authed(hrAgent.token));
assert.equal(agentBackup.response.status, 403, 'HR Agent should not export full backup');

const agentUserWrite = await request('/api/users', authed(hrAgent.token, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ id: 'agent-forbidden-user-test' }),
}));
assert.equal(agentUserWrite.response.status, 403, 'HR Agent should not create users');

const staff = await login('kslim@dongzong.my', 'staff123');
assert.equal(staff.user.role, 'staff');

const staffBackup = await request('/api/backup', authed(staff.token));
assert.equal(staffBackup.response.status, 403, 'Staff should not export backup');

const staffUserWrite = await request('/api/users', authed(staff.token, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ id: 'staff-forbidden-user-test' }),
}));
assert.equal(staffUserWrite.response.status, 403, 'Staff should not create users');

const staffAnnouncementCreate = await request('/api/announcements', authed(staff.token, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    id: `staff-forbidden-ann-${Date.now()}`,
    title: 'Forbidden Staff Announcement Create',
  }),
}));
assert.equal(staffAnnouncementCreate.response.status, 403, 'Staff should not create announcements');

console.log(JSON.stringify({
  ok: true,
  baseUrl,
  checked: [
    'landing page JS asset',
    'unauthenticated write blocks',
    'HR Admin login and backup export',
    'HR Agent login and restricted backup/user management',
    'Staff login and restricted backup/user/announcement management',
  ],
}, null, 2));
