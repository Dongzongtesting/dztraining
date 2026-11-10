import assert from 'node:assert/strict';
import { createCipheriv,createDecipheriv,createHash,randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync,gunzipSync } from 'node:zlib';

const aad=Buffer.from('dztraining-recovery-v1');
export const digest=data=>createHash('sha256').update(data).digest('hex');
export function encryptBackup(snapshot,key) {
  assert.equal(key.length,32);
  const nonce=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(aad);
  const data=Buffer.concat([cipher.update(gzipSync(JSON.stringify(snapshot))),cipher.final()]);
  return JSON.stringify({format:1,nonce:nonce.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')});
}
export function decryptBackup(envelope,key) {
  const parsed=JSON.parse(envelope);
  assert.equal(parsed.format,1);
  const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(parsed.nonce,'base64'));
  decipher.setAAD(aad);decipher.setAuthTag(Buffer.from(parsed.tag,'base64'));
  return JSON.parse(gunzipSync(Buffer.concat([decipher.update(Buffer.from(parsed.data,'base64')),decipher.final()]),{maxOutputLength:256*1024*1024}).toString());
}
export function rehearseRestore(snapshot,migrationSql) {
  assert.equal(snapshot.format,1);
  assert.equal(digest(snapshot.databaseSql),snapshot.databaseSha256);
  const db=new DatabaseSync(':memory:');
  try {
    db.exec(snapshot.databaseSql);
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check,'ok');
    const files=new Map();
    for(const file of snapshot.files) {
      assert.ok(!files.has(file.key),'Duplicate attachment key');
      const bytes=Buffer.from(file.value,'base64');
      assert.equal(digest(bytes),file.sha256,'Attachment checksum mismatch');
      files.set(file.key,{bytes,metadata:file.metadata});
    }
    const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").all().map(r=>r.name);
    const counts=Object.fromEntries(tables.map(name=>[name,db.prepare('SELECT count(*) AS n FROM "'+name.replaceAll('"','""')+'"').get().n]));
    const records=db.prepare('SELECT payload FROM training_records').all().map(r=>JSON.parse(r.payload));
    let externalAttachments=0;
    for(const record of records) {
      const source=record.storageUrl || record.fileData || record.driveFileUrl || '';
      const key=record.storageKey || (source.startsWith('/api/files/') ? source.slice(11).split('/').map(decodeURIComponent).join('/') : '');
      if(key) assert.ok(files.has(key),'A referenced cloud attachment is missing from the backup');
      else if(source.startsWith('https://')) externalAttachments++;
    }
    // Pre-deployment rehearsal: apply the new schema to the restored copy only.
    if(migrationSql) {
      db.exec(migrationSql);
      assert.equal(db.prepare('PRAGMA quick_check').get().quick_check,'ok');
      assert.equal(db.prepare('SELECT count(*) AS n FROM users').get().n,counts.users);
      assert.equal(db.prepare('SELECT count(*) AS n FROM training_records').get().n,counts.training_records);
      assert.equal(db.prepare('SELECT count(*) AS n FROM audit_logs').get().n,counts.audit_logs);
    }
    return {databaseIntegrity:'ok',counts,attachments:files.size,externalAttachments,migrationRehearsed:!!migrationSql};
  } finally { db.close(); }
}
