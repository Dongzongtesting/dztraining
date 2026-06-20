import type { AuditLog, User } from '../types';

export const createAuditLog = (
  entry: Omit<AuditLog, 'id' | 'timestamp' | 'actorName'> & {
    id?: string;
    timestamp?: string;
    actorName?: string;
    actorRole?: User['role'];
    actorEmail?: string;
  },
  actor?: User | null,
): AuditLog => ({
  id: entry.id || `audit-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
  recordId: entry.recordId,
  recordTitle: entry.recordTitle,
  staffName: entry.staffName,
  action: entry.action,
  actorName: entry.actorName || actor?.name || 'System',
  actorRole: entry.actorRole || actor?.role,
  actorEmail: entry.actorEmail || actor?.email,
  timestamp: entry.timestamp || new Date().toLocaleString(),
  remarks: entry.remarks,
});

export const prependAuditLog = (logs: AuditLog[], log: AuditLog) => [log, ...logs];
