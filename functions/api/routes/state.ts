import { requireSession } from '../shared/auth';
import { getState, readCollection, TABLES } from '../shared/database';
import { json } from '../shared/http';
import { canWriteStateCollection } from '../shared/permissions';
import { auditedMutation, conflict, isObject, validId, versionError } from '../shared/mutations';
import { visibleState } from '../shared/visibility';
import type { CollectionName, Env } from '../shared/types';

export async function handleState(request: Request, env: Env, path: string[]) {
  const session = await requireSession(env, request);
  if (!session) return json({error:'Unauthorized state access'},401);
  if (request.method === 'GET' && path.length === 1) return json(visibleState(await getState(env),session));
  const name = path[1];
  if (request.method !== 'PUT' || path.length !== 2) return json({error:'Method not allowed'},405);
  if (name === 'adminPassword') return json({error:'Use the password-change endpoint with your current password.'},400);
  if (!canWriteStateCollection(session.role,name)) return json({error:'This collection cannot be replaced by this account. Use its dedicated endpoint.'},403);
  const body = await request.json() as Record<string,any>;
  if (!isObject(body)) return json({error:'Expected value and expectedVersion'},400);
  const row = await env.DB.prepare('SELECT version FROM collection_revisions WHERE name=?').bind(name).first() as {version:number};
  const error = versionError(body.expectedVersion,row.version);
  if (error) return error;
  const value = body.value;
  const isList = name !== 'pointRule';
  const isLabels = name==='categories' || name==='skillAreas';
  if (isList && (!Array.isArray(value) || value.length > 1000)) return json({error:'Invalid collection (maximum 1000 entries)'},400);
  if (name === 'pointRule' && (!isObject(value) || typeof value.hoursPerPoint !== 'number' || !Number.isFinite(value.hoursPerPoint) || value.hoursPerPoint <= 0
    || typeof value.maxPointsPerYear !== 'number' || !Number.isFinite(value.maxPointsPerYear) || value.maxPointsPerYear <= 0)) return json({error:'Invalid point rules'},400);
  if (name === 'departments' && (value.some((d: unknown) => typeof d !== 'string' || !d.trim() || d !== d.trim() || d.length > 200) || new Set(value).size !== value.length)) return json({error:'Departments must have unique non-empty names'},400);
  if (name === 'policies' && value.some((p: any) => !isObject(p) || !validId(p.id) || ['titleEn','titleZh','contentEn','contentZh'].some(k=>typeof p[k] !== 'string'))) return json({error:'Invalid policy'},400);
  if (name === 'evaluationTemplates' && value.some((t: any) => !isObject(t) || !validId(t.id) || !t.title || !Array.isArray(t.questions)
    || !t.questions.length || t.questions.length > 100 || new Set(t.questions.map((q:any)=>q.id)).size !== t.questions.length
    || t.questions.some((q: any) => !validId(q.id) || !q.prompt || !['rating','text'].includes(q.type)))) return json({error:'Invalid evaluation template'},400);
  if (isList && name !== 'departments' && new Set(value.map((v: any)=>v.id)).size !== value.length) return json({error:'Duplicate item ids'},400);
  if (isLabels && (!value.length || value.some((v:any)=>!isObject(v) || !validId(v.id) || typeof v.nameEn!=='string' || !v.nameEn.trim() || typeof v.nameZh!=='string' || !v.nameZh.trim()))) return json({error:'Invalid category or skill labels'},400);

  const previous = isList && !isLabels ? await readCollection(env,name as CollectionName) : [];
  let removedDepartments: string[] = [];
  if (name === 'departments') {
    const names = previous.map(d=>typeof d === 'string' ? d : String(d.name || d.value || d.label || ''));
    if (body.rename) {
      const { from,to } = body.rename;
      if (!names.includes(from) || typeof to !== 'string' || JSON.stringify(names.map(d=>d===from ? to : d)) !== JSON.stringify(value)) return json({error:'Invalid department rename'},400);
    } else removedDepartments = names.filter(d=>!value.includes(d));
  }
  if (name === 'evaluationTemplates') {
    const removed = previous.filter(t=>!value.some((next:any)=>next.id===t.id)).map(t=>t.id);
    if (removed.length && await env.DB.prepare("SELECT id FROM announcements WHERE json_extract(payload,'$.evaluationTemplateId') IN (SELECT value FROM json_each(?)) LIMIT 1").bind(JSON.stringify(removed)).first()) {
      return json({error:'A template used by a course cannot be deleted. Keep it for historical evaluations.'},409);
    }
  }
  const mutation = env.DB.prepare("UPDATE collection_revisions SET version=version+1 WHERE name=? AND version=? AND NOT EXISTS (SELECT 1 FROM users WHERE json_extract(payload,'$.department') IN (SELECT value FROM json_each(?))) AND NOT EXISTS (SELECT 1 FROM training_records WHERE json_extract(payload,'$.department') IN (SELECT value FROM json_each(?))) RETURNING version")
    .bind(name,row.version,JSON.stringify(removedDepartments),JSON.stringify(removedDepartments));
  const result = await auditedMutation(env,session,mutation,{action:name==='policies'?'Update Policy':name==='departments'?'Manage Departments':'System Activity',
    recordId:name,recordTitle:'Updated '+name,remarks:body.rename ? 'Renamed '+body.rename.from+' to '+body.rename.to : 'Saved settings'},auditId=>{
    const guard = 'EXISTS (SELECT 1 FROM audit_logs WHERE id=?)';
    if (!isList || isLabels) return [env.DB.prepare('INSERT INTO app_settings(key,value) SELECT ?,? WHERE '+guard+' ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP').bind(name==='pointRule'?'point_rule':name,JSON.stringify(value),auditId)];
    const table = TABLES[name as CollectionName];
    const entries = value.map((v:any,index:number)=>({id:name==='departments'?v:v.id,payload:typeof v==='object'?{...v,version:(previous.find(p=>p.id===v.id)?.version || 0)+1}:v,sort_order:index}));
    const statements = [
      env.DB.prepare('DELETE FROM '+table+' WHERE '+guard).bind(auditId),
      env.DB.prepare("INSERT INTO "+table+"(id,payload,sort_order,version) SELECT json_extract(value,'$.id'),json_quote(json_extract(value,'$.payload')),json_extract(value,'$.sort_order'),COALESCE(json_extract(value,'$.payload.version'),1) FROM json_each(?) WHERE "+guard).bind(JSON.stringify(entries),auditId),
    ];
    if (name==='departments' && body.rename) for (const target of ['users','training_records']) statements.push(env.DB.prepare("UPDATE "+target+" SET payload=json_set(payload,'$.department',?,'$.version',version+1),version=version+1,updated_at=CURRENT_TIMESTAMP WHERE json_extract(payload,'$.department')=? AND "+guard).bind(body.rename.to,body.rename.from,auditId));
    return statements;
  });
  return result.length ? json({ok:true,version:result[0].version}) : conflict();
}
