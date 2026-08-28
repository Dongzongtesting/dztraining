import type { ItemResource, SessionPayload } from './types';

export function canWriteStateCollection(role: SessionPayload['role'], name: string) {
  const adminOnly = new Set(['users', 'records', 'announcements', 'departments', 'policies', 'pointRule', 'adminPassword', 'evaluationTemplates', 'evaluationResponses']);
  if (adminOnly.has(name)) return role === 'hr_admin';
  return role === 'hr_admin' || role === 'hr_agent' || role === 'staff';
}

export function canWriteItemResource(session: SessionPayload, resource: ItemResource, item?: Record<string, unknown>) {
  if (resource === 'users' || resource === 'evaluation-templates') {
    return session.role === 'hr_admin';
  }
  if (resource === 'announcements') {
    return session.role === 'hr_admin' || session.role === 'hr_agent';
  }
  if (resource === 'evaluation-responses') {
    if (session.role === 'hr_admin' || session.role === 'hr_agent') return true;
    return String(item?.staffEmail || '').toLowerCase() === session.email.toLowerCase();
  }
  return false;
}

function unchangedOutsideStaffAnnouncementFields(existingItem: Record<string, unknown>, nextItem: Record<string, unknown>) {
  const ignored = new Set(['registeredStaff', 'assignedStaff', 'version']);
  const keys = new Set([...Object.keys(existingItem), ...Object.keys(nextItem)]);
  for (const key of keys) {
    if (ignored.has(key)) continue;
    if (JSON.stringify(existingItem[key]) !== JSON.stringify(nextItem[key])) return false;
  }
  return true;
}

function unchangedOtherStaffEntries(existingList: unknown, nextList: unknown, email: string) {
  const normalize = (value: unknown) => Array.isArray(value) ? value : [];
  const withoutCurrent = (value: unknown) => normalize(value)
    .filter((item) => String((item as { email?: unknown }).email || '').toLowerCase() !== email)
    .sort((a, b) => String((a as { email?: unknown }).email || '').localeCompare(String((b as { email?: unknown }).email || '')));
  return JSON.stringify(withoutCurrent(existingList)) === JSON.stringify(withoutCurrent(nextList));
}

export function canStaffPatchAnnouncement(session: SessionPayload, existingItem: Record<string, unknown>, nextItem: Record<string, unknown>) {
  const email = session.email.toLowerCase();
  return unchangedOutsideStaffAnnouncementFields(existingItem, nextItem)
    && unchangedOtherStaffEntries(existingItem.registeredStaff, nextItem.registeredStaff, email)
    && unchangedOtherStaffEntries(existingItem.assignedStaff, nextItem.assignedStaff, email);
}
