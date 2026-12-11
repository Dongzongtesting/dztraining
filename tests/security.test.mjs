import assert from 'node:assert/strict';
import test from 'node:test';
import { api, fixture, fixtureHashes } from './helpers/readiness-fixture.mjs';

const insert = (f, table, item) => f.db.prepare(`INSERT INTO ${table}(id,payload,version) VALUES(?,?,1)`).run(item.id, JSON.stringify(item));
const read = (f, table, id) => {
  const row = f.db.prepare(`SELECT payload,version FROM ${table} WHERE id=?`).get(id);
  return row && { ...JSON.parse(row.payload), version: row.version };
};
const record = (id, email = 'staff@example.test') => ({ id, staffEmail: email, staffName: 'Staff', department: 'Test', title: 'Training', duration: 2, date: '2026-11-10', status: 'Pending Verification' });
const call = async (f, method, path, body, role = 'hr_admin') => api.onRequest({ request: await f.request(method, path, body, role), env: f.env, params: { path } });

test('staff state contains only their own private data and no audit history', async t => {
  const f = fixture(t);
  insert(f, 'training_records', record('mine'));
  insert(f, 'training_records', record('other', 'someone@example.test'));
  insert(f, 'audit_logs', { id: 'legacy', actorEmail: 'someone@example.test' });
  insert(f, 'notifications', { id: 'mine', userEmail: 'staff@example.test' });
  insert(f, 'notifications', { id: 'other', userEmail: 'someone@example.test' });
  insert(f, 'announcements', { id: 'course', title: 'Public course', registeredStaff: [{email:'staff@example.test'}, {email:'someone@example.test'}], assignedStaff: [{email:'someone@example.test'}], evaluationRecipientEmails:['someone@example.test'] });
  const result = await call(f, 'GET', 'state', undefined, 'staff');
  assert.equal(result.status, 200);
  const state = await result.json();
  assert.deepEqual(state.users.map(u => u.id), ['staff']);
  assert.deepEqual(state.records.map(r => r.id), ['mine']);
  assert.deepEqual(state.notifications.map(n => n.id), ['mine']);
  assert.deepEqual(state.logs, []);
  assert.doesNotMatch(JSON.stringify(state), /someone@example.test/);
  assert.equal(state.announcements[0].registrationCount, 2);
});

test('no role can forge or erase audit events or replace sensitive collections', async t => {
  const f = fixture(t);
  for (const role of ['staff', 'hr_agent', 'hr_admin']) {
    for (const collection of ['logs', 'notifications', 'users', 'records', 'announcements', 'evaluationResponses']) {
      const result = await call(f, 'PUT', 'state/' + collection, [], role);
      assert.ok([400,403,405].includes(result.status), `${role} must not replace ${collection}: ${result.status}`);
    }
  }
});

test('record create cannot overwrite another record and staff cannot self-approve', async t => {
  const f = fixture(t);
  insert(f, 'training_records', record('existing', 'other@example.test'));
  const collision = await call(f, 'POST', 'records', record('existing'), 'staff');
  assert.equal(collision.status, 409);
  assert.equal(read(f,'training_records','existing').staffEmail,'other@example.test');
  const approval = await call(f, 'POST', 'records', {...record('new'), status:'Verified'}, 'staff');
  assert.equal(approval.status,403);
  assert.equal(read(f,'training_records','new'),undefined);
});

test('staff cannot change record ownership, HR remarks, approval, or delete reviewed history', async t => {
  const f = fixture(t);
  insert(f,'training_records',record('mine'));
  for (const patch of [{staffEmail:'other@example.test'}, {remarks:'Forged review'}, {status:'Verified'}]) {
    const response = await call(f,'PATCH','records/mine',{patch,expectedVersion:1},'staff');
    assert.equal(response.status,403);
  }
  f.db.prepare("UPDATE training_records SET payload=json_set(payload,'$.status','Verified') WHERE id='mine'").run();
  assert.equal((await call(f,'DELETE','records/mine',{expectedVersion:1},'staff')).status,403);
  assert.equal(read(f,'training_records','mine').version,1);
});

test('versions are mandatory and stale/concurrent saves cannot overwrite a confirmed save', async t => {
  const f = fixture(t);
  insert(f,'training_records',record('mine'));
  assert.equal((await call(f,'PATCH','records/mine',{patch:{title:'No version'}})).status,428);
  const results = await Promise.all(['A','B'].map(title => call(f,'PATCH','records/mine',{patch:{title},expectedVersion:1})));
  assert.deepEqual(results.map(r => r.status).sort(),[200,409]);
  assert.equal(read(f,'training_records','mine').version,2);
  const logs = f.db.prepare('SELECT payload FROM audit_logs').all().map(r=>JSON.parse(r.payload));
  assert.equal(logs.length,1);
  assert.equal(logs[0].actorEmail,'hr_admin@example.test');
  assert.equal(logs[0].source,'server');
});

test('audit insert failure rolls back the business change', async t => {
  const f = fixture(t);
  insert(f,'training_records',record('mine'));
  f.db.exec("CREATE TRIGGER reject_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END");
  const response = await call(f,'PATCH','records/mine',{patch:{title:'Must roll back'},expectedVersion:1});
  assert.equal(response.status,500);
  assert.equal(read(f,'training_records','mine').title,'Training');
  assert.equal(read(f,'training_records','mine').version,1);
  assert.doesNotMatch(await response.text(),/fixture audit failure/);
});

test('agent may toggle staff status but cannot delete or escalate accounts; admin cannot remove itself', async t => {
  const f = fixture(t);
  assert.equal((await call(f,'PATCH','users/staff',{patch:{role:'hr_admin'},expectedVersion:1},'hr_agent')).status,403);
  assert.equal((await call(f,'DELETE','users/staff',{expectedVersion:1},'hr_agent')).status,403);
  assert.equal((await call(f,'DELETE','users/hr_admin',{expectedVersion:1})).status,400);
  assert.equal((await call(f,'PATCH','users/hr_admin',{patch:{role:'staff'},expectedVersion:1})).status,400);
});

test('staff cannot download another person’s attachment, including legacy files', async t => {
  const f = fixture(t);
  insert(f,'training_records',{...record('other','someone@example.test'),storageKey:'legacy/certificate.pdf'});
  await f.env.FILES.put('legacy/certificate.pdf',new TextEncoder().encode('%PDF-1.7').buffer,{metadata:{contentType:'application/pdf',originalName:'certificate.pdf'}});
  assert.equal((await call(f,'GET','files/legacy/certificate.pdf',undefined,'staff')).status,403);
  const hr = await call(f,'GET','files/legacy/certificate.pdf');
  assert.equal(hr.status,200);
  assert.equal(hr.headers.get('x-content-type-options'),'nosniff');
  assert.equal(hr.headers.get('cache-control'),'no-store');
});

test('settings require a version and department rename cascades atomically without touching credentials', async t => {
  const f=fixture(t);
  insert(f,'departments',{id:'Test',name:'Test'});
  insert(f,'training_records',record('mine'));
  assert.equal((await call(f,'PUT','state/departments',{value:['Renamed'],expectedVersion:1,rename:{from:'Test',to:'Renamed'}})).status,200);
  assert.equal(read(f,'users','staff').department,'Renamed');
  assert.equal(read(f,'users','staff').passwordHash,fixtureHashes.staff);
  assert.equal(read(f,'users','staff').version,2);
  assert.equal(read(f,'training_records','mine').department,'Renamed');
  assert.equal((await call(f,'PUT','state/departments',{value:[],expectedVersion:1})).status,409);
  assert.equal((await call(f,'PUT','state/departments',{value:[],expectedVersion:2})).status,409,'cannot delete an in-use department');
  assert.equal((await call(f,'PUT','state/pointRule',{value:{hoursPerPoint:0,maxPointsPerYear:20},expectedVersion:1})).status,400);
  assert.equal((await call(f,'PUT','state/pointRule',{value:{hoursPerPoint:2,maxPointsPerYear:20},expectedVersion:1})).status,200);
  const state=await (await call(f,'GET','state')).json();
  assert.deepEqual(state.departments,['Renamed']);
  assert.deepEqual(state.pointRule,{hoursPerPoint:2,maxPointsPerYear:20});
  assert.equal(state.collectionVersions.departments,2);
});

test('audit events are immutable and contain no client-supplied actor identity or passwords', async t=>{
  const f=fixture(t);
  assert.equal((await call(f,'PATCH','users/staff',{patch:{isInactive:true},expectedVersion:1,actorEmail:'forged@example.test'})).status,200);
  const logs=f.db.prepare('SELECT payload FROM audit_logs').all();
  assert.equal(logs.length,1);
  assert.doesNotMatch(logs[0].payload,/fixture-staff|forged@example.test/);
  assert.equal(JSON.parse(logs[0].payload).actorEmail,'hr_admin@example.test');
  assert.throws(()=>f.db.exec('DELETE FROM audit_logs'),/append-only/);
  assert.throws(()=>f.db.exec("UPDATE audit_logs SET payload='{}'"),/append-only/);
});

test('duplicate account creation never replaces users or duplicates email identities', async t=>{
  const f=fixture(t);
  const user={id:'staff',email:'staff@example.test',name:'Replacement',role:'hr_admin',password:'not-written'};
  assert.equal((await call(f,'POST','users',user)).status,409);
  assert.equal((await call(f,'POST','users',{...user,id:'different-id'})).status,409);
  assert.equal(read(f,'users','staff').role,'staff');
  assert.equal(read(f,'users','staff').passwordHash,fixtureHashes.staff);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM audit_logs').get().n,0);
});

test('bulk records are all-or-nothing, and the agent cannot self-approve', async t=>{
  const f=fixture(t);
  assert.equal((await call(f,'POST','records/bulk',{records:[record('one'),record('two')]})).status,201);
  assert.equal((await call(f,'POST','records/bulk',{records:[record('one'),record('three')]})).status,409);
  assert.equal(read(f,'training_records','three'),undefined);
  assert.equal((await call(f,'POST','records/bulk',{records:[{...record('self','hr_agent@example.test'),status:'Verified'}]},'hr_agent')).status,403);
});

test('registration actions retain other participants and never return their identities', async t=>{
  const f=fixture(t);
  insert(f,'announcements',{id:'course',title:'Course',deadline:'2099-01-01',capacityLimit:2,registeredStaff:[{email:'other@example.test',name:'Other'}]});
  const saved=await call(f,'PATCH','announcements/course',{action:'register',register:true,expectedVersion:1},'staff');
  assert.equal(saved.status,200);
  assert.doesNotMatch(await saved.text(),/other@example.test/);
  assert.equal(read(f,'announcements','course').registeredStaff.length,2);
  assert.equal((await call(f,'PATCH','announcements/course',{patch:{title:'Forged'},expectedVersion:2},'staff')).status,403);
  assert.equal((await call(f,'PATCH','announcements/course',{action:'register',register:false,expectedVersion:2},'staff')).status,200);
  assert.deepEqual(read(f,'announcements','course').registeredStaff.map(s=>s.email),['other@example.test']);
  insert(f,'announcements',{id:'full',title:'Full',deadline:'2099-01-01',capacityLimit:1,registeredStaff:[{email:'other@example.test'}]});
  assert.equal((await call(f,'PATCH','announcements/full',{action:'register',register:true,expectedVersion:1},'staff')).status,409);
});

test('mandatory response is own-assignment-only; evaluation requires distribution and validates answers',async t=>{
  const f=fixture(t);
  const template={id:'template',title:'Evaluation',questions:[{id:'score',prompt:'Score',type:'rating'}]};
  assert.equal((await call(f,'PUT','state/evaluationTemplates',{value:[template],expectedVersion:1})).status,200);
  insert(f,'announcements',{id:'course',title:'Course',isMandatory:true,evaluationTemplateId:'template',assignedStaff:[{email:'staff@example.test',status:'Assigned'},{email:'other@example.test',status:'Accepted'}]});
  const response={id:'response',announcementId:'course',templateId:'template',staffEmail:'staff@example.test',answers:{score:5}};
  assert.equal((await call(f,'POST','evaluation-responses',response,'staff')).status,403);
  assert.equal((await call(f,'PATCH','announcements/course',{action:'respond',status:'Rejected',reason:'',expectedVersion:1},'staff')).status,400);
  assert.equal((await call(f,'PATCH','announcements/course',{action:'respond',status:'Accepted',expectedVersion:1},'staff')).status,200);
  assert.equal(read(f,'announcements','course').assignedStaff[1].status,'Accepted');
  assert.equal((await call(f,'PATCH','announcements/course',{action:'push-evaluation',expectedVersion:2},'hr_agent')).status,200);
  assert.deepEqual(read(f,'announcements','course').evaluationRecipientEmails,['staff@example.test'],'only active registered accounts receive evaluation');
  assert.equal((await call(f,'POST','evaluation-responses',{...response,answers:{score:6}},'staff')).status,400);
  assert.equal((await call(f,'POST','evaluation-responses',response,'staff')).status,201);
  assert.equal((await call(f,'POST','evaluation-responses',{...response,id:'duplicate'},'staff')).status,409);
  assert.equal((await call(f,'PUT','state/evaluationTemplates',{value:[],expectedVersion:2})).status,409,'used templates cannot be deleted');
});

test('notification read and clear affect only the authenticated account',async t=>{
  const f=fixture(t);
  for(const [id,email] of [['mine','staff@example.test'],['other','other@example.test']]) insert(f,'notifications',{id,userEmail:email,isRead:false});
  assert.equal((await call(f,'POST','notifications/read',undefined,'staff')).status,200);
  assert.equal(read(f,'notifications','mine').isRead,true);
  assert.equal(read(f,'notifications','other').isRead,false);
  assert.equal((await call(f,'POST','notifications/clear',undefined,'staff')).status,200);
  assert.equal(read(f,'notifications','mine'),undefined);
  assert.ok(read(f,'notifications','other'));
});

test('file ownership cannot be acquired by forging a training-record link',async t=>{
  const f=fixture(t);
  insert(f,'training_records',{...record('other','other@example.test'),storageKey:'legacy/file.pdf'});
  for(const patch of [{storageKey:'legacy/file.pdf'},{fileData:'/api/files/legacy/file.pdf'},{storageUrl:'/api/files/legacy/file.pdf'}]) {
    assert.equal((await call(f,'POST','records',{...record('forged'),...patch},'staff')).status,403);
  }
});

test('uploads validate bytes, save ownership, and remove an object if the database transaction fails',async t=>{
  const f=fixture(t);
  const upload=async(value,type='application/pdf')=>{
    const base=await f.request('POST','files',undefined,'staff');
    const headers=new Headers(base.headers);headers.set('content-type',type);headers.set('x-file-name','proof.pdf');
    return api.onRequest({request:new Request(base.url,{method:'POST',headers,body:value}),env:f.env,params:{path:'files'}});
  };
  assert.equal((await upload('<script>bad</script>')).status,415);
  assert.equal((await upload('html','text/html')).status,415);
  const result=await upload('%PDF-1.7\nfixture');
  assert.equal(result.status,201);
  const {key}=await result.json();
  assert.equal(f.db.prepare('SELECT owner_email FROM file_assets WHERE id=?').get(key).owner_email,'staff@example.test');
  assert.equal((await call(f,'GET','files/'+key,undefined,'staff')).status,200);
  f.db.exec("CREATE TRIGGER reject_upload_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'fixture'); END");
  assert.equal((await upload('%PDF-1.7\nsecond')).status,500);
  assert.equal(f.files.size,1,'failed ownership/audit transaction must not leave an untracked new file');
});

test('HTTP boundary rejects oversized/cross-origin writes and hides internal errors',async t=>{
  const f=fixture(t);
  const base=await f.request('POST','records',record('cross'));
  const headers=new Headers(base.headers);headers.set('origin','https://untrusted.example');
  assert.equal((await api.onRequest({request:new Request(base,{headers}),env:f.env,params:{path:'records'}})).status,403);
  const huge=await f.request('POST','records',{...record('huge'),description:'x'.repeat(1024*1024)});
  assert.equal((await api.onRequest({request:huge,env:f.env,params:{path:'records'}})).status,413);
});

test('maintenance mode blocks mutations without losing existing data',async t=>{
  const f=fixture(t);f.env.READ_ONLY_MODE='true';
  assert.equal((await call(f,'POST','records',record('new'))).status,503);
  assert.equal((await call(f,'GET','state')).status,200);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM training_records').get().n,0);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM audit_logs').get().n,0);
});

test('categories and skills persist centrally, reject stale revisions, and remain admin-only',async t=>{
  const f=fixture(t);
  for(const name of ['categories','skillAreas']) {
    const value=[{id:'new',nameEn:'New label',nameZh:'新标签'}];
    assert.equal((await call(f,'PUT','state/'+name,{value,expectedVersion:1},'hr_agent')).status,403);
    assert.equal((await call(f,'PUT','state/'+name,{value,expectedVersion:1})).status,200);
    assert.equal((await call(f,'PUT','state/'+name,{value,expectedVersion:1})).status,409);
    assert.deepEqual((await (await call(f,'GET','state',undefined,'staff')).json())[name],value);
  }
});

test('concurrent cross-admin deletions cannot remove the last administrator',async t=>{
  const f=fixture(t);
  insert(f,'users',{id:'second',name:'Second',role:'hr_admin',email:'second@example.test'});
  const token=await api.signSession(f.env,{email:'second@example.test',role:'hr_admin',exp:Date.now()+60000});
  const secondRequest=await f.request('DELETE','users/hr_admin',{expectedVersion:1},'hr_admin',token);
  const responses=await Promise.all([
    call(f,'DELETE','users/second',{expectedVersion:1}),
    api.onRequest({request:secondRequest,env:f.env,params:{path:'users/hr_admin'}}),
  ]);
  assert.equal(responses.filter(r=>r.status===200).length,1);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM users WHERE json_extract(payload,'$.role')='hr_admin'").get().n,1);
});

test('three supporting documents persist; a fourth or another staff file is rejected', async t => {
  const f=fixture(t);
  const attachments=[1,2,3].map(i=>({fileName:i+'.pdf',storageUrl:'/api/files/doc'+i,storageKey:'doc'+i}));
  for (const item of attachments) {
    f.db.prepare('INSERT INTO file_assets(id,owner_email,content_type,size) VALUES(?,?,?,?)')
      .run(item.storageKey,'staff@example.test','application/pdf',10);
  }
  const created=await call(f,'POST','records',{...record('three'),attachments},'staff');
  assert.equal(created.status,201,await created.clone().text());
  assert.deepEqual((await created.json()).record.attachments,attachments);
  assert.equal((await call(f,'PATCH','records/three',{expectedVersion:1,patch:{attachments:[...attachments,attachments[0]]}},'staff')).status,400);
  assert.equal((await call(f,'POST','records',{...record('four'),attachments:[...attachments,attachments[0]]},'staff')).status,400);
  f.db.prepare('INSERT INTO file_assets(id,owner_email,content_type,size) VALUES(?,?,?,?)')
    .run('private','other@example.test','application/pdf',10);
  assert.equal((await call(f,'PATCH','records/three',{expectedVersion:1,patch:{attachments:[...attachments.slice(0,2),{fileName:'private.pdf',storageUrl:'/api/files/private'}]}},'staff')).status,403);
  const edited=await call(f,'PATCH','records/three',{expectedVersion:1,patch:{attachments:attachments.slice(1)}},'staff');
  assert.equal(edited.status,200);
  assert.deepEqual((await edited.json()).record.attachments,attachments.slice(1));
});
