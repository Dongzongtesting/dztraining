import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import { hashPassword } from '../scripts/hash-legacy-passwords.mjs';

// Exercise the actual Workers runtime and D1 batch implementation, not only the
// SQLite adapter. All bindings are temporary local stores, with synthetic data.
const bundled=await build({stdin:{contents:`import {onRequest} from './functions/api/[[path]].ts';
export default { fetch(request,env) { return onRequest({request,env,params:{path:new URL(request.url).pathname.slice(5)}}); } };`,
  resolveDir:process.cwd()},bundle:true,format:'esm',platform:'browser',write:false});
// Outbound mail is captured locally; nothing leaves this process.
const outbound=[];
const mf=new Miniflare({modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-06-13',d1Databases:['DB'],kvNamespaces:['FILES'],
  bindings:{SESSION_SECRET:'local-runtime-fixture',RESEND_API_KEY:'re_local_fixture'},
  outboundService:async request=>{outbound.push({url:request.url,body:await request.json()});return new Response('{"data":[]}',{headers:{'content-type':'application/json'}});}});
try {
  const db=await mf.getD1Database('DB');
  for(const file of readdirSync('migrations').filter(f=>f.endsWith('.sql')).sort()) {
    await db.batch(unstable_splitSqlQuery(readFileSync('migrations/'+file,'utf8')).map(sql=>db.prepare(sql)));
  }
  for(const role of ['hr_admin','hr_agent','staff']) await db.prepare('INSERT INTO users(id,payload) VALUES(?,?)').bind(role,JSON.stringify({id:role,name:role,email:role+'@example.test',role,passwordHash:hashPassword('runtime-'+role)})).run();
  const login=await mf.dispatchFetch('https://example.test/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'hr_admin@example.test',password:'runtime-hr_admin'})});
  assert.equal(login.status,200);
  const {token}=await login.json();
  const send=(method,path,body)=>mf.dispatchFetch('https://example.test/api/'+path,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  // Signing in with an already-hashed password writes nothing.
  const baselineAudits=(await db.prepare('SELECT count(*) AS n FROM audit_logs').first()).n;
  assert.equal(baselineAudits,0,'hashed sign-in is not an account change');
  const record={id:'record',staffEmail:'staff@example.test',staffName:'Staff',title:'Runtime test',duration:2,status:'Pending Verification'};
  assert.equal((await send('POST','records',record)).status,201);
  const saves=await Promise.all(['First','Second'].map(title=>send('PATCH','records/record',{patch:{title},expectedVersion:1})));
  assert.deepEqual(saves.map(r=>r.status).sort(),[200,409]);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM audit_logs').first()).n,baselineAudits+2,'D1 must audit only successful mutations');
  assert.equal((await send('PATCH','records/record',{patch:{status:'Rejected',remarks:'Please add proof'},expectedVersion:2})).status,200);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM notifications').first()).n,1);
  await db.exec("CREATE TRIGGER runtime_reject_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'test rollback'); END;");
  assert.equal((await send('PATCH','records/record',{patch:{title:'Must roll back'},expectedVersion:3})).status,500);
  assert.equal((await db.prepare('SELECT version FROM training_records WHERE id=?').bind('record').first()).version,3);
  assert.equal((await send('GET','state')).status,200);
  const attempts=await Promise.all(Array.from({length:14},()=>mf.dispatchFetch('https://example.test/api/auth/login',{
    method:'POST',headers:{'content-type':'application/json','cf-connecting-ip':'192.0.2.25'},
    body:JSON.stringify({email:'hr_admin@example.test',password:'incorrect'}),
  })));
  assert.equal(attempts.filter(r=>r.status===401).length,10);
  assert.equal(attempts.filter(r=>r.status===429).length,4);
  assert.equal((await send('POST','auth/logout',{})).status,200);
  assert.equal((await send('GET','state')).status,401);
  console.log('PASS: actual D1 concurrent login budget and server-side logout');

  await db.exec('DROP TRIGGER runtime_reject_audit;');
  const signIn=async role=>{
    const r=await mf.dispatchFetch('https://example.test/api/auth/login',{method:'POST',headers:{'content-type':'application/json','cf-connecting-ip':'192.0.2.'+role.length},body:JSON.stringify({email:role+'@example.test',password:'runtime-'+role})});
    assert.equal(r.status,200,role+' login');
    const {token:t}=await r.json();
    return (method,path,body)=>mf.dispatchFetch('https://example.test/api/'+path,{method,headers:{authorization:'Bearer '+t,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  };
  const agent=await signIn('hr_agent');
  // An agent cannot approve their own record by padding or re-casing the email.
  for (const [i,staffEmail] of [' hr_agent@example.test','hr_agent@example.test ','HR_AGENT@example.test'].entries()) {
    const own={id:'own-'+i,staffEmail,staffName:'Agent',title:'Self approval',duration:1,status:'Verified'};
    assert.equal((await agent('POST','records',own)).status,403,'single self-approval '+JSON.stringify(staffEmail));
    assert.equal((await agent('POST','records/bulk',{records:[own]})).status,403,'bulk self-approval '+JSON.stringify(staffEmail));
  }
  const padded=await agent('POST','records',{id:'padded',staffEmail:'  Staff@Example.test ',staffName:'Staff',title:'Normalized',duration:1,status:'Pending Verification'});
  assert.equal(padded.status,201);
  assert.equal((await padded.json()).record.staffEmail,'staff@example.test','saved staffEmail must be normalized');
  console.log('PASS: HR agent self-approval cannot be bypassed with email whitespace or case');

  // Mandatory-course email: recipients and content come only from the stored course.
  await db.prepare('INSERT INTO users(id,payload) VALUES(?,?)').bind('gone',JSON.stringify({id:'gone',name:'Gone',email:'gone@example.test',role:'staff',isInactive:true})).run();
  const course={id:'course',title:'<a href="https://evil.example">Click</a>',date:'2026-12-01',time:'09:00',venue:'Hall\r\nBcc: x@evil.example',deadline:'2026-11-30',
    isMandatory:true,isArchived:false,assignedStaff:[{email:'staff@example.test',name:'Staff'},{email:'gone@example.test',name:'Gone'},{email:'outsider@evil.example',name:'Outsider'}]};
  await db.prepare('INSERT INTO announcements(id,payload) VALUES(?,?)').bind(course.id,JSON.stringify(course)).run();
  await db.prepare('INSERT INTO announcements(id,payload) VALUES(?,?)').bind('optional',JSON.stringify({...course,id:'optional',isMandatory:false})).run();
  const staffSend=await signIn('staff');
  assert.equal((await staffSend('POST','email/mandatory-announcement',{announcementId:'course'})).status,403);
  assert.equal((await agent('POST','email/mandatory-announcement',{recipients:[{email:'victim@example.org'}],subject:'Phish'})).status,400,'free-form recipients are rejected');
  assert.equal((await agent('POST','email/mandatory-announcement',{announcementId:'optional'})).status,400,'only mandatory courses');
  assert.equal((await agent('POST','email/mandatory-announcement',{announcementId:'missing'})).status,404);
  const logsBefore=(await db.prepare('SELECT count(*) AS n FROM audit_logs').first()).n;
  const mail=await agent('POST','email/mandatory-announcement',{announcementId:'course',recipients:[{email:'victim@example.org'}]});
  assert.equal(mail.status,200);
  assert.deepEqual(await mail.json(),{ok:true,sent:1,skipped:0});
  assert.equal(outbound.length,1);
  const [message]=outbound[0].body;
  assert.deepEqual(message.to,['staff@example.test'],'only active assigned accounts receive mail; body recipients are ignored');
  assert.ok(!message.html.includes('<a href="https://evil.example"') && message.html.includes('&lt;a href=&quot;https://evil.example&quot;&gt;'),'course fields are HTML-escaped');
  assert.ok(!/[\r\n]/.test(message.subject) && !message.text.includes('\nBcc:'),'no line injection');
  assert.equal((await db.prepare('SELECT count(*) AS n FROM audit_logs').first()).n,logsBefore+1,'each send is audited');
  console.log('PASS: mandatory email is limited to stored assigned active staff, escaped, and audited');

  // ---- Credentials: hashing, no default password, temporary passwords, shared HR password.
  const userRow=async id=>{const r=await db.prepare('SELECT payload,version FROM users WHERE id=?').bind(id).first();return {...JSON.parse(r.payload),rowVersion:r.version};};
  const rawLogin=(email,password,ip='198.51.100.1')=>mf.dispatchFetch('https://example.test/api/auth/login',{method:'POST',headers:{'content-type':'application/json','cf-connecting-ip':ip},body:JSON.stringify({email,password})});
  const withToken=t=>(method,path,body)=>mf.dispatchFetch('https://example.test/api/'+path,{method,headers:{authorization:'Bearer '+t,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const hashPattern=/^pbkdf2-sha256\$10000\$[\w-]{22}\$[\w-]{43}$/;

  // A hashed password gives a full session.
  const hashedLogin=await rawLogin('staff@example.test','runtime-staff');
  assert.equal(hashedLogin.status,200,'hashed credential verifies');
  assert.equal((await hashedLogin.json()).mustChangePassword,false);
  assert.equal((await rawLogin('staff@example.test','runtime-stafF')).status,401);

  // A plaintext password still signs in, is hashed at once (without bumping the
  // edit version), and the account must choose a new password before using the app.
  await db.prepare('INSERT INTO users(id,payload) VALUES(?,?)').bind('plain',JSON.stringify({id:'plain',name:'Plain',email:'plain@example.test',role:'staff',password:'plain-pass-1'})).run();
  const plainLogin=await rawLogin('plain@example.test','plain-pass-1','198.51.100.10');
  assert.equal(plainLogin.status,200,'plaintext password still signs in');
  const plainBody=await plainLogin.json();
  assert.equal(plainBody.mustChangePassword,true,'plaintext password forces a change');
  assert.equal(plainBody.user.mustChangePassword,true);
  let plain=await userRow('plain');
  assert.equal(plain.password,undefined,'plaintext removed after sign-in');
  assert.match(plain.passwordHash,hashPattern);
  assert.equal(plain.mustChangePassword,true,'the requirement is stored on the account');
  assert.equal(plain.rowVersion,1,'storage upgrade must not cause edit conflicts');
  assert.equal((await withToken(plainBody.token)('GET','state')).status,401,'plaintext-password session cannot use the app');
  const plainAgain=await rawLogin('plain@example.test','plain-pass-1','198.51.100.10');
  assert.equal(plainAgain.status,200);
  const plainAgainBody=await plainAgain.json();
  assert.equal(plainAgainBody.mustChangePassword,true,'signing out and in again does not skip the change');
  assert.equal((await withToken(plainAgainBody.token)('POST','auth/password',{currentPassword:'plain-pass-1',newPassword:'Plain-Own-Pass-1'})).status,200);
  const plainOwn=await rawLogin('plain@example.test','Plain-Own-Pass-1','198.51.100.10');
  assert.equal(plainOwn.status,200);
  const plainOwnBody=await plainOwn.json();
  assert.equal(plainOwnBody.mustChangePassword,false);
  assert.equal((await withToken(plainOwnBody.token)('GET','state')).status,200);
  plain=await userRow('plain');
  assert.equal(plain.mustChangePassword,undefined);
  assert.equal(plain.password,undefined);

  // Plaintext left beside a hash (older password-change handler): the hash is
  // the password; the plaintext is removed and a change is required.
  const strayHash=hashPassword('stray-old-pass');
  await db.prepare('INSERT INTO users(id,payload) VALUES(?,?)').bind('stray',JSON.stringify({id:'stray',name:'Stray',email:'stray@example.test',role:'staff',passwordHash:strayHash,password:'stray-new-plain'})).run();
  const strayLogin=await rawLogin('stray@example.test','stray-old-pass','198.51.100.11');
  assert.equal(strayLogin.status,200);
  assert.equal((await strayLogin.json()).mustChangePassword,true);
  const stray=await userRow('stray');
  assert.equal(stray.password,undefined,'stray plaintext removed');
  assert.equal(stray.passwordHash,strayHash);
  assert.equal(stray.mustChangePassword,true);

  // Concurrent first sign-ins to a legacy account both succeed (one upgrades, the other accepts the new hash).
  await db.prepare('INSERT INTO users(id,payload) VALUES(?,?)').bind('race',JSON.stringify({id:'race',name:'Race',email:'race@example.test',role:'staff',password:'race-plain-1'})).run();
  const raced=await Promise.all([1,2,3].map(i=>rawLogin('race@example.test','race-plain-1','198.51.100.'+(20+i))));
  assert.deepEqual(raced.map(r=>r.status),[200,200,200],'concurrent legacy sign-ins all succeed');
  for (const r of raced) assert.equal((await r.json()).mustChangePassword,true,'every concurrent plaintext sign-in must change the password');
  assert.match((await userRow('race')).passwordHash,hashPattern);

  // Accounts with no saved password keep signing in with the legacy default
  // (as before hashing), but that session may only choose a real password.
  await db.prepare('INSERT INTO users(id,payload) VALUES(?,?)').bind('nopw',JSON.stringify({id:'nopw',name:'No Password',email:'nopw@example.test',role:'staff'})).run();
  for (const password of ['','x','staff1234','Staff123']) assert.notEqual((await rawLogin('nopw@example.test',password,'198.51.100.7')).status,200,'only the exact default: '+JSON.stringify(password));
  const defaultLogin=await rawLogin('nopw@example.test','staff123','198.51.100.7');
  assert.equal(defaultLogin.status,200,'account with no password still signs in with staff123');
  const defaultBody=await defaultLogin.json();
  assert.equal(defaultBody.mustChangePassword,true);
  assert.equal(defaultBody.user.mustChangePassword,true);
  assert.equal((await withToken(defaultBody.token)('GET','state')).status,401,'default-password session cannot use the app');
  assert.equal((await userRow('nopw')).mustChangePassword,undefined,'signing in with the default writes nothing to the account');
  // A blank saved password behaved like no password before hashing; it still does.
  await db.prepare('INSERT INTO users(id,payload) VALUES(?,?)').bind('blankpw',JSON.stringify({id:'blankpw',name:'Blank',email:'blankpw@example.test',role:'staff',password:''})).run();
  const blankLogin=await rawLogin('blankpw@example.test','staff123','198.51.100.9');
  assert.equal(blankLogin.status,200);
  const blankSession=withToken((await blankLogin.json()).token);
  assert.equal((await blankSession('POST','auth/password',{currentPassword:'wrong-default',newPassword:'Blank-Own-Pass-1'})).status,403);
  assert.equal((await blankSession('POST','auth/password',{currentPassword:'staff123',newPassword:'staff123'})).status,400,'cannot keep the default');
  assert.equal((await blankSession('POST','auth/password',{currentPassword:'staff123',newPassword:'Blank-Own-Pass-1'})).status,200);
  assert.equal((await rawLogin('blankpw@example.test','staff123','198.51.100.9')).status,401,'default stops working once a password is chosen');
  const blankOwn=await rawLogin('blankpw@example.test','Blank-Own-Pass-1','198.51.100.9');
  assert.equal(blankOwn.status,200);
  const blankOwnBody=await blankOwn.json();
  assert.equal(blankOwnBody.mustChangePassword,false);
  assert.equal((await withToken(blankOwnBody.token)('GET','state')).status,200);
  assert.match((await userRow('blankpw')).passwordHash,hashPattern);

  // Shared HR password: hashed on first use, still accepted for HR, never for staff.
  await db.prepare("INSERT INTO app_settings(key,value) VALUES('admin_password','runtime-control-pass') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run();
  assert.equal((await rawLogin('hr_agent@example.test','runtime-control-pass','198.51.100.2')).status,200);
  const control=(await db.prepare("SELECT value FROM app_settings WHERE key='admin_password'").first()).value;
  assert.match(control,hashPattern,'shared HR password stored hashed after first use');
  assert.equal((await rawLogin('hr_agent@example.test','runtime-control-pass','198.51.100.2')).status,200);
  assert.equal((await rawLogin('staff@example.test','runtime-control-pass','198.51.100.2')).status,401,'staff cannot use the shared HR password');
  // An HR account with no password of its own: staff123 gives a password-change
  // session only, and does not stop the shared HR password from working.
  await db.prepare('INSERT INTO users(id,payload) VALUES(?,?)').bind('hrnopw',JSON.stringify({id:'hrnopw',name:'HR No Password',email:'hrnopw@example.test',role:'hr_agent'})).run();
  const hrDefault=await rawLogin('hrnopw@example.test','staff123','198.51.100.8');
  assert.equal(hrDefault.status,200);
  assert.equal((await hrDefault.json()).mustChangePassword,true);
  const hrShared=await rawLogin('hrnopw@example.test','runtime-control-pass','198.51.100.8');
  assert.equal(hrShared.status,200);
  const hrSharedBody=await hrShared.json();
  assert.equal(hrSharedBody.mustChangePassword,false);
  assert.equal((await withToken(hrSharedBody.token)('GET','state')).status,200,'shared HR password still gives a full session');

  // Admin-set passwords are hashed, temporary, and only allow a password change.
  await db.prepare('INSERT INTO users(id,payload) VALUES(?,?)').bind('admin2',JSON.stringify({id:'admin2',name:'Admin Two',email:'admin2@example.test',role:'hr_admin',passwordHash:hashPassword('runtime-admin2')})).run();
  const adminLogin=await rawLogin('admin2@example.test','runtime-admin2','198.51.100.3');
  assert.equal(adminLogin.status,200);
  const admin2=withToken((await adminLogin.json()).token);
  assert.equal((await admin2('POST','users',{id:'temp',name:'Temp',chineseName:'临',email:'temp@example.test',role:'staff',password:'short'})).status,400,'temporary password policy');
  assert.equal((await admin2('POST','users',{id:'temp',name:'Temp',chineseName:'临',email:'temp@example.test',role:'staff',password:'staff123'})).status,400,'staff123 is refused');
  const created=await admin2('POST','users',{id:'temp',name:'Temp',chineseName:'临',email:'temp@example.test',role:'staff',password:'Temp-Pass-2026',passwordHash:'pbkdf2-sha256$1$AAAA$AAAA',mustChangePassword:false});
  assert.equal(created.status,201);
  assert.ok(!JSON.stringify(await created.json()).includes('pbkdf2'),'hashes never reach the browser');
  let temp=await userRow('temp');
  assert.equal(temp.password,undefined);
  assert.match(temp.passwordHash,hashPattern,'client-supplied passwordHash is ignored');
  assert.equal(temp.mustChangePassword,true,'client cannot clear mustChangePassword');
  const tempLogin=await rawLogin('temp@example.test','Temp-Pass-2026','198.51.100.4');
  assert.equal(tempLogin.status,200);
  const tempBody=await tempLogin.json();
  assert.equal(tempBody.mustChangePassword,true);
  const tempSession=withToken(tempBody.token);
  assert.equal((await tempSession('GET','state')).status,401,'temporary-password session cannot use the app');
  assert.equal((await tempSession('POST','records',{id:'r-temp',staffEmail:'temp@example.test',staffName:'Temp',title:'x',duration:1,status:'Pending Verification'})).status,401);
  assert.equal((await tempSession('POST','auth/password',{currentPassword:'wrong-password',newPassword:'My-Own-Pass-1'})).status,403);
  assert.equal((await tempSession('POST','auth/password',{currentPassword:'Temp-Pass-2026',newPassword:'short'})).status,400);
  assert.equal((await tempSession('POST','auth/password',{currentPassword:'Temp-Pass-2026',newPassword:'Temp-Pass-2026'})).status,400);
  assert.equal((await tempSession('POST','auth/password',{currentPassword:'Temp-Pass-2026',newPassword:'My-Own-Pass-1'})).status,200);
  assert.equal((await tempSession('POST','auth/password',{currentPassword:'My-Own-Pass-1',newPassword:'Another-Pass-2'})).status,401,'old session revoked after change');
  temp=await userRow('temp');
  assert.equal(temp.mustChangePassword,undefined);
  assert.equal((await rawLogin('temp@example.test','Temp-Pass-2026','198.51.100.4')).status,401,'temporary password no longer works');
  const ownLogin=await rawLogin('temp@example.test','My-Own-Pass-1','198.51.100.4');
  assert.equal(ownLogin.status,200);
  const ownBody=await ownLogin.json();
  assert.equal(ownBody.mustChangePassword,false);
  assert.equal((await withToken(ownBody.token)('GET','state')).status,200);
  // Admin edits can neither smuggle a hash nor clear the flag; a reset makes it temporary again.
  assert.equal((await admin2('PATCH','users/temp',{expectedVersion:temp.rowVersion,patch:{passwordHash:'pbkdf2-sha256$1$AAAA$AAAA',mustChangePassword:true,name:'Temp Renamed'}})).status,200);
  temp=await userRow('temp');
  assert.equal(temp.mustChangePassword,undefined,'mustChangePassword is server-controlled');
  assert.notEqual(temp.passwordHash,'pbkdf2-sha256$1$AAAA$AAAA');
  assert.equal((await admin2('PATCH','users/temp',{expectedVersion:temp.rowVersion,patch:{password:'Reset-Pass-2026'}})).status,200);
  assert.equal((await withToken(ownBody.token)('GET','state')).status,401,'reset revokes sessions');
  assert.equal((await userRow('temp')).mustChangePassword,true,'reset password is temporary');

  // Changing the shared HR password stores a hash.
  assert.equal((await admin2('POST','auth/admin-password',{currentPassword:'runtime-control-pass',newPassword:'short'})).status,400);
  assert.equal((await admin2('POST','auth/admin-password',{currentPassword:'runtime-control-pass',newPassword:'New-Control-2026'})).status,200);
  assert.match((await db.prepare("SELECT value FROM app_settings WHERE key='admin_password'").first()).value,hashPattern);
  assert.equal((await rawLogin('hr_agent@example.test','New-Control-2026','198.51.100.5')).status,200);
  console.log('PASS: passwords hashed; plaintext, unset and temporary passwords force a change; shared HR password hashed');

  // Operator script: hashes it writes are accepted by the Workers verifier.
  await db.prepare('INSERT INTO users(id,payload) VALUES(?,?)').bind('legacy',JSON.stringify({id:'legacy',name:'Legacy',email:'legacy@example.test',role:'staff',password:'legacy-plain-1'})).run();
  await db.prepare('INSERT INTO users(id,payload) VALUES(?,?)').bind('stray2',JSON.stringify({id:'stray2',name:'Stray Two',email:'stray2@example.test',role:'staff',passwordHash:hashPassword('stray2-old-pass'),password:'stray2-plain'})).run();
  await db.prepare("UPDATE app_settings SET value='legacy-control-1' WHERE key='admin_password'").run();
  const {buildUpgradeSql}=await import('../scripts/hash-legacy-passwords.mjs');
  const plan=buildUpgradeSql((await db.prepare('SELECT id,version,payload FROM users').all()).results,await db.prepare("SELECT value,updated_at FROM app_settings WHERE key='admin_password'").first());
  assert.deepEqual([...plan.upgraded].sort(),['legacy@example.test','stray2@example.test']);
  assert.ok(plan.controlUpgraded);
  assert.ok(plan.withoutPassword.includes('nopw@example.test'));
  assert.ok(!plan.sql.includes('legacy-plain-1') && !plan.sql.includes('legacy-control-1') && !plan.sql.includes('stray2-plain'),'generated SQL never contains plaintext');
  await db.batch(unstable_splitSqlQuery(plan.sql).map(sql=>db.prepare(sql)));
  const legacy=await userRow('legacy');
  assert.equal(legacy.password,undefined);
  assert.match(legacy.passwordHash,hashPattern);
  assert.equal(legacy.mustChangePassword,true,'script-hashed plaintext accounts must choose a new password');
  const legacyLogin=await rawLogin('legacy@example.test','legacy-plain-1','198.51.100.6');
  assert.equal(legacyLogin.status,200);
  assert.equal((await legacyLogin.json()).mustChangePassword,true);
  const stray2=await userRow('stray2');
  assert.equal(stray2.password,undefined,'script removes plaintext left beside a hash');
  assert.equal(stray2.mustChangePassword,true);
  assert.equal((await rawLogin('hr_agent@example.test','legacy-control-1','198.51.100.6')).status,200);
  assert.equal(buildUpgradeSql((await db.prepare('SELECT id,version,payload FROM users').all()).results,await db.prepare("SELECT value,updated_at FROM app_settings WHERE key='admin_password'").first()).sql,'','second run has nothing to hash');
  console.log('PASS: operator hashing script output is compatible with the Workers verifier');
  console.log('PASS: actual local Workers/D1 migration, login compatibility, atomic CAS, audit, notification, and rollback checks');
} finally { await mf.dispose(); }
