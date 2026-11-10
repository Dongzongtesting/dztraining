import { requireSession } from '../shared/auth';
import { json } from '../shared/http';
import { auditedMutation } from '../shared/mutations';
import type { Env } from '../shared/types';

export async function handleNotifications(request: Request, env: Env, path: string[]) {
  const session = await requireSession(env,request);
  if (!session) return json({error:'Unauthorized notification access'},401);
  if (request.method!=='POST' || path.length!==2 || !['read','clear'].includes(path[1])) return json({error:'Method not allowed'},405);
  const mutation = path[1]==='read'
    ? env.DB.prepare("UPDATE notifications SET payload=json_set(payload,'$.isRead',json('true')),version=version+1 WHERE lower(json_extract(payload,'$.userEmail'))=? AND COALESCE(json_extract(payload,'$.isRead'),0)=0 RETURNING id")
    : env.DB.prepare("DELETE FROM notifications WHERE lower(json_extract(payload,'$.userEmail'))=? RETURNING id");
  await auditedMutation(env,session,mutation.bind(session.email.toLowerCase()),{action:'Notification',recordId:'notifications',recordTitle:'Own notifications '+path[1]});
  return json({ok:true});
}
