import { requireSession } from '../shared/auth';
import { json } from '../shared/http';
import { auditStatement, isObject, normalizeEmail, validId } from '../shared/mutations';
import type { Env } from '../shared/types';

const APP_URL = 'https://dztraining.pages.dev';
const RESEND_BATCH_LIMIT = 100;
const MAX_RECIPIENTS = 1000;

const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!
));
// Plain single-line text: no header/line injection, bounded length.
const field = (value: unknown, fallback = 'N/A', max = 300) =>
  String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max) || fallback;

// Recipients and content come only from the stored mandatory course and the
// active account list. The browser chooses which course, never who receives
// mail or what it says, so this cannot be used as an open mail relay.
export async function handleEmail(request: Request, env: Env, path: string[]) {
  if (request.method !== 'POST' || path[1] !== 'mandatory-announcement' || path.length !== 2) {
    return json({ error: 'Method not allowed' }, 405);
  }
  const session = await requireSession(env, request);
  if (!session) return json({ error: 'Unauthorized email request' }, 401);
  if (session.role === 'staff') return json({ error: 'Only HR can send mandatory announcement emails' }, 403);

  const body = await request.json() as Record<string, unknown>;
  if (!isObject(body) || !validId(body.announcementId)) return json({ error: 'A course is required' }, 400);

  const row = await env.DB.prepare('SELECT payload FROM announcements WHERE id=?').bind(body.announcementId).first() as { payload: string } | null;
  if (!row) return json({ error: 'Course not found' }, 404);
  const course = JSON.parse(row.payload) as Record<string, any>;
  if (!course.isMandatory || course.isArchived) return json({ error: 'Emails can only be sent for active mandatory courses' }, 400);

  const assigned = new Set((Array.isArray(course.assignedStaff) ? course.assignedStaff : []).map((s: any) => normalizeEmail(s?.email)).filter(Boolean));
  const active = await env.DB.prepare("SELECT lower(json_extract(payload,'$.email')) AS email FROM users WHERE COALESCE(json_extract(payload,'$.isInactive'),0)=0")
    .all<{ email: string }>();
  const recipients = [...new Set(active.results.map(u => normalizeEmail(u.email)).filter(email => assigned.has(email)))];
  if (recipients.length > MAX_RECIPIENTS) return json({ error: `A course can email at most ${MAX_RECIPIENTS} staff` }, 400);
  if (recipients.length === 0) return json({ ok: true, sent: 0, skipped: 0 });

  if (!env.RESEND_API_KEY) {
    console.warn('RESEND_API_KEY is not configured; mandatory announcement emails were skipped.');
    return json({ ok: true, sent: 0, skipped: recipients.length, reason: 'RESEND_API_KEY is not configured' });
  }

  const from = env.MAIL_FROM || 'Dong Zong Training System <onboarding@resend.dev>';
  const title = field(course.title, 'Mandatory Training');
  const date = field(course.date);
  const time = field(course.time, '');
  const venue = field(course.venue);
  const deadline = field(course.deadline);
  const when = `${date}${time ? ` (${time})` : ''}`;
  const subject = field(`Mandatory training assigned: ${title}`, '', 200);
  const html = `
    <div style="font-family:Arial,sans-serif;line-height:1.55;color:#0f172a">
      <h2 style="margin:0 0 12px">Mandatory Training Assigned</h2>
      <p>HR has assigned you to a mandatory training course. Please sign in to Dong Zong TMS to accept or reject with a reason.</p>
      <table style="border-collapse:collapse;margin-top:12px">
        <tr><td style="font-weight:700;padding:4px 12px 4px 0">Course</td><td>${escapeHtml(title)}</td></tr>
        <tr><td style="font-weight:700;padding:4px 12px 4px 0">Date / Time</td><td>${escapeHtml(when)}</td></tr>
        <tr><td style="font-weight:700;padding:4px 12px 4px 0">Venue</td><td>${escapeHtml(venue)}</td></tr>
        <tr><td style="font-weight:700;padding:4px 12px 4px 0">Deadline</td><td>${escapeHtml(deadline)}</td></tr>
      </table>
      <p style="margin-top:16px"><a href="${APP_URL}" style="color:#2563eb;font-weight:700">Open Dong Zong TMS</a></p>
    </div>
  `;
  const text = [
    'Mandatory Training Assigned',
    '',
    'HR has assigned you to a mandatory training course. Please sign in to Dong Zong TMS to accept or reject with a reason.',
    '',
    `Course: ${title}`,
    `Date / Time: ${when}`,
    `Venue: ${venue}`,
    `Deadline: ${deadline}`,
    '',
    `Open Dong Zong TMS: ${APP_URL}`,
  ].join('\n');

  let sent = 0;
  let failed = false;
  for (let i = 0; i < recipients.length; i += RESEND_BATCH_LIMIT) {
    const chunk = recipients.slice(i, i + RESEND_BATCH_LIMIT);
    const response = await fetch('https://api.resend.com/emails/batch', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(chunk.map(email => ({ from, to: [email], subject, html, text }))),
    });
    if (!response.ok) {
      // Provider detail may include account or key information; log the status only.
      console.error('Email provider rejected mandatory announcement batch', { status: response.status });
      failed = true;
      break;
    }
    sent += chunk.length;
  }

  await auditStatement(env, session, {
    action: 'Manage Announcement', recordId: String(body.announcementId), recordTitle: title,
    remarks: `Mandatory training email: ${sent} sent${failed ? `, ${recipients.length - sent} failed` : ''}`,
  }, crypto.randomUUID(), false).run();

  if (failed) return json({ error: 'The email provider rejected the request.', sent, skipped: recipients.length - sent }, 502);
  return json({ ok: true, sent, skipped: 0 });
}
