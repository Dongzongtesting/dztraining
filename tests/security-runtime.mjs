import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';

// Exercise the actual Workers runtime and D1 batch implementation, not only the
// SQLite adapter. All bindings are temporary local stores, with synthetic data.
const bundled=await build({stdin:{contents:`import {onRequest} from './functions/api/[[path]].ts';
export default { fetch(request,env) { return onRequest({request,env,params:{path:new URL(request.url).pathname.slice(5)}}); } };`,
  resolveDir:process.cwd()},bundle:true,format:'esm',platform:'browser',write:false});
const mf=new Miniflare({modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-06-13',d1Databases:['DB'],kvNamespaces:['FILES'],bindings:{SESSION_SECRET:'local-runtime-fixture'}});
try {
  const db=await mf.getD1Database('DB');
  for(const file of readdirSync('migrations').filter(f=>f.endsWith('.sql')).sort()) {
    await db.batch(unstable_splitSqlQuery(readFileSync('migrations/'+file,'utf8')).map(sql=>db.prepare(sql)));
  }
  for(const role of ['hr_admin','hr_agent','staff']) await db.prepare('INSERT INTO users(id,payload) VALUES(?,?)').bind(role,JSON.stringify({id:role,name:role,email:role+'@example.test',role,password:'runtime-'+role})).run();
  const login=await mf.dispatchFetch('https://example.test/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'hr_admin@example.test',password:'runtime-hr_admin'})});
  assert.equal(login.status,200);
  const {token}=await login.json();
  const send=(method,path,body)=>mf.dispatchFetch('https://example.test/api/'+path,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const record={id:'record',staffEmail:'staff@example.test',staffName:'Staff',title:'Runtime test',duration:2,status:'Pending Verification'};
  assert.equal((await send('POST','records',record)).status,201);
  const saves=await Promise.all(['First','Second'].map(title=>send('PATCH','records/record',{patch:{title},expectedVersion:1})));
  assert.deepEqual(saves.map(r=>r.status).sort(),[200,409]);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM audit_logs').first()).n,2,'D1 must audit only successful mutations');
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
  console.log('PASS: actual local Workers/D1 migration, login compatibility, atomic CAS, audit, notification, and rollback checks');
} finally { await mf.dispose(); }
