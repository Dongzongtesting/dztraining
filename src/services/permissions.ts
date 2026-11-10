import type { User } from '../types';

export type AdminTab =
  | 'approvals'
  | 'staff-summary'
  | 'rules'
  | 'audit'
  | 'password'
  | 'staff-creation'
  | 'department-settings'
  | 'direct-bulk-entry'
  | 'evaluation-settings';

export const isHrUser = (user: Pick<User, 'role'>) =>
  user.role === 'hr_admin' || user.role === 'hr_agent';

export const isHrAdmin = (user: Pick<User, 'role'>) => user.role === 'hr_admin';

export const getRoleLabel = (role?: User['role']) => {
  if (role === 'hr_admin') return 'HR Admin';
  if (role === 'hr_agent') return 'HR Agent';
  if (role === 'staff') return 'Staff';
  return 'System';
};

export const canAccessAdminTab = (user: Pick<User, 'role'>, tab: AdminTab) => {
  if (!isHrUser(user)) return false;
  if (user.role === 'hr_admin') return true;
  return !['rules', 'password', 'department-settings', 'audit', 'evaluation-settings'].includes(tab);
};

export const canViewAuditLogbook = (user: Pick<User, 'role'>) => user.role === 'hr_admin';
