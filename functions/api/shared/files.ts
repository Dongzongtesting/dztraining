import type { Env, SessionPayload } from './types';
import { sameEmail } from './mutations';

export async function canReadFile(env: Env, session: SessionPayload, key: string) {
  if (session.role === 'hr_admin' || session.role === 'hr_agent') return true;
  const owner = await env.DB.prepare('SELECT owner_email FROM file_assets WHERE id=?').bind(key).first() as {owner_email:string} | null;
  if (owner && sameEmail(owner.owner_email,session.email)) return true;
  // Older uploads did not store ownership metadata. Only the owner of a record
  // referencing that key may read them; an unreferenced legacy key is HR-only.
  const url = '/api/files/' + key.split('/').map(encodeURIComponent).join('/');
  return !!await env.DB.prepare(`SELECT id FROM training_records WHERE lower(json_extract(payload,'$.staffEmail'))=?
    AND (json_extract(payload,'$.storageKey')=? OR json_extract(payload,'$.storageUrl')=? OR json_extract(payload,'$.fileData')=? OR EXISTS (SELECT 1 FROM json_each(training_records.payload,'$.attachments') WHERE json_extract(value,'$.storageKey')=? OR json_extract(value,'$.storageUrl')=? OR json_extract(value,'$.fileData')=?)) LIMIT 1`)
    .bind(session.email.toLowerCase(),key,url,url,key,url,url).first();
}
