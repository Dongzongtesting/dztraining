import { json } from './http';
import { sameEmail } from './mutations';
import type { Env, SessionPayload } from './types';

export async function announcementAction(env: Env, session: SessionPayload, existing: Record<string,any>, body: Record<string,any>) {
  const now = new Date().toISOString();
  if (existing.isArchived) return json({error:'This course is archived'},409);
  if (body.action === 'push-evaluation') {
    if (session.role === 'staff') return json({error:'Only HR can distribute evaluations'},403);
    if (!existing.evaluationTemplateId) return json({error:'Select an evaluation template first'},400);
    const source = existing.isMandatory ? (existing.assignedStaff || []).filter((s:any)=>s.status!=='Rejected') : existing.registeredStaff || [];
    const active = await env.DB.prepare("SELECT lower(json_extract(payload,'$.email')) AS email FROM users WHERE json_extract(payload,'$.role')='staff' AND COALESCE(json_extract(payload,'$.isInactive'),0)=0").all<{email:string}>();
    const emails = new Set(active.results.map(u=>u.email));
    const recipients = [...new Set<string>(source.map((s:any)=>String(s.email).toLowerCase()))].filter(email=>emails.has(email));
    return { ...existing, isCourseCompleted:true, evaluationPushedAt:now, evaluationRecipientEmails:recipients,evaluationDistributedCount:recipients.length };
  }
  if (session.role !== 'staff') return json({error:'This action is for the staff account itself'},403);
  const profileRow = await env.DB.prepare("SELECT payload FROM users WHERE lower(json_extract(payload,'$.email'))=?").bind(session.email.toLowerCase()).first() as {payload:string};
  const user = JSON.parse(profileRow.payload);
  const profile = {email:user.email,name:user.name,chineseName:user.chineseName,department:user.department || '',staffNo:user.staffNo};
  if (body.action === 'register') {
    if (existing.isMandatory || typeof body.register !== 'boolean') return json({error:'Invalid course registration action'},400);
    // Dates are organization-local (Asia/Kuala_Lumpur); reject new registrations
    // after the end of the stated deadline day, but allow withdrawal.
    if (body.register && existing.deadline && now > new Date(String(existing.deadline).slice(0,10)+'T23:59:59+08:00').toISOString()) return json({error:'Registration deadline has passed'},409);
    const others = (existing.registeredStaff || []).filter((s:any)=>!sameEmail(s.email,session.email));
    if (body.register && existing.capacityLimit > 0 && others.length >= existing.capacityLimit) return json({error:'No places remaining'},409);
    return {...existing,registeredStaff:body.register ? [...others,{...profile,timestamp:now}] : others};
  }
  if (body.action === 'respond') {
    if (!existing.isMandatory || !(existing.assignedStaff || []).some((s:any)=>sameEmail(s.email,session.email))) return json({error:'This course was not assigned to your account'},403);
    if (!['Accepted','Rejected'].includes(body.status) || (body.status==='Rejected' && !String(body.reason || '').trim())) return json({error:'A valid response and rejection reason are required'},400);
    return {...existing,assignedStaff:existing.assignedStaff.map((s:any)=>sameEmail(s.email,session.email) ? {...s,status:body.status,reason:body.status==='Rejected'?String(body.reason).trim().slice(0,4000):'',responseTimestamp:now} : s)};
  }
  return json({error:'Unknown announcement action'},400);
}
