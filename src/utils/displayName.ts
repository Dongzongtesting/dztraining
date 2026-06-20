import { User } from '../types';

export const getUserDisplayName = (
  user: { name: string; chineseName?: string },
  language: 'zh' | 'en'
) => {
  if (language === 'zh') {
    return user.chineseName?.trim() || user.name?.trim() || '';
  }

  return user.name?.trim() || user.chineseName?.trim() || '';
};

export const getStaffDisplayName = (
  staffEmail: string,
  fallbackName: string,
  users: User[],
  language: 'zh' | 'en'
) => {
  const normalizedEmail = staffEmail.trim().toLowerCase();
  const matchedUser = users.find(
    (user) => user.email.trim().toLowerCase() === normalizedEmail
  );

  return matchedUser
    ? getUserDisplayName(matchedUser, language)
    : fallbackName;
};
