const dataKeys = ['dz_active_user', 'dz_users', 'dz_admin_password', 'dz_records', 'dz_announcements', 'dz_logs', 'dz_notifications', 'dz_evaluation_responses', 'dz_evaluation_templates', 'dz_departments', 'dz_rule', 'dz_policies'];
export const SESSION_INVALID_EVENT = 'dz-session-invalid';

export const getSessionToken = () => sessionStorage.getItem('dz_session_token') || localStorage.getItem('dz_session_token') || '';

export function clearCachedAccountData() {
  for (const storage of [localStorage, sessionStorage]) {
    for (const key of dataKeys) storage.removeItem(key);
  }
}

export function clearSessionStorage() {
  clearCachedAccountData();
  localStorage.removeItem('dz_session_token');
  sessionStorage.removeItem('dz_session_token');
}
