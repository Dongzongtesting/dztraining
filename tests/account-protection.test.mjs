import assert from 'node:assert/strict';
import test from 'node:test';
import { api, fixture } from './helpers/readiness-fixture.mjs';

const send = async (f, method, path, body, role=null, token, ip='192.0.2.10') => {
  const request = await f.request(method,path,body,role,token);
  request.headers.set('cf-connecting-ip',ip);
  return api.onRequest({request,env:f.env,params:{path}});
};
const login = (f, role='staff', password='fixture-'+role, ip) => send(f,'POST','auth/login',{email:role+'@example.test',password},null,undefined,ip);
const session = async (f, role='staff') => {
  const response = await login(f,role);
  assert.equal(response.status,200);
  return (await response.json()).token;
};
const state = (f, token) => send(f,'GET','state',undefined,'staff',token);

test('login attempts are bounded atomically, including differently cased email and unknown accounts', async t => {
  const f=fixture(t);
  const results=await Promise.all(Array.from({length:14},(_,i)=>send(f,'POST','auth/login',{
    email:i%2?' STAFF@example.test ':'staff@example.test',password:'incorrect',
  })));
  assert.equal(results.filter(r=>r.status===401).length,10);
  assert.equal(results.filter(r=>r.status===429).length,4);
  assert.ok(Number(results.find(r=>r.status===429).headers.get('retry-after'))>0);
  const buckets=JSON.stringify(f.db.prepare('SELECT * FROM auth_attempt_buckets').all());
  assert.doesNotMatch(buckets,/staff@example|192\.0\.2|incorrect/,'No raw credentials/email/IP in counters');
  for(let i=0;i<10;i++) assert.equal((await login(f,'missing','wrong')).status,401);
  assert.equal((await login(f,'missing','wrong')).status,429);
});

test('IP limits prevent rotating account names and cooldown expires without manual unlocking', async t => {
  const f=fixture(t);
  const now=Date.now();
  t.mock.method(Date,'now',()=>now);
  for(let i=0;i<100;i++) assert.equal((await login(f,'unknown-'+i,'wrong')).status,401);
  assert.equal((await login(f,'another','wrong')).status,429);
  assert.equal((await login(f,'another','wrong','192.0.2.11')).status,401);
  t.mock.method(Date,'now',()=>now+16*60*1000);
  assert.equal((await login(f,'staff')).status,200);
});

test('malformed, unknown, incorrect and inactive login requests do not expose account state', async t => {
  const f=fixture(t);
  for(const payload of [null,[],{email:1,password:'x'},{email:'staff@example.test',password:{}}, {email:'a'.repeat(255),password:'x'}]) {
    assert.equal((await send(f,'POST','auth/login',payload)).status,400);
  }
  const wrong=await login(f,'staff','wrong');
  const missing=await login(f,'missing','wrong');
  f.db.prepare("UPDATE users SET payload=json_set(payload,'$.isInactive',1) WHERE id='staff'").run();
  const inactive=await login(f);
  assert.equal(inactive.status,401);
  assert.deepEqual(await wrong.json(),await missing.json());
  assert.deepEqual(await inactive.json(),{error:'Invalid login credentials'});
});

test('server logout invalidates only that session; replay and forged tokens cannot sign in', async t => {
  const f=fixture(t);
  const a=await session(f),b=await session(f);
  assert.notEqual(a,b);
  assert.equal((await state(f,a)).status,200);
  assert.equal((await send(f,'POST','auth/logout',{},'staff',a)).status,200);
  assert.equal((await state(f,a)).status,401);
  assert.equal((await state(f,b)).status,200);
  assert.equal((await state(f,b+'.extra')).status,401);
  assert.equal((await state(f,b.slice(0,-8)+'abcdefgh')).status,401);
  assert.doesNotMatch(JSON.stringify(f.db.prepare('SELECT * FROM auth_sessions').all()),new RegExp(b.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
  assert.equal((await send(f,'POST','auth/logout',{},'staff',a)).status,200,'Logout is idempotent');
});

test('account password updates revoke sessions atomically, but profile edits and conflicts do not', async t => {
  const f=fixture(t);
  const token=await session(f),other=await session(f,'hr_agent');
  assert.equal((await send(f,'PATCH','users/staff',{expectedVersion:1,patch:{name:'Renamed'}},'hr_admin')).status,200);
  assert.equal((await state(f,token)).status,200);
  assert.equal((await send(f,'PATCH','users/staff',{expectedVersion:1,patch:{password:'replacement-password'}},'hr_admin')).status,409);
  assert.equal((await state(f,token)).status,200);
  assert.equal((await send(f,'PATCH','users/staff',{expectedVersion:2,patch:{password:'replacement-password'}},'hr_admin')).status,200);
  assert.equal((await state(f,token)).status,401);
  assert.equal((await state(f,other)).status,200);
  assert.equal((await login(f,'staff','replacement-password')).status,200);
});

test('restoring an inactive account cannot resurrect its old session', async t => {
  const f=fixture(t),token=await session(f);
  for(const [expectedVersion,isInactive] of [[1,true],[2,false]]) assert.equal((await send(f,'PATCH','users/staff',{expectedVersion,patch:{isInactive}},'hr_admin')).status,200);
  assert.equal((await state(f,token)).status,401);
  assert.equal((await login(f)).status,200);
});

test('control-password changes revoke all existing HR sessions, but not staff sessions', async t => {
  const f=fixture(t),admin=await session(f,'hr_admin'),agent=await session(f,'hr_agent'),staff=await session(f);
  assert.equal((await send(f,'POST','auth/admin-password',{currentPassword:'fixture-control-password',newPassword:'fixture-new-control'},'hr_admin',admin)).status,200);
  assert.equal((await state(f,admin)).status,401);
  assert.equal((await state(f,agent)).status,401);
  assert.equal((await state(f,staff)).status,200);
});

test('idle and absolute expiry are enforced server-side and expired rows are cleaned up', async t => {
  const f=fixture(t),token=await session(f);
  f.db.prepare('UPDATE auth_sessions SET last_seen_at=?').run(Date.now()-31*60*1000);
  assert.equal((await state(f,token)).status,401);
  const fresh=await session(f);
  f.db.prepare('UPDATE auth_sessions SET expires_at=?').run(Date.now()-1);
  assert.equal((await state(f,fresh)).status,401);
  await session(f);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM auth_sessions').get().n,1);
});

test('failed audit rolls back account changes and session revocation together', async t => {
  const f=fixture(t),token=await session(f);
  f.db.exec("CREATE TRIGGER fail_security_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'fixture'); END;");
  assert.equal((await send(f,'PATCH','users/staff',{expectedVersion:1,patch:{isInactive:true}},'hr_admin')).status,500);
  assert.equal((await state(f,token)).status,200);
});

test('a stale login snapshot cannot mint a session after a concurrent password change', async t => {
  const f=fixture(t);
  f.db.prepare("UPDATE users SET payload=json_set(payload,'$.password','changed-password'),version=version+1 WHERE id='staff'").run();
  await assert.rejects(api.signSession(f.env,{email:'staff@example.test',role:'staff',exp:Date.now()+60000},
    {id:'staff',version:1,credential:'fixture-staff',shared:false}),/Account changed/);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM auth_sessions').get().n,0);
});

test('control-password audit failure leaves both the old password and HR sessions intact', async t => {
  const f=fixture(t),admin=await session(f,'hr_admin');
  f.db.exec("CREATE TRIGGER fail_control_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'fixture'); END;");
  assert.equal((await send(f,'POST','auth/admin-password',{currentPassword:'fixture-control-password',newPassword:'fixture-new-control'},'hr_admin',admin)).status,500);
  assert.equal(f.db.prepare("SELECT value FROM app_settings WHERE key='admin_password'").get().value,'fixture-control-password');
  assert.equal((await state(f,admin)).status,200);
});
