import { requireSession } from '../shared/auth';
import { ITEM_RESOURCES, TABLES } from '../shared/database';
import { json } from '../shared/http';
import { publicUser } from '../shared/public-user';
import { canPatchItemResource, canWriteItemResource } from '../shared/permissions';
import { auditedMutation, conflict, isObject, makeNotification, notificationStatement, sameEmail, validId, versionError } from '../shared/mutations';
import { announcementAction } from '../shared/announcements';
import { hashPassword, passwordPolicyError } from '../shared/passwords';
import { visibleAnnouncement } from '../shared/visibility';
import type { Env, ItemResource } from '../shared/types';

export async function handleItemResource(request: Request, env: Env, resource: ItemResource, path: string[]) {
  const session = await requireSession(env,request);
  if (!session) return json({error:'Unauthorized item write'},401);
  if (!['POST','PATCH','DELETE'].includes(request.method) || path.length > 2) return json({error:'Method not allowed'},405);
  const table = TABLES[ITEM_RESOURCES[resource]];
  const id = path[1] ? decodeURIComponent(path[1]) : '';
  const body = await request.json() as Record<string,any>;
  if (!isObject(body)) return json({error:'Invalid item payload'},400);
  const creating = request.method === 'POST' && !id;
  const row = id ? await env.DB.prepare('SELECT payload,version FROM '+table+' WHERE id=?').bind(id).first() as {payload:string;version:number} | null : null;
  if (!creating && !row) return json({error:'Item not found'},404);
  const existing = row ? JSON.parse(row.payload) : null;
  if (row) {
    const error = versionError(body.expectedVersion,row.version);
    if (error) return error;
  }
  if (request.method === 'DELETE') {
    if (!canWriteItemResource(session,resource,existing)) return json({error:'Forbidden for this account role'},403);
    if (resource==='users' && sameEmail(existing.email,session.email)) return json({error:'You cannot delete your own account'},400);
    if (resource==='evaluation-templates') return json({error:'Manage templates through versioned settings'},400);
    const lastAdminGuard = resource==='users' && existing.role==='hr_admin' && !existing.isInactive
      ? " AND (SELECT count(*) FROM users WHERE json_extract(payload,'$.role')='hr_admin' AND COALESCE(json_extract(payload,'$.isInactive'),0)=0)>1" : '';
    const result = await auditedMutation(env,session,env.DB.prepare('DELETE FROM '+table+' WHERE id=? AND version=?'+lastAdminGuard+' RETURNING id').bind(id,row!.version),
      {action:resource==='users'?'Manage Account':'System Activity',recordId:id,recordTitle:'Deleted '+resource,remarks:'Deleted item'},auditId=>resource==='users' ? [
        env.DB.prepare('DELETE FROM auth_sessions WHERE email=? AND EXISTS (SELECT 1 FROM audit_logs WHERE id=?)').bind(String(existing.email).toLowerCase(),auditId),
      ] : []);
    return result.length ? json({ok:true}) : conflict();
  }
  if (resource==='evaluation-templates') return json({error:'Manage templates through versioned settings'},400);
  if (!creating && !isObject(body.patch) && !body.action) return json({error:'A patch or action is required'},400);
  const input = creating ? body : {...body.patch};
  if (resource==='users') {
    // Credential state is server-controlled; only a new plaintext `password` may be supplied.
    delete input.passwordHash;
    delete input.mustChangePassword;
    if (input.password === '' || input.password === undefined) delete input.password;
  }
  let next: Record<string,any> = {...existing,...input,id:creating ? input.id : id,version:(row?.version || 0)+1};
  if (!validId(next.id)) return json({error:'Invalid item id'},400);
  if (resource==='announcements' && body.action && !creating) {
    const action = await announcementAction(env,session,existing,body);
    if (action instanceof Response) return action;
    next = {...action,id,version:row!.version+1};
  } else {
    const allowed = creating ? canWriteItemResource(session,resource,next) : canPatchItemResource(session,resource,existing,next);
    if (session.role==='staff' && resource==='announcements' || !allowed) return json({error:'Forbidden for this account role'},403);
  }
  if (resource==='users') {
    if (typeof next.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.email) || !['staff','hr_agent','hr_admin'].includes(next.role)
      || !next.name || (next.isInactive !== undefined && typeof next.isInactive !== 'boolean')) return json({error:'Invalid account details'},400);
    if (existing && !sameEmail(next.email,existing.email)) return json({error:'Account email is linked to historical records. Contact the system operator for an email migration.'},400);
    if (existing && sameEmail(existing.email,session.email) && (next.isInactive || next.role!==existing.role)) return json({error:'You cannot deactivate or demote your own account'},400);
    next.email = next.email.trim().toLowerCase();
    if (input.password !== undefined) {
      // An admin-set password is temporary: stored hashed, and the account
      // must choose its own password at the next sign-in.
      const policyError = passwordPolicyError(input.password);
      if (policyError) return json({error:policyError},400);
      next.passwordHash = await hashPassword(input.password);
      next.mustChangePassword = true;
      delete next.password;
    }
  }
  if (resource==='announcements') {
    delete next.registrationCount;
    if (typeof next.title !== 'string' || !next.title.trim() || (next.registeredStaff !== undefined && !Array.isArray(next.registeredStaff))
      || (next.assignedStaff !== undefined && !Array.isArray(next.assignedStaff)) || (next.evaluationRecipientEmails !== undefined && !Array.isArray(next.evaluationRecipientEmails))) return json({error:'Invalid announcement'},400);
  }
  if (resource==='evaluation-responses') {
    if (existing && (!sameEmail(next.staffEmail,existing.staffEmail) || next.announcementId!==existing.announcementId)) return json({error:'Evaluation ownership cannot change'},403);
    const courseRow = await env.DB.prepare('SELECT payload FROM announcements WHERE id=?').bind(String(next.announcementId || '')).first() as {payload:string} | null;
    const course = courseRow ? JSON.parse(courseRow.payload) : null;
    if (!course?.evaluationPushedAt || !course.evaluationRecipientEmails?.some((email:string)=>sameEmail(email,next.staffEmail)) || course.evaluationTemplateId!==next.templateId) return json({error:'This evaluation was not assigned to this account'},403);
    const templateRow = await env.DB.prepare('SELECT payload FROM evaluation_templates WHERE id=?').bind(next.templateId).first() as {payload:string} | null;
    const template = templateRow ? JSON.parse(templateRow.payload) : null;
    if (!template || !isObject(next.answers) || template.questions.some((q:any)=>q.type==='rating' ? !Number.isInteger(next.answers[q.id]) || next.answers[q.id]<1 || next.answers[q.id]>5 : typeof next.answers[q.id]!=='string' || next.answers[q.id].length>10000)) return json({error:'Invalid evaluation answers'},400);
    next.answers = Object.fromEntries(template.questions.map((q:any)=>[q.id,next.answers[q.id]]));
    next.announcementTitle = course.title;
    next.submittedAt = new Date().toISOString();
    if (session.role==='staff') {
      const profile = await env.DB.prepare("SELECT payload FROM users WHERE lower(json_extract(payload,'$.email'))=?").bind(session.email.toLowerCase()).first() as {payload:string};
      const user = JSON.parse(profile.payload);
      Object.assign(next,{staffEmail:user.email,staffName:user.name,staffNo:user.staffNo,department:user.department});
    }
  }
  let guard = '';
  const guardArgs: unknown[] = [];
  if (resource==='users') {
    guard = " AND NOT EXISTS (SELECT 1 FROM users WHERE lower(json_extract(payload,'$.email'))=? AND id<>?)";
    guardArgs.push(next.email,next.id);
  }
  if (resource==='evaluation-responses') {
    guard = " AND NOT EXISTS (SELECT 1 FROM evaluation_responses WHERE lower(json_extract(payload,'$.staffEmail'))=? AND json_extract(payload,'$.announcementId')=? AND id<>?)";
    guardArgs.push(String(next.staffEmail).toLowerCase(),next.announcementId,next.id);
  }
  if (resource==='users' && existing?.role==='hr_admin' && !existing.isInactive && (next.role!=='hr_admin' || next.isInactive)) {
    guard += " AND (SELECT count(*) FROM users WHERE json_extract(payload,'$.role')='hr_admin' AND COALESCE(json_extract(payload,'$.isInactive'),0)=0)>1";
  }
  const mutation = creating
    ? env.DB.prepare('INSERT INTO '+table+'(id,payload,version) SELECT ?,?,1 WHERE 1=1'+guard+' ON CONFLICT(id) DO NOTHING RETURNING payload,version').bind(next.id,JSON.stringify(next),...guardArgs)
    : env.DB.prepare('UPDATE '+table+' SET payload=?,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND version=?'+guard+' RETURNING payload,version').bind(JSON.stringify(next),id,row!.version,...guardArgs);
  const result = await auditedMutation(env,session,mutation,{action:resource==='users'?'Manage Account':resource==='evaluation-responses'?'Submit Evaluation':body.action==='register'?'Register Training':body.action==='respond'?'Mandatory Response':body.action==='push-evaluation'?'Push Evaluation':'Manage Announcement',
    recordId:next.id,recordTitle:next.title || next.announcementTitle || next.email || resource,
    remarks:(creating?'Created ':'Updated ')+resource+(resource==='users'?' ('+(next.isInactive?'Inactive':'Active')+')':'')},auditId=>{
    if (resource==='users' && existing && (input.password!==undefined || next.role!==existing.role || next.isInactive===true)) return [
      env.DB.prepare('DELETE FROM auth_sessions WHERE email=? AND EXISTS (SELECT 1 FROM audit_logs WHERE id=?)').bind(String(existing.email).toLowerCase(),auditId),
    ];
    if (resource!=='announcements') return [];
    const notifications: Record<string,unknown>[] = [];
    if (body.action==='push-evaluation') {
      for (const email of next.evaluationRecipientEmails) notifications.push(makeNotification(email,'eval-'+next.id,next.title,'培训评价表待填写。','Your training evaluation is ready.'));
    } else if (session.role!=='staff' && next.isMandatory && !next.isArchived) {
      for (const assigned of next.assignedStaff || []) if (!(existing?.assignedStaff || []).some((s:any)=>sameEmail(s.email,assigned.email))) {
        notifications.push(makeNotification(assigned.email,'mandatory-'+next.id,next.title,'请回应必修培训安排。','Please respond to your mandatory training assignment.'));
      }
    }
    return notifications.length ? [notificationStatement(env,auditId,notifications)] : [];
  });
  if (!result.length) return conflict();
  const saved = {...JSON.parse(result[0].payload),version:result[0].version};
  return json({ok:true,item:resource==='users'?publicUser(saved):resource==='announcements'?visibleAnnouncement(saved,session):saved},creating?201:200);
}
