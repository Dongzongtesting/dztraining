import assert from 'node:assert/strict';
import test from 'node:test';
import { api, fixture, fixtureHashes } from './helpers/readiness-fixture.mjs';

const assertNoCredentials = data => {
  const serialized = JSON.stringify(data);
  assert.doesNotMatch(serialized, /fixture-(staff|hr_agent|hr_admin|control-password)/);
  for (const user of data.users || (data.user ? [data.user] : data.item ? [data.item] : [])) {
    for (const key of ['password', 'passwordHash', 'passwordSalt']) assert.equal(user[key], undefined, key + ' must stay server-side');
  }
  assert.ok(!data.adminPassword, 'admin password must never reach browser');
};

test('session invalidation clears sensitive caches but ignores a superseded request', async t => {
  const storage = () => {
    const data = new Map();
    return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key) };
  };
  for (const [key, value] of Object.entries({ localStorage: storage(), sessionStorage: storage(), window: new EventTarget() })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  let invalidations = 0;
  window.addEventListener(api.session.SESSION_INVALID_EVENT, () => invalidations++);
  const keys = ['dz_session_token', 'dz_active_user', 'dz_users', 'dz_admin_password', 'dz_records'];
  for (const s of [localStorage, sessionStorage]) for (const key of keys) s.setItem(key, 'old-data');
  let respond = () => Promise.resolve(new Response(JSON.stringify({error:'expired'}), {status:401}));
  t.mock.method(globalThis, 'fetch', () => respond());
  await assert.rejects(api.client.fetchAppState(), {status:401});
  for (const s of [localStorage, sessionStorage]) for (const key of keys) assert.equal(s.getItem(key), null);
  assert.equal(invalidations, 1);

  sessionStorage.setItem('dz_session_token', 'old-token');
  let resolve;
  const delayed = new Promise(done => { resolve = done; });
  respond = () => delayed;
  const oldRequest = api.client.fetchAppState();
  sessionStorage.setItem('dz_session_token', 'new-token');
  localStorage.setItem('dz_users', 'new-profile');
  resolve(new Response('{}', {status:401}));
  await assert.rejects(oldRequest, {status:401});
  assert.equal(sessionStorage.getItem('dz_session_token'), 'new-token');
  assert.equal(localStorage.getItem('dz_users'), 'new-profile');
  assert.equal(invalidations, 1);
});

test('login, state, user update and backup never return credentials', async t => {
  const f = fixture(t);
  for (const role of ['staff', 'hr_agent', 'hr_admin']) {
    const login = await api.handleAuth(await f.request('POST', 'auth/login', { email: role + '@example.test', password: 'fixture-' + role }, null), f.env, ['auth','login']);
    assert.equal(login.status, 200);
    assertNoCredentials(await login.json());
    const state = await api.handleState(await f.request('GET','state', undefined, role),f.env,['state']);
    assert.equal(state.status,200);
    assertNoCredentials(await state.json());
  }
  const patch = await api.handleItemResource(await f.request('PATCH','users/staff',{patch:{isInactive:true},expectedVersion:1}),f.env,'users',['users','staff']);
  assert.equal(patch.status,200);
  assertNoCredentials(await patch.json());
  const backup = await api.handleBackup(await f.request('GET','backup'), f.env);
  assert.equal(backup.status,200);
  assertNoCredentials(await backup.json());
});

test('admin and agent can deactivate, reload and restore without changing the password', async t => {
  const f = fixture(t);
  let version = 1;
  for (const role of ['hr_admin','hr_agent']) {
    for (const isInactive of [true,false]) {
      const response = await api.handleItemResource(await f.request('PATCH','users/staff',{patch:{isInactive},expectedVersion:version},role),f.env,'users',['users','staff']);
      assert.equal(response.status,200);
      const saved = (await response.json()).item;
      assert.equal(saved.isInactive,isInactive);
      assert.equal(saved.version,++version);
      const state = await api.handleState(await f.request('GET','state'),f.env,['state']);
      assert.equal((await state.json()).users.find(u=>u.id==='staff').isInactive,isInactive);
      const login = await api.handleAuth(await f.request('POST','auth/login',{email:'staff@example.test',password:'fixture-staff'},null),f.env,['auth','login']);
      assert.equal(login.status,isInactive ? 401 : 200);
    }
  }
});

test('existing tokens lose access after deactivation or a role downgrade', async t => {
  const f = fixture(t);
  const token = await api.signSession(f.env,{email:'hr_admin@example.test',role:'hr_admin',exp:Date.now()+60000});
  f.db.prepare('UPDATE users SET payload=? WHERE id=?').run(JSON.stringify({id:'hr_admin',role:'staff',email:'hr_admin@example.test'}),'hr_admin');
  const backup = await api.handleBackup(await f.request('GET','backup',undefined,'hr_admin',token),f.env);
  assert.equal(backup.status,403);
  f.db.prepare('UPDATE users SET payload=? WHERE id=?').run(JSON.stringify({id:'hr_admin',role:'staff',email:'hr_admin@example.test',isInactive:true}),'hr_admin');
  const state = await api.handleState(await f.request('GET','state',undefined,'hr_admin',token),f.env,['state']);
  assert.equal(state.status,401);
});

test('blank password edits preserve credentials, and failed writes leave saved status unchanged', async t => {
  const f = fixture(t);
  const edit = await api.handleItemResource(await f.request('PATCH','users/staff',{patch:{name:'Updated',password:''},expectedVersion:1}),f.env,'users',['users','staff']);
  assert.equal(edit.status,200);
  assertNoCredentials(await edit.json());
  const conflict = await api.handleItemResource(await f.request('PATCH','users/staff',{patch:{isInactive:true},expectedVersion:1}),f.env,'users',['users','staff']);
  assert.equal(conflict.status,409);
  const stored = JSON.parse(f.db.prepare('SELECT payload FROM users WHERE id=?').get('staff').payload);
  assert.notEqual(stored.isInactive,true);
  assert.equal(stored.passwordHash,fixtureHashes.staff);
});

test('password changes are verified on the server; bulk state cannot bypass verification', async t => {
  const f = fixture(t);
  const change = (currentPassword, role='hr_admin') => f.request('POST','auth/admin-password',{currentPassword,newPassword:'fixture-new-control'},role).then(r=>api.handleAuth(r,f.env,['auth','admin-password']));
  assert.equal((await change('incorrect')).status,403);
  assert.equal((await change('fixture-control-password','hr_agent')).status,403);
  assert.equal((await change('fixture-control-password')).status,200);
  assert.equal((await api.handleState(await f.request('PUT','state/adminPassword','bypass'),f.env,['state','adminPassword'])).status,400);
});

test('inactive evaluation responses and recipients leave reports, and return on restoration', async () => {
  const { getActiveEvaluationData, getEvaluationDistributionStats } = await import('../src/services/evaluationService.ts');
  const users = [{email:'active@example.test',role:'staff'}, {email:'inactive@example.test',role:'staff',isInactive:true}];
  const announcements = [{id:'course',isMandatory:true,evaluationRecipientEmails:['active@example.test','INACTIVE@example.test'],evaluationDistributedCount:2,
    assignedStaff:users.map(user=>({email:user.email,status:'Accepted'}))}];
  const responses = users.map((user,i)=>({id:String(i),staffEmail:user.email,announcementId:'course',answers:{score:i ? 1 : 5}}));
  const snapshot = JSON.stringify({announcements,responses});
  const filtered = getActiveEvaluationData(users,announcements,responses);
  assert.deepEqual(filtered.responses.map(r=>r.staffEmail),['active@example.test']);
  assert.deepEqual(getEvaluationDistributionStats(filtered.announcements[0],filtered.responses),{collectedCount:1,distributedCount:1,responseRate:100});
  const restored = getActiveEvaluationData(users.map(u=>({...u,isInactive:false})),announcements,responses);
  assert.equal(restored.responses.length,2);
  assert.equal(restored.announcements[0].evaluationDistributedCount,2);
  assert.equal(JSON.stringify({announcements,responses}),snapshot,'history must not be deleted');
});

test('staff can change only their own password and then sign in with it', async t => {
  const f = fixture(t);
  const change = await api.handleAuth(await f.request('POST', 'auth/password', {
    currentPassword: 'fixture-staff', newPassword: 'new-staff-password', email: 'hr_admin@example.test', id: 'hr_admin',
  }, 'staff'), f.env, ['auth', 'password']);
  assert.equal(change.status, 200);
  assert.deepEqual(await change.json(), { ok: true });
  for (const [password, status] of [['fixture-staff', 401], ['new-staff-password', 200]]) {
    const login = await api.handleAuth(await f.request('POST', 'auth/login', { email: 'staff@example.test', password }, null), f.env, ['auth', 'login']);
    assert.equal(login.status, status);
    assertNoCredentials(await login.json());
  }
  const saved = f.db.prepare('SELECT payload, version FROM users WHERE id=?').get('staff');
  assert.equal(saved.version, 2);
  assert.equal(JSON.parse(saved.payload).department, 'Test');
  assert.equal(JSON.parse(f.db.prepare('SELECT payload FROM users WHERE id=?').get('hr_admin').payload).passwordHash, fixtureHashes.hr_admin);
});

test('HR accounts can change their own password and it is stored hashed', async t => {
  const f = fixture(t);
  const change = await api.handleAuth(await f.request('POST', 'auth/password', { currentPassword: 'fixture-hr_agent', newPassword: 'new-agent-password' }, 'hr_agent'), f.env, ['auth', 'password']);
  assert.equal(change.status, 200);
  const saved = JSON.parse(f.db.prepare('SELECT payload FROM users WHERE id=?').get('hr_agent').payload);
  assert.equal(saved.password, undefined);
  assert.match(saved.passwordHash, /^pbkdf2-sha256\$/);
  const login = await api.handleAuth(await f.request('POST', 'auth/login', { email: 'hr_agent@example.test', password: 'new-agent-password' }, null), f.env, ['auth', 'login']);
  assert.equal(login.status, 200);
});

test('staff password change rejects invalid credentials, payloads and sessions without writes', async t => {
  const f = fixture(t);
  for (const [body, role, status] of [
    [{ currentPassword: 'wrong', newPassword: 'new-password' }, 'staff', 403],
    [{ currentPassword: 'fixture-staff', newPassword: 'short' }, 'staff', 400],
    [{ currentPassword: 'fixture-staff', newPassword: '        ' }, 'staff', 400],
    [{ currentPassword: 'fixture-staff', newPassword: 12345678 }, 'staff', 400],
    [null, 'staff', 400],
    [{ currentPassword: 'fixture-staff', newPassword: 'new-password' }, null, 401],
    [{ currentPassword: 'wrong', newPassword: 'new-password' }, 'hr_agent', 403],
  ]) {
    const response = await api.handleAuth(await f.request('POST', 'auth/password', body, role), f.env, ['auth', 'password']);
    assert.equal(response.status, status);
  }
  assert.equal(JSON.parse(f.db.prepare('SELECT payload FROM users WHERE id=?').get('staff').payload).passwordHash, fixtureHashes.staff);
  f.db.prepare("UPDATE users SET payload=json_set(payload,'$.isInactive',json('true')) WHERE id='staff'").run();
  const inactive = await api.handleAuth(await f.request('POST', 'auth/password', {currentPassword:'fixture-staff',newPassword:'new-password'}, 'staff'), f.env, ['auth', 'password']);
  assert.equal(inactive.status, 401);
});

test('staff with a default password can replace it', async t => {
  const f = fixture(t);
  f.db.prepare("UPDATE users SET payload=json_remove(payload,'$.password','$.passwordHash') WHERE id='staff'").run();
  const response = await api.handleAuth(await f.request('POST', 'auth/password', {currentPassword:'staff123',newPassword:'personal-password'}, 'staff'), f.env, ['auth', 'password']);
  assert.equal(response.status, 200);
  const login = await api.handleAuth(await f.request('POST', 'auth/login', {email:'staff@example.test',password:'staff123'}, null), f.env, ['auth','login']);
  assert.equal(login.status, 401);
});

test('staff password change revokes sessions and creates a credential-free audit atomically', async t => {
  const f = fixture(t);
  const token = await api.signSession(f.env, {email:'staff@example.test',role:'staff',exp:Date.now()+60000});
  const response = await api.handleAuth(await f.request('POST','auth/password',{currentPassword:'fixture-staff',newPassword:'personal-password'},'staff',token),f.env,['auth','password']);
  assert.equal(response.status,200);
  const replay = await api.handleState(await f.request('GET','state',undefined,'staff',token),f.env,['state']);
  assert.equal(replay.status,401);
  const logs=f.db.prepare('SELECT payload FROM audit_logs').all();
  assert.equal(logs.length,1);
  assert.equal(JSON.parse(logs[0].payload).actorEmail,'staff@example.test');
  assert.doesNotMatch(logs[0].payload,/fixture-staff|personal-password/);
});

test('failed staff password audit rolls back the password and session revocation', async t => {
  const f=fixture(t);
  const token=await api.signSession(f.env,{email:'staff@example.test',role:'staff',exp:Date.now()+60000});
  f.db.exec("CREATE TRIGGER reject_password_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'audit unavailable'); END");
  await assert.rejects(async()=>api.handleAuth(await f.request('POST','auth/password',{currentPassword:'fixture-staff',newPassword:'personal-password'},'staff',token),f.env,['auth','password']));
  assert.equal(JSON.parse(f.db.prepare("SELECT payload FROM users WHERE id='staff'").get().payload).passwordHash,fixtureHashes.staff);
  assert.equal((await api.handleState(await f.request('GET','state',undefined,'staff',token),f.env,['state'])).status,200);
});

test('staff current-password guessing is rate limited', async t => {
  const f=fixture(t);
  for(let i=0;i<11;i++) {
    const response=await api.handleAuth(await f.request('POST','auth/password',{currentPassword:'wrong',newPassword:'personal-password'},'staff'),f.env,['auth','password']);
    assert.equal(response.status,i<10?403:429);
  }
});
