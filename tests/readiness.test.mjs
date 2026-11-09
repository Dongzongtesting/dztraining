import assert from 'node:assert/strict';
import test from 'node:test';
import { api, fixture } from './helpers/readiness-fixture.mjs';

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
      assert.equal(login.status,isInactive ? 403 : 200);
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
  assert.equal(stored.password,'fixture-staff');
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
