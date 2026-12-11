import { requireSession } from '../shared/auth';
import { json } from '../shared/http';
import { auditedMutation, conflict, isObject, makeNotification, normalizeEmail, notificationStatement, sameEmail, validId, versionError } from '../shared/mutations';
import { canReadFile } from '../shared/files';
import type { Env } from '../shared/types';

const statuses = ['Pending Verification', 'Verified', 'Rejected'];
function validRecord(record: Record<string, any>) {
  return validId(record.id) && typeof record.staffEmail === 'string' && record.staffEmail.includes('@')
    && typeof record.title === 'string' && record.title.trim().length > 0 && record.title.length <= 1000
    && typeof record.duration === 'number' && Number.isFinite(record.duration) && record.duration > 0 && record.duration <= 10000
    && (record.attachments === undefined || (Array.isArray(record.attachments) && record.attachments.length <= 3))
    && statuses.includes(record.status) && (record.status !== 'Rejected' || String(record.remarks || '').trim().length > 0);
}

export async function handleRecords(request: Request, env: Env, path: string[]) {
  const session = await requireSession(env, request);
  if (!session) return json({ error: 'Unauthorized record write' }, 401);
  const id = path[1] ? decodeURIComponent(path[1]) : '';
  if (!['POST','PATCH','DELETE'].includes(request.method) || path.length > 2) return json({error:'Method not allowed'},405);
  const body = await request.json() as Record<string, any>;
  if (!isObject(body)) return json({error:'Invalid record payload'},400);
  if (request.method==='POST' && id==='bulk') {
    if (session.role==='staff') return json({error:'Only HR can enter records in bulk'},403);
    if (Array.isArray(body.records)) body.records = body.records.map((r:any)=>isObject(r) && typeof r.staffEmail==='string' ? {...r,staffEmail:normalizeEmail(r.staffEmail)} : r);
    if (!Array.isArray(body.records) || !body.records.length || body.records.length>200 || body.records.some((r:any)=>!isObject(r) || !validRecord(r))
      || new Set(body.records.map((r:any)=>r.id)).size!==body.records.length) return json({error:'Invalid batch (maximum 200 records)'},400);
    if (session.role==='hr_agent' && body.records.some((r:any)=>sameEmail(r.staffEmail,session.email) && r.status==='Verified')) return json({error:'Agents cannot approve their own records'},403);
    const rows = body.records.map((r:any)=>({...r,version:1,updatedAt:new Date().toISOString()}));
    const encoded = JSON.stringify(rows);
    const mutation = env.DB.prepare("INSERT INTO training_records(id,payload,version) SELECT json_extract(value,'$.id'),value,1 FROM json_each(?) WHERE NOT EXISTS (SELECT 1 FROM training_records WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(?))) RETURNING payload,version").bind(encoded,encoded);
    const result = await auditedMutation(env,session,mutation,{action:'Submit Record',recordId:'bulk',recordTitle:'HR bulk training entry',remarks:rows.length+' records'});
    return result.length ? json({ok:true,records:result.map(r=>({...JSON.parse(r.payload),version:r.version}))},201) : conflict();
  }
  const creating = request.method === 'POST' && !id;
  const row = id ? await env.DB.prepare('SELECT payload,version FROM training_records WHERE id=?').bind(id).first() as {payload:string;version:number} | null : null;
  if (!creating && !row) return json({error:'Training record not found'},404);
  const existing = row ? JSON.parse(row.payload) : null;
  if (existing && session.role === 'staff' && !sameEmail(existing.staffEmail,session.email)) return json({error:'Forbidden record access'},403);
  if (existing?.status==='Verified' && session.role==='staff') return json({error:'Verified history must be corrected by HR'},403);
  if (row) {
    const error = versionError(body.expectedVersion,row.version);
    if (error) return error;
  }
  if (request.method === 'DELETE') {
    if (session.role === 'staff' && existing.status !== 'Pending Verification') return json({error:'Reviewed history must be retained. Contact HR for corrections.'},403);
    const result = await auditedMutation(env,session,
      env.DB.prepare('DELETE FROM training_records WHERE id=? AND version=? RETURNING id').bind(id,row!.version),
      {action:'Delete Record',recordId:id,recordTitle:existing.title,staffName:existing.staffName});
    return result.length ? json({ok:true}) : conflict();
  }
  if (!creating && !isObject(body.patch)) return json({error:'Invalid record patch'},400);
  const input = creating ? body : body.patch;
  if (session.role === 'staff') {
    if ((input.staffEmail !== undefined && !sameEmail(input.staffEmail,session.email))
      || (input.status !== undefined && input.status !== 'Pending Verification')
      || (input.remarks !== undefined && input.remarks !== existing?.remarks)) {
      return json({error:'Staff cannot change ownership or HR review decisions'},403);
    }
  }
  const next = { ...existing, ...input, id: creating ? input.id : id, version: (row?.version || 0) + 1, updatedAt:new Date().toISOString() };
  if (session.role === 'staff') {
    const owner = await env.DB.prepare("SELECT payload FROM users WHERE lower(json_extract(payload,'$.email'))=?").bind(session.email.toLowerCase()).first() as {payload:string};
    const profile = JSON.parse(owner.payload);
    Object.assign(next, {staffEmail:profile.email,staffName:profile.name,department:profile.department || '',status:'Pending Verification'});
    if (creating) { next.submissionDate = new Date().toISOString().slice(0,10); delete next.remarks; }
  }
  if (typeof next.staffEmail==='string') next.staffEmail = normalizeEmail(next.staffEmail);
  if (!validRecord(next)) return json({error:'Invalid training record. Check title, duration, status, and rejection reason.'},400);
  if (session.role==='hr_agent' && sameEmail(next.staffEmail,session.email) && next.status==='Verified') return json({error:'Agents cannot approve their own records'},403);
  if (next.attachments !== undefined) {
    for (const attachment of next.attachments) {
      if (!isObject(attachment) || typeof attachment.fileName !== 'string') return json({error:'Invalid attachment'},400);
      if (attachment.storageKey && !await canReadFile(env,session,String(attachment.storageKey))) return json({error:'Forbidden attachment'},403);
      for (const field of ['storageUrl','fileData','driveFileUrl']) {
        const value = attachment[field];
        if (!value) continue;
        if (typeof value !== 'string') return json({error:'Invalid attachment link'},400);
        if (value.startsWith('/api/files/')) {
          const key = value.slice('/api/files/'.length).split('/').map(decodeURIComponent).join('/');
          if (!await canReadFile(env,session,key)) return json({error:'Forbidden attachment'},403);
        } else if (!/^https:\/\//i.test(value)) return json({error:'Attachments must be saved to cloud storage'},400);
      }
      if (attachment.storageKey) attachment.storageUrl = '/api/files/' + String(attachment.storageKey).split('/').map(encodeURIComponent).join('/');
    }
  }
  if (next.storageKey && next.storageKey !== existing?.storageKey && !await canReadFile(env,session,String(next.storageKey))) return json({error:'Forbidden attachment'},403);
  for (const field of ['storageUrl','fileData','driveFileUrl']) {
    const value = next[field];
    if (!value || value===existing?.[field]) continue;
    if (typeof value!=='string') return json({error:'Invalid attachment link'},400);
    if (value.startsWith('/api/files/')) {
      const key = value.slice('/api/files/'.length).split('/').map(decodeURIComponent).join('/');
      if (!await canReadFile(env,session,key)) return json({error:'Forbidden attachment'},403);
    } else if (!/^https:\/\//i.test(value)) return json({error:'Attachments must be saved to cloud storage before the record is submitted'},400);
  }
  if (next.storageKey) next.storageUrl = '/api/files/' + String(next.storageKey).split('/').map(encodeURIComponent).join('/');
  const mutation = creating
    ? env.DB.prepare('INSERT INTO training_records(id,payload,version) VALUES(?,?,1) ON CONFLICT(id) DO NOTHING RETURNING payload,version').bind(next.id,JSON.stringify(next))
    : env.DB.prepare('UPDATE training_records SET payload=?,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND version=? RETURNING payload,version').bind(JSON.stringify(next),id,row!.version);
  const review = !creating && session.role !== 'staff' && input.status !== undefined && ['Verified','Rejected'].includes(next.status);
  const result = await auditedMutation(env,session,mutation,{
    action:review ? (next.status === 'Verified' ? 'Verify' : 'Reject') : creating ? 'Submit Record' : 'Edit Data',
    recordId:next.id,recordTitle:next.title,staffName:next.staffName,remarks:review ? next.remarks || '' : 'Training record saved',
  }, auditId => review ? [notificationStatement(env,auditId,[makeNotification(next.staffEmail,next.id,next.title,
    next.status === 'Verified' ? '培训申报已审核通过。' : '培训申报已退回：' + next.remarks,
    next.status === 'Verified' ? 'Your training submission was verified.' : 'Your training submission was returned: ' + next.remarks,
    next.status === 'Verified' ? 'verified' : 'rejected')])] : []);
  return result.length ? json({ok:true,record:{...JSON.parse(result[0].payload),version:result[0].version}},creating ? 201 : 200) : conflict();
}
