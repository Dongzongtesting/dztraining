import type { SessionPayload } from './types';
import { sameEmail } from './mutations';

export function visibleAnnouncement(item: Record<string, any>, session: SessionPayload) {
  if (session.role !== 'staff') return item;
  return {
    ...item,
    registrationCount: Array.isArray(item.registeredStaff) ? item.registeredStaff.length : 0,
    registeredStaff: (item.registeredStaff || []).filter((s: any) => sameEmail(s.email, session.email)),
    assignedStaff: (item.assignedStaff || []).filter((s: any) => sameEmail(s.email, session.email)),
    evaluationRecipientEmails: (item.evaluationRecipientEmails || []).filter((email: string) => sameEmail(email, session.email)),
  };
}

export function visibleState<T extends Record<string, any>>(state: T, session: SessionPayload) {
  const currentUser = state.users.find((u: any) => sameEmail(u.email, session.email));
  return { ...state, currentUser,
    logs: session.role === 'hr_admin' ? state.logs : [],
    notifications: state.notifications.filter((n: any) => sameEmail(n.userEmail, session.email)),
    ...(session.role === 'staff' ? {
      users: currentUser ? [currentUser] : [],
      records: state.records.filter((r: any) => sameEmail(r.staffEmail, session.email)),
      logs: [],
      evaluationResponses: state.evaluationResponses.filter((r: any) => sameEmail(r.staffEmail, session.email)),
      announcements: state.announcements.map((a: any) => visibleAnnouncement(a, session)),
    } : {}),
  };
}
