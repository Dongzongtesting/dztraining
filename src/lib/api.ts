import type {
  AppNotification,
  AuditLog,
  EvaluationResponse,
  EvaluationTemplate,
  PointRule,
  PolicySection,
  TrainingAnnouncement,
  TrainingRecord,
  User,
} from '../types';
import { clearSessionStorage, getSessionToken, SESSION_INVALID_EVENT } from './session';
import type { CourseCategory } from '../utils/categories';
import type { SkillArea } from '../utils/skillAreas';

export interface AppState {
  initialized: boolean;
  users: User[];
  records: TrainingRecord[];
  announcements: TrainingAnnouncement[];
  policies: PolicySection[];
  departments: string[];
  logs: AuditLog[];
  notifications: AppNotification[];
  evaluationTemplates: EvaluationTemplate[];
  evaluationResponses: EvaluationResponse[];
  pointRule: PointRule | null;
  currentUser?: User;
  collectionVersions: Record<string, number>;
  categories?: CourseCategory[];
  skillAreas?: SkillArea[];
}

export type RemoteCollection =
  | 'categories'
  | 'skillAreas'
  | 'users'
  | 'records'
  | 'announcements'
  | 'policies'
  | 'departments'
  | 'logs'
  | 'notifications'
  | 'evaluationTemplates'
  | 'evaluationResponses'
  | 'pointRule'
  | 'adminPassword';

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

const request = async <T>(url: string, options?: RequestInit): Promise<T> => {
  const headers = new Headers(options?.headers);
  const sessionToken = getSessionToken();
  if (sessionToken) {
    headers.set('authorization', `Bearer ${sessionToken}`);
  }

  const response = await fetch(url, {
    ...options,
    headers,
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => null) as { error?: string } | null;
    if (response.status === 401 && url !== '/api/auth/login' && sessionToken && getSessionToken() === sessionToken) {
      clearSessionStorage();
      window.dispatchEvent(new Event(SESSION_INVALID_EVENT));
    }
    throw new ApiError(detail?.error || `Request failed (${response.status})`, response.status);
  }
  return response.json() as Promise<T>;
};

export const fetchAppState = () => request<AppState>('/api/state');

export const logoutRemoteSession = () => request<{ok:true}>('/api/auth/logout',{method:'POST'});

export const changeAdminPassword = (currentPassword: string, newPassword: string) =>
  request<{ ok: true }>('/api/auth/admin-password', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ currentPassword, newPassword }),
  });

// Replaces the signed-in account's own password; the server then revokes all
// of that account's sessions, so the caller must sign in again.
export const changeOwnPassword = (currentPassword: string, newPassword: string) =>
  request<{ ok: true }>('/api/auth/password', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ currentPassword, newPassword }),
  });

export const authenticateUser = (email: string, password: string) =>
  request<{ ok: true; user: User; token: string; expiresAt: number; mustChangePassword?: boolean }>('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });

export const saveRemoteCollection = (name: RemoteCollection, value: unknown, expectedVersion: number, rename?: {from:string;to:string}) =>
  request<{ ok: true }>(`/api/state/${name}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({value,expectedVersion,rename}),
  });

export const createRemoteRecord = (record: TrainingRecord) =>
  request<{ ok: true; record: TrainingRecord }>('/api/records', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(record),
  });

export const createRemoteRecords = (records: TrainingRecord[]) => request<{ok:true;records:TrainingRecord[]}>('/api/records/bulk',{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({records}),
});
export const announcementAction = (id: string, action: string, expectedVersion: number, detail: Record<string,unknown> = {}) =>
  request<{ok:true;item:TrainingAnnouncement}>('/api/announcements/'+encodeURIComponent(id),{
    method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({action,expectedVersion,...detail}),
  });
export const updateOwnNotifications = (action: 'read'|'clear') => request<{ok:true}>('/api/notifications/'+action,{method:'POST'});

export const patchRemoteRecord = (id: string, patch: Partial<TrainingRecord>, expectedVersion?: number) =>
  request<{ ok: true; record: TrainingRecord }>(`/api/records/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ patch, expectedVersion }),
  });

export const deleteRemoteRecord = (id: string, expectedVersion?: number) =>
  request<{ ok: true }>(`/api/records/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expectedVersion }),
  });

const createItemApi = <T extends { id: string }>(resource: string) => ({
  create: (item: T) =>
    request<{ ok: true; item: T }>(`/api/${resource}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(item),
    }),
  patch: (id: string, patch: Partial<T>, expectedVersion?: number) =>
    request<{ ok: true; item: T }>(`/api/${resource}/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ patch, expectedVersion }),
    }),
  delete: (id: string, expectedVersion?: number) =>
    request<{ ok: true }>(`/api/${resource}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ expectedVersion }),
    }),
});

export const userApi = createItemApi<User>('users');
export const announcementApi = createItemApi<TrainingAnnouncement>('announcements');
export const evaluationTemplateApi = createItemApi<EvaluationTemplate>('evaluation-templates');
export const evaluationResponseApi = createItemApi<EvaluationResponse>('evaluation-responses');

export const fetchBackup = () =>
  request<AppState & { exportedAt: string; backupVersion: string }>('/api/backup');

export const uploadAttachment = async (file: File) =>
  request<{
    key: string;
    url: string;
    name: string;
    size: number;
    contentType: string;
  }>('/api/files', {
    method: 'POST',
    headers: {
      'content-type': file.type || 'application/octet-stream',
      'x-file-name': encodeURIComponent(file.name),
    },
    body: file,
  });

// The server derives recipients and content from the stored mandatory course.
export const sendMandatoryAnnouncementEmail = (payload: { announcementId: string }) =>
  request<{ ok: true; sent: number; skipped: number; reason?: string }>('/api/email/mandatory-announcement', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
