import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { api,fixture } from './helpers/readiness-fixture.mjs';

const base=process.env.TEST_BASE_URL || 'http://127.0.0.1:4173';
assert.ok(['localhost','127.0.0.1'].includes(new URL(base).hostname));
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const cleanups=[];
const f=fixture({after:callback=>cleanups.push(callback)});
const policy={id:'policy',titleEn:'Existing Policy',titleZh:'现有政策',contentEn:'Existing content',contentZh:'现有条款'};
f.db.prepare('INSERT INTO policies(id,payload) VALUES(?,?)').run(policy.id,JSON.stringify(policy));
let browser,server;
let failPath='',delayPath='',release,started,signal;
const errors=[],dialogs=[];
const submittedRecordIds=[];
const newPage=async role=>{
  const page=await browser.newPage({viewport:{width:1440,height:1100}});
  page.setDefaultTimeout(45000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',async dialog=>{dialogs.push(dialog.message());await dialog.dismiss();});
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(base).origin?route.fallback():route.abort());
  await page.route('**/api/**',async route=>{
    const incoming=route.request();
    const path=new URL(incoming.url()).pathname.slice(5);
    if(incoming.method()==='POST' && path==='records') submittedRecordIds.push(incoming.postDataJSON().id);
    if(incoming.method()!=='GET' && path===failPath) {failPath='';return route.fulfill({status:503,json:{error:'Synthetic save failure'}});}
    if(incoming.method()!=='GET' && path===delayPath) {signal();await new Promise(resolve=>{release=resolve;});delayPath='';}
    const request=new Request(incoming.url(),{method:incoming.method(),headers:incoming.headers(),...(incoming.postDataBuffer()?{body:incoming.postDataBuffer()}: {})});
    const response=await api.onRequest({request,env:f.env,params:{path}});
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
  });
  await page.goto(base,{waitUntil:'domcontentloaded'});
  await page.getByRole('button',{name:'English',exact:false}).click();
  await page.locator('input[type=email]').fill(role+'@example.test');
  await page.locator('input[type=password]').fill('fixture-'+role);
  await page.getByRole('button',{name:'Sign In To Account'}).click();
  await page.getByRole('button',{name:'Company Policy',exact:true}).waitFor();
  return page;
};
try {
  if(process.env.TEST_START_SERVER==='true') {
    server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port',new URL(base).port,'--strictPort'],{windowsHide:true,stdio:['ignore','pipe','inherit']});
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Local preview did not start')),60000);
      server.stdout.on('data',data=>{if(data.toString().includes('Local:')){clearTimeout(timer);resolve();}});
      server.once('error',reject);
    });
  }
  browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
  const staff=await newPage('staff');
  await staff.getByRole('button',{name:'Submit Training',exact:true}).first().click();
  const title=staff.getByPlaceholder('e.g. 2026 AWS Cloud Practitioner Training');
  await title.fill('Confirmed-save browser training');
  await staff.getByPlaceholder('e.g. Amazon Web Services').fill('Fixture Organizer');
  await staff.locator('form input[type=date]').first().fill('2026-11-01');
  await staff.locator('form textarea').fill('A synthetic training summary with more than fifty characters for the reliable save regression test.');
  await staff.locator('input[type=file]').setInputFiles({name:'培训证明.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\nsynthetic attachment')});
  await staff.getByText('培训证明.pdf',{exact:true}).first().waitFor();
  const submit=staff.getByRole('button',{name:'Submit Request',exact:true});
  failPath='records';
  const staffFailure=staff.waitForEvent('dialog');
  await submit.click();
  await staffFailure;
  await staff.waitForFunction(()=>document.querySelector('input[placeholder="e.g. 2026 AWS Cloud Practitioner Training"]')?.value==='Confirmed-save browser training');
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM training_records').get().n,0);
  assert.ok(dialogs.some(message=>message.includes('Save was not confirmed')));
  delayPath='records';started=new Promise(resolve=>{signal=resolve;});
  await submit.click();await started;
  assert.equal(await submit.isDisabled(),true);
  assert.equal(await title.inputValue(),'Confirmed-save browser training');
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM training_records').get().n,0);
  release();
  await title.waitFor({state:'hidden'});
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM training_records').get().n,1);
  assert.equal(new Set(submittedRecordIds).size,1,'retrying a draft must reuse its creation id to prevent duplicate records');
  assert.equal(f.files.size,1,'retry must reuse the already confirmed upload');
  await staff.reload();
  await staff.getByRole('button',{name:/My Training Records|我的培训记录/,exact:true}).click();
  await staff.getByText('Confirmed-save browser training',{exact:true}).first().waitFor();
  await staff.locator('tr').filter({hasText:'Confirmed-save browser training'}).first().getByRole('button').first().click();
  await staff.locator('iframe[src^="blob:"]').waitFor();
  console.log('PASS: staff failed-save draft retention, delayed-save protection, confirmed save and reload');

  const admin=await newPage('hr_admin');
  await admin.getByRole('button',{name:'Company Policy',exact:true}).click();
  await admin.getByRole('button',{name:'Edit Section',exact:true}).click();
  const policyTitle=admin.locator('main input[type=text]').first();
  await policyTitle.fill('Confirmed policy title');
  failPath='state/policies';
  const policyFailure=admin.waitForEvent('dialog');
  await admin.getByRole('button',{name:'Save',exact:true}).click();
  await policyFailure;
  assert.equal(await policyTitle.inputValue(),'Confirmed policy title');
  assert.equal(JSON.parse(f.db.prepare('SELECT payload FROM policies').get().payload).titleEn,'Existing Policy');
  await admin.getByRole('button',{name:'Save',exact:true}).click();
  await admin.getByText('Confirmed policy title',{exact:true}).waitFor();
  await admin.reload();
  await admin.getByRole('button',{name:/Company Policy|培训制度与政策/,exact:true}).click();
  // Reload resets the selected language; both titles remain in the saved data.
  assert.equal(JSON.parse(f.db.prepare('SELECT payload FROM policies').get().payload).titleEn,'Confirmed policy title');
  console.log('PASS: admin policy draft survives failure and changes persist only after server confirmation');
  const agent=await newPage('hr_agent');
  await agent.getByRole('button',{name:'Company Policy',exact:true}).click();
  assert.equal(await agent.getByRole('button',{name:'Edit Section',exact:true}).count(),0);
  const previousToken=await agent.evaluate(()=>sessionStorage.getItem('dz_session_token'));
  const loggedOut=agent.waitForResponse(response=>response.url().endsWith('/api/auth/logout'));
  await agent.getByRole('button',{name:/Logout|Sign Out|安全退出/}).click();
  assert.equal((await loggedOut).status(),200);
  await agent.locator('input[type=password]').waitFor();
  const replay=await api.onRequest({request:await f.request('GET','state',undefined,'hr_agent',previousToken),env:f.env,params:{path:'state'}});
  assert.equal(replay.status,401,'Browser logout must invalidate the captured token on the server');
  console.log('PASS: browser logout clears local access and rejects captured-token replay');
  assert.deepEqual(errors,[]);
  console.log('PASS: agent policy permissions and all three role pages have no browser runtime errors');
} finally {await browser?.close();server?.kill();for(const cleanup of cleanups)cleanup();}
