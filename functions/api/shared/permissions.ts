import type { ItemResource, SessionPayload } from './types';

export function canWriteStateCollection(role: SessionPayload['role'], name: string) {
  return role === 'hr_admin' && ['departments', 'policies', 'pointRule', 'evaluationTemplates', 'categories', 'skillAreas'].includes(name);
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

function unchangedExcept(
  existingItem: Record<string, unknown>,
  nextItem: Record<string, unknown>,
  allowedChangedKeys: Set<string>,
) {
  const keys = new Set([...Object.keys(existingItem), ...Object.keys(nextItem)]);
  for (const key of keys) {
    if (allowedChangedKeys.has(key)) continue;
    if (JSON.stringify(existingItem[key]) !== JSON.stringify(nextItem[key])) return false;
  }
  return true;
}

function canHrAgentToggleStaffInactive(existingItem: Record<string, unknown>, nextItem: Record<string, unknown>) {
  return existingItem.role === 'staff'
    && nextItem.role === 'staff'
    && unchangedExcept(existingItem, nextItem, new Set(['isInactive', 'version']));
}

export function canPatchItemResource(
  session: SessionPayload,
  resource: ItemResource,
  existingItem: Record<string, unknown>,
  nextItem: Record<string, unknown>,
) {
  if (canWriteItemResource(session, resource, existingItem) && canWriteItemResource(session, resource, nextItem)) {
    return true;
  }
  if (resource === 'users' && session.role === 'hr_agent') {
    return canHrAgentToggleStaffInactive(existingItem, nextItem);
  }
  return false;
}
