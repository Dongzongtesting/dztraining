import type { TrainingRecord, User } from '../types';

export const isUserInactive = (user?: Pick<User, 'isInactive'> | null) =>
  user?.isInactive === true;

export const isActiveUser = (user: User) => !isUserInactive(user);

export const isActiveStaff = (user: User) =>
  user.role === 'staff' && isActiveUser(user);

export const getActiveStaffUsers = (users: User[]) =>
  users.filter(isActiveStaff);

export const getActiveStaffEmailSet = (users: User[]) =>
  new Set(getActiveStaffUsers(users).map((user) => user.email.trim().toLowerCase()));

export const isRecordForActiveStaff = (record: Pick<TrainingRecord, 'staffEmail'>, activeStaffEmails: Set<string>) =>
  activeStaffEmails.has(record.staffEmail.trim().toLowerCase());
