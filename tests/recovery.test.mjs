import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { digest,encryptBackup,decryptBackup,rehearseRestore } from '../scripts/recovery.mjs';

test('encrypted recovery restores records and attachment bytes; corruption/wrong keys fail closed',()=>{
  const sql="CREATE TABLE users(id TEXT,payload TEXT);CREATE TABLE audit_logs(id TEXT,payload TEXT);CREATE TABLE training_records(id TEXT,payload TEXT);INSERT INTO training_records VALUES('r','{\"storageKey\":\"file.pdf\"}');";
  const bytes=Buffer.from('%PDF-1.7 recovery fixture');
  const snapshot={format:1,databaseSql:sql,databaseSha256:digest(sql),files:[{key:'file.pdf',value:bytes.toString('base64'),sha256:digest(bytes),metadata:{contentType:'application/pdf'}}]};
  const key=randomBytes(32);
  const encrypted=encryptBackup(snapshot,key);
  assert.doesNotMatch(encrypted,/recovery fixture|storageKey|CREATE TABLE/);
  const restored=decryptBackup(encrypted,key);
  assert.deepEqual(restored,snapshot);
  assert.equal(rehearseRestore(restored).attachments,1);
  assert.throws(()=>decryptBackup(encrypted,randomBytes(32)));
  const altered=JSON.parse(encrypted);altered.data=(altered.data[0]==='A'?'B':'A')+altered.data.slice(1);
  assert.throws(()=>decryptBackup(JSON.stringify(altered),key));
  assert.throws(()=>rehearseRestore({...restored,files:[]}),/missing/);
  assert.throws(()=>rehearseRestore({...restored,databaseSql:sql+'--changed'}));
});
