// An explicit allowlist keeps stored credentials out of every browser response.
export function publicUser(user: Record<string, unknown>) {
  const fields = ['id', 'version', 'name', 'chineseName', 'email', 'role', 'department', 'targetPoints', 'staffNo', 'isInactive', 'mustChangePassword'];
  return Object.fromEntries(fields.filter(key => key in user).map(key => [key, user[key]]));
}
