import { requireSession } from '../shared/auth';
import { json } from '../shared/http';
import type { Env } from '../shared/types';

export async function handleEmail(request: Request, env: Env, path: string[]) {
  if (request.method !== 'POST' || path[1] !== 'mandatory-announcement') {
    return json({ error: 'Method not allowed' }, 405);
  }
  const session = await requireSession(env, request);
  if (!session) return json({ error: 'Unauthorized email request' }, 401);
  if (session.role === 'staff') return json({ error: 'Only HR can send mandatory announcement emails' }, 403);

  const body = await request.json() as {
    subject?: string;
    title?: string;
    date?: string;
    time?: string;
    venue?: string;
    deadline?: string;
    recipients?: Array<{ email?: string; name?: string; chineseName?: string }>;
  };

  const recipients = (body.recipients || [])
    .map((recipient) => ({
      email: recipient.email?.trim(),
      name: recipient.chineseName || recipient.name || recipient.email || 'Staff',
    }))
    .filter((recipient): recipient is { email: string; name: string } => !!recipient.email);

  if (recipients.length === 0) {
    return json({ ok: true, sent: 0, skipped: 0 });
  }

  if (!env.RESEND_API_KEY) {
    console.warn('RESEND_API_KEY is not configured; mandatory announcement emails were skipped.');
    return json({
      ok: true,
      sent: 0,
      skipped: recipients.length,
      reason: 'RESEND_API_KEY is not configured',
    });
  }

  const from = env.MAIL_FROM || 'Dong Zong Training System <onboarding@resend.dev>';
  const title = body.title || body.subject || 'Mandatory Training Assigned';
  const html = `
    <div style="font-family:Arial,sans-serif;line-height:1.55;color:#0f172a">
      <h2 style="margin:0 0 12px">Mandatory Training Assigned</h2>
      <p>HR has assigned you to a mandatory training course. Please sign in to Dong Zong TMS to accept or reject with a reason.</p>
      <table style="border-collapse:collapse;margin-top:12px">
        <tr><td style="font-weight:700;padding:4px 12px 4px 0">Course</td><td>${title}</td></tr>
        <tr><td style="font-weight:700;padding:4px 12px 4px 0">Date / Time</td><td>${body.date || 'N/A'} ${body.time ? `(${body.time})` : ''}</td></tr>
        <tr><td style="font-weight:700;padding:4px 12px 4px 0">Venue</td><td>${body.venue || 'N/A'}</td></tr>
        <tr><td style="font-weight:700;padding:4px 12px 4px 0">Deadline</td><td>${body.deadline || 'N/A'}</td></tr>
      </table>
      <p style="margin-top:16px"><a href="https://dztraining.pages.dev" style="color:#2563eb;font-weight:700">Open Dong Zong TMS</a></p>
    </div>
  `;
  const text = [
    'Mandatory Training Assigned',
    '',
    'HR has assigned you to a mandatory training course. Please sign in to Dong Zong TMS to accept or reject with a reason.',
    '',
    `Course: ${title}`,
    `Date / Time: ${body.date || 'N/A'} ${body.time ? `(${body.time})` : ''}`,
    `Venue: ${body.venue || 'N/A'}`,
    `Deadline: ${body.deadline || 'N/A'}`,
    '',
    'Open Dong Zong TMS: https://dztraining.pages.dev',
  ].join('\n');

  const resendResponse = await fetch('https://api.resend.com/emails/batch', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(
      recipients.map((recipient) => ({
        from,
        to: [recipient.email],
        subject: body.subject || `Mandatory training assigned: ${title}`,
        html,
        text,
      })),
    ),
  });

  if (!resendResponse.ok) {
    const detail = await resendResponse.text();
    return json({ error: `Email provider rejected request: ${detail}` }, 502);
  }

  return json({ ok: true, sent: recipients.length, skipped: 0 });
}
