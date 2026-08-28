import React, { useState, useEffect } from 'react';
import { Navbar } from './components/Navbar';
import { StaffDashboard } from './components/StaffDashboard';
import { AdminDashboard } from './components/AdminDashboard';
import { AnnouncementManager } from './components/AnnouncementManager';
import { PolicyManager } from './components/PolicyManager';
import { ReportsManager } from './components/ReportsManager';
import { Login } from './components/Login';
import { ApiError, announcementApi, authenticateUser, createRemoteRecord, deleteRemoteRecord, evaluationResponseApi, evaluationTemplateApi, fetchAppState, patchRemoteRecord, saveRemoteCollection, sendMandatoryAnnouncementEmail, type RemoteCollection, userApi } from './lib/api';
import { getUserDisplayName } from './utils/displayName';
import { isUserInactive } from './utils/users';
import { createAuditLog, prependAuditLog } from './services/auditService';
import { applyRecordVerification, stampRecordUpdate } from './services/recordService';
import { updateMandatoryAssignmentResponse } from './services/announcementService';
import { upsertEvaluationResponse } from './services/evaluationService';

import { Language, TRANSLATIONS } from './translations';
import { 
  User, TrainingRecord, TrainingAnnouncement, PolicySection, PointRule, AuditLog, AppNotification, EvaluationTemplate, EvaluationResponse
} from './types';

import { 
  INITIAL_USERS, INITIAL_RECORDS, INITIAL_ANNOUNCEMENTS, 
  INITIAL_POLICIES, INITIAL_POI_RULES, DEPARTMENTS
} from './initialData';

import { 
  Award, Clock, CheckCircle, HelpCircle, Layers, 
  BookOpen, Megaphone, BarChart4, ClipboardList 
} from 'lucide-react';

const REMOTE_STATE_KEYS: Record<string, RemoteCollection> = {
  dz_users: 'users',
  dz_records: 'records',
  dz_announcements: 'announcements',
  dz_policies: 'policies',
  dz_departments: 'departments',
  dz_rule: 'pointRule',
  dz_logs: 'logs',
  dz_notifications: 'notifications',
  dz_evaluation_templates: 'evaluationTemplates',
  dz_evaluation_responses: 'evaluationResponses',
  dz_admin_password: 'adminPassword',
};

const normalizeDepartments = (items: unknown): string[] => {
  if (!Array.isArray(items)) return DEPARTMENTS;
  return items
    .map((item) => {
      if (typeof item === 'string') return item;
      if (item && typeof item === 'object') {
        const possible = item as { name?: unknown; value?: unknown; label?: unknown };
        return String(possible.name || possible.value || possible.label || '').trim();
      }
      return '';
    })
    .filter(Boolean);
};

const DEFAULT_EVALUATION_TEMPLATES: EvaluationTemplate[] = [
  {
    id: 'standard-course-evaluation',
    title: 'Standard Course Evaluation',
    description: 'Default post-training evaluation template',
    createdAt: '2026-01-01',
    questions: [
      { id: 'q1', prompt: 'Overall course satisfaction', type: 'rating' },
      { id: 'q2', prompt: 'Content relevance to my work', type: 'rating' },
      { id: 'q3', prompt: 'Trainer / facilitator effectiveness', type: 'rating' },
      { id: 'q4', prompt: 'What was most useful from this training?', type: 'text' },
      { id: 'q5', prompt: 'Suggestions for improvement', type: 'text' },
    ],
  },
];

export default function App() {
  // Locale Languages and impersonator active user states
  const [currentLang, setLang] = useState<Language>('zh'); // Bilingual Chinese default for Dong Zong
  const [currentUser, setCurrentUser] = useState<User | null>(null); // Start on Login Gate
  const [users, setUsers] = useState<User[]>(INITIAL_USERS);
  const [departments, setDepartments] = useState<string[]>([]);

  // Security and access gates state values
  const [adminPassword, setAdminPassword] = useState<string>('admin123');
  const [pendingSwitchUser, setPendingSwitchUser] = useState<User | null>(null);
  const [enteredGatePassword, setEnteredGatePassword] = useState<string>('');
  const [gateError, setGateError] = useState<string | null>(null);

  // Core synchronized persistent database states
  const [records, setRecords] = useState<TrainingRecord[]>([]);
  const [announcements, setAnnouncements] = useState<TrainingAnnouncement[]>([]);
  const [policies, setPolicies] = useState<PolicySection[]>([]);
  const [pointRule, setPointRule] = useState<PointRule>(INITIAL_POI_RULES);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [evaluationTemplates, setEvaluationTemplates] = useState<EvaluationTemplate[]>([]);
  const [evaluationResponses, setEvaluationResponses] = useState<EvaluationResponse[]>([]);

  // Navigation state (Default active sub-tab)
  const [activeNav, setActiveNav] = useState<'dashboard' | 'announcements' | 'policy' | 'reports'>('dashboard');

  const clearStoredSession = () => {
    clearStoredSession();
  };

  // Load from LocalStorage or fallback to INITIALS on Mount
  useEffect(() => {
    try {
      const cachedRecords = localStorage.getItem('dz_records');
      const cachedAnnouncements = localStorage.getItem('dz_announcements');
      const cachedPolicies = localStorage.getItem('dz_policies');
      const cachedRule = localStorage.getItem('dz_rule');
      const cachedLogs = localStorage.getItem('dz_logs');
      const cachedPassword = localStorage.getItem('dz_admin_password');
      const cachedUsers = localStorage.getItem('dz_users');
      const cachedEvaluationTemplates = localStorage.getItem('dz_evaluation_templates');
      const cachedEvaluationResponses = localStorage.getItem('dz_evaluation_responses');
      const cachedActiveUser = sessionStorage.getItem('dz_active_user') || localStorage.getItem('dz_active_user');

      if (cachedRecords) setRecords(JSON.parse(cachedRecords));
      else setRecords(INITIAL_RECORDS);

      if (cachedAnnouncements) setAnnouncements(JSON.parse(cachedAnnouncements));
      else setAnnouncements(INITIAL_ANNOUNCEMENTS);

      if (cachedPolicies) setPolicies(JSON.parse(cachedPolicies));
      else setPolicies(INITIAL_POLICIES);

      if (cachedRule) setPointRule(JSON.parse(cachedRule));
      else setPointRule(INITIAL_POI_RULES);

      if (cachedLogs) setAuditLogs(JSON.parse(cachedLogs));
      else setAuditLogs([]);

      const cachedNotifications = localStorage.getItem('dz_notifications');
      if (cachedNotifications) setNotifications(JSON.parse(cachedNotifications));
      else setNotifications([]);

      if (cachedEvaluationTemplates) setEvaluationTemplates(JSON.parse(cachedEvaluationTemplates));
      else {
        setEvaluationTemplates(DEFAULT_EVALUATION_TEMPLATES);
        localStorage.setItem('dz_evaluation_templates', JSON.stringify(DEFAULT_EVALUATION_TEMPLATES));
      }

      if (cachedEvaluationResponses) setEvaluationResponses(JSON.parse(cachedEvaluationResponses));
      else setEvaluationResponses([]);

      if (cachedPassword) setAdminPassword(cachedPassword);
      else setAdminPassword('admin123');

      let finalUsers: User[] = [];
      if (cachedUsers) {
        const parsed: User[] = JSON.parse(cachedUsers);
        // Map legacy role 'hr' -> 'hr_admin' or correct details
        const corrected = parsed.map(u => {
          let updated = { ...u };
          // If the role is the obsolete 'hr' string, upgrade to hr_admin
          if (updated.role === 'hr' as any) {
            updated.role = 'hr_admin';
          }
          if (updated.id === 'hr-1') {
            updated.role = 'hr_admin';
            updated.name = 'HR Admin';
            updated.chineseName = '人事处处长';
            updated.email = 'ymlow@dongzong.my';
            updated.password = 'admin123';
          }
          return updated;
        });

        // Ensure all INITIAL_USERS are present (including new hr-2 agent/validator)
        INITIAL_USERS.forEach(initU => {
          if (!corrected.some(u => u.id === initU.id)) {
            corrected.push(initU);
          }
        });

        finalUsers = corrected;
        setUsers(corrected);
        localStorage.setItem('dz_users', JSON.stringify(corrected));
      } else {
        finalUsers = INITIAL_USERS;
        setUsers(INITIAL_USERS);
      }

      const cachedDepts = localStorage.getItem('dz_departments');
      const parsedCachedDepts = cachedDepts ? normalizeDepartments(JSON.parse(cachedDepts)) : DEPARTMENTS;
      if (cachedDepts) {
        setDepartments(parsedCachedDepts);
        localStorage.setItem('dz_departments', JSON.stringify(parsedCachedDepts));
      }
      else {
        setDepartments(DEPARTMENTS);
        localStorage.setItem('dz_departments', JSON.stringify(DEPARTMENTS));
      }

      if (cachedActiveUser) {
        let active = JSON.parse(cachedActiveUser);
        // Correct the active user details
        if (active.role === 'hr' as any) {
          active.role = 'hr_admin';
        }
        if (active.id === 'hr-1') {
          active.role = 'hr_admin';
          active.name = 'HR Admin';
          active.chineseName = '人事处处长';
          active.email = 'ymlow@dongzong.my';
        } else if (active.id === 'hr-2') {
          active.role = 'hr_agent';
          active.name = 'HR Agent - Chan';
          active.chineseName = '曾德华';
          active.email = 'dhchan@dongzong.my';
        }

        // Align active session details with the migrated user registry record
        const matchingDbUser = finalUsers.find(u => u.id === active.id);
        if (matchingDbUser) {
          active = { ...matchingDbUser };
        }

        if (isUserInactive(active)) {
          clearStoredSession();
        } else {
          sessionStorage.setItem('dz_active_user', JSON.stringify(active));
          localStorage.setItem('dz_active_user', JSON.stringify(active));
          setCurrentUser(active);
        }
      } else {
        setCurrentUser(null);
      }

      const bootstrapState = {
        users: finalUsers,
        records: cachedRecords ? JSON.parse(cachedRecords) : INITIAL_RECORDS,
        announcements: cachedAnnouncements ? JSON.parse(cachedAnnouncements) : INITIAL_ANNOUNCEMENTS,
        policies: cachedPolicies ? JSON.parse(cachedPolicies) : INITIAL_POLICIES,
        departments: parsedCachedDepts,
        pointRule: cachedRule ? JSON.parse(cachedRule) : INITIAL_POI_RULES,
        logs: cachedLogs ? JSON.parse(cachedLogs) : [],
        notifications: cachedNotifications ? JSON.parse(cachedNotifications) : [],
        evaluationTemplates: cachedEvaluationTemplates ? JSON.parse(cachedEvaluationTemplates) : DEFAULT_EVALUATION_TEMPLATES,
        evaluationResponses: cachedEvaluationResponses ? JSON.parse(cachedEvaluationResponses) : [],
        adminPassword: cachedPassword ? JSON.parse(cachedPassword) : 'admin123',
      };

      void fetchAppState()
        .then(async (remote) => {
          if (!remote.initialized) {
            await Promise.all(
              Object.entries(bootstrapState).map(([name, value]) =>
                saveRemoteCollection(name as RemoteCollection, value),
              ),
            );
            return;
          }

          setUsers(remote.users);
          setRecords(remote.records);
          setAnnouncements(remote.announcements);
          setPolicies(remote.policies);
          const remoteDepartments = normalizeDepartments(remote.departments);
          setDepartments(remoteDepartments);
          setPointRule(remote.pointRule || INITIAL_POI_RULES);
          setAuditLogs(remote.logs);
          setNotifications(remote.notifications);
          const remoteEvaluationTemplates = remote.evaluationTemplates?.length ? remote.evaluationTemplates : DEFAULT_EVALUATION_TEMPLATES;
          setEvaluationTemplates(remoteEvaluationTemplates);
          setEvaluationResponses(remote.evaluationResponses || []);
          setAdminPassword(remote.adminPassword || 'admin123');

          localStorage.setItem('dz_users', JSON.stringify(remote.users));
          localStorage.setItem('dz_records', JSON.stringify(remote.records));
          localStorage.setItem('dz_announcements', JSON.stringify(remote.announcements));
          localStorage.setItem('dz_policies', JSON.stringify(remote.policies));
          localStorage.setItem('dz_departments', JSON.stringify(remoteDepartments));
          localStorage.setItem('dz_rule', JSON.stringify(remote.pointRule || INITIAL_POI_RULES));
          localStorage.setItem('dz_logs', JSON.stringify(remote.logs));
          localStorage.setItem('dz_notifications', JSON.stringify(remote.notifications));
          localStorage.setItem('dz_evaluation_templates', JSON.stringify(remoteEvaluationTemplates));
          localStorage.setItem('dz_evaluation_responses', JSON.stringify(remote.evaluationResponses || []));
          localStorage.setItem('dz_admin_password', JSON.stringify(remote.adminPassword || 'admin123'));

          if (!remote.evaluationTemplates?.length) {
            await saveRemoteCollection('evaluationTemplates', DEFAULT_EVALUATION_TEMPLATES);
          }
          if (!remote.evaluationResponses) {
            await saveRemoteCollection('evaluationResponses', []);
          }
        })
        .catch((error) => {
          console.warn('Cloud data is unavailable; continuing with the local cache.', error);
        });
    } catch (e) {
      console.warn("Could not load stored data:", e);
      // fallback
      setRecords(INITIAL_RECORDS);
      setAnnouncements(INITIAL_ANNOUNCEMENTS);
      setPolicies(INITIAL_POLICIES);
      setPointRule(INITIAL_POI_RULES);
      setDepartments(DEPARTMENTS);
      setAuditLogs([]);
      setEvaluationTemplates(DEFAULT_EVALUATION_TEMPLATES);
      setEvaluationResponses([]);
      setAdminPassword('admin123');
      setUsers(INITIAL_USERS);
      setCurrentUser(null);
    }
  }, []);

  // Listen for storage events to synchronize database state in real-time across concurrent browser tabs
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (!e.key) return;
      try {
        if (e.key === 'dz_records' && e.newValue) {
          setRecords(JSON.parse(e.newValue));
        }
        else if (e.key === 'dz_users' && e.newValue) {
          const parsedUsers = JSON.parse(e.newValue);
          setUsers(parsedUsers);
          // If our current user's profile got updated in another tab, refresh it
          if (currentUser) {
            const upToDate = parsedUsers.find((u: User) => u.id === currentUser.id);
            if (upToDate && JSON.stringify(upToDate) !== JSON.stringify(currentUser)) {
              if (isUserInactive(upToDate)) {
                clearStoredSession();
                return;
              }
              setCurrentUser(upToDate);
              sessionStorage.setItem('dz_active_user', JSON.stringify(upToDate));
            }
          }
        }
        else if (e.key === 'dz_departments' && e.newValue) {
          setDepartments(normalizeDepartments(JSON.parse(e.newValue)));
        }
        else if (e.key === 'dz_announcements' && e.newValue) {
          setAnnouncements(JSON.parse(e.newValue));
        }
        else if (e.key === 'dz_policies' && e.newValue) {
          setPolicies(JSON.parse(e.newValue));
        }
        else if (e.key === 'dz_rule' && e.newValue) {
          setPointRule(JSON.parse(e.newValue));
        }
        else if (e.key === 'dz_logs' && e.newValue) {
          setAuditLogs(JSON.parse(e.newValue));
        }
        else if (e.key === 'dz_notifications' && e.newValue) {
          setNotifications(JSON.parse(e.newValue));
        }
        else if (e.key === 'dz_evaluation_templates' && e.newValue) {
          setEvaluationTemplates(JSON.parse(e.newValue));
        }
        else if (e.key === 'dz_evaluation_responses' && e.newValue) {
          setEvaluationResponses(JSON.parse(e.newValue));
        }
        else if (e.key === 'dz_admin_password' && e.newValue) {
          setAdminPassword(e.newValue);
        }
      } catch (err) {
        console.warn("Storage sync failed:", err);
      }
    };

    window.addEventListener('storage', handleStorageChange);
    return () => {
      window.removeEventListener('storage', handleStorageChange);
    };
  }, [currentUser]);

  // Save to LocalStorage/SessionStorage whenever state modifies
  const saveState = (key: string, data: any) => {
    try {
      if (key === 'dz_active_user') {
        sessionStorage.setItem(key, JSON.stringify(data));
        localStorage.setItem(key, JSON.stringify(data));
      } else {
        localStorage.setItem(key, JSON.stringify(data));
      }

      const remoteKey = REMOTE_STATE_KEYS[key];
      if (remoteKey) {
        void saveRemoteCollection(remoteKey, data).catch((error) => {
          console.error(`Cloud persistence failed for ${key}:`, error);
        });
      }
    } catch (e) {
      console.error(`Save to storage failed for ${key}:`, e);
    }
  };

  const cacheRecordsLocally = (updatedRecords: TrainingRecord[]) => {
    setRecords(updatedRecords);
    localStorage.setItem('dz_records', JSON.stringify(updatedRecords));
  };

  const upsertCachedRecord = (record: TrainingRecord) => {
    setRecords(currentRecords => {
      const updatedRecords = currentRecords.some(item => item.id === record.id)
        ? currentRecords.map(item => item.id === record.id ? record : item)
        : [record, ...currentRecords];
      localStorage.setItem('dz_records', JSON.stringify(updatedRecords));
      return updatedRecords;
    });
  };

  const removeCachedRecord = (id: string) => {
    setRecords(currentRecords => {
      const updatedRecords = currentRecords.filter(item => item.id !== id);
      localStorage.setItem('dz_records', JSON.stringify(updatedRecords));
      return updatedRecords;
    });
  };

  const handleRecordApiError = (error: unknown) => {
    if (error instanceof ApiError && error.status === 401) {
      clearStoredSession();
      alert(currentLang === 'zh'
        ? '登入会话已过期或已失效。请重新登入后再保存。'
        : 'Your sign-in session expired or became invalid. Please sign in again before saving.');
      return;
    }
    const message = error instanceof Error ? error.message : 'Record sync failed';
    alert(currentLang === 'zh'
      ? `培训记录同步失败：${message}`
      : `Training record sync failed: ${message}`);
  };

  const cacheUsersLocally = (updatedUsers: User[]) => {
    setUsers(updatedUsers);
    localStorage.setItem('dz_users', JSON.stringify(updatedUsers));
  };

  const upsertCachedUser = (user: User) => {
    setUsers(currentUsers => {
      const updatedUsers = currentUsers.some(item => item.id === user.id)
        ? currentUsers.map(item => item.id === user.id ? user : item)
        : [...currentUsers, user];
      localStorage.setItem('dz_users', JSON.stringify(updatedUsers));
      return updatedUsers;
    });
  };

  const cacheAnnouncementsLocally = (updatedAnnouncements: TrainingAnnouncement[]) => {
    setAnnouncements(updatedAnnouncements);
    localStorage.setItem('dz_announcements', JSON.stringify(updatedAnnouncements));
  };

  const upsertCachedAnnouncement = (announcement: TrainingAnnouncement) => {
    setAnnouncements(currentAnnouncements => {
      const updatedAnnouncements = currentAnnouncements.some(item => item.id === announcement.id)
        ? currentAnnouncements.map(item => item.id === announcement.id ? announcement : item)
        : [announcement, ...currentAnnouncements];
      localStorage.setItem('dz_announcements', JSON.stringify(updatedAnnouncements));
      return updatedAnnouncements;
    });
  };

  const cacheEvaluationTemplatesLocally = (templates: EvaluationTemplate[]) => {
    setEvaluationTemplates(templates);
    localStorage.setItem('dz_evaluation_templates', JSON.stringify(templates));
  };

  const cacheEvaluationResponsesLocally = (responses: EvaluationResponse[]) => {
    setEvaluationResponses(responses);
    localStorage.setItem('dz_evaluation_responses', JSON.stringify(responses));
  };

  const handleItemApiError = (error: unknown) => {
    if (error instanceof ApiError && error.status === 401) {
      clearStoredSession();
      alert(currentLang === 'zh'
        ? '登入会话已过期或已失效。请重新登入后再保存。'
        : 'Your sign-in session expired or became invalid. Please sign in again before saving.');
      return;
    }
    const message = error instanceof Error ? error.message : 'Item sync failed';
    alert(currentLang === 'zh' ? `资料同步失败：${message}` : `Data sync failed: ${message}`);
  };

  const appendAuditLog = (
    entry: Omit<AuditLog, 'id' | 'timestamp' | 'actorName'> & {
      id?: string;
      timestamp?: string;
      actorName?: string;
      actorRole?: User['role'];
      actorEmail?: string;
    },
    actorOverride?: User
  ) => {
    const actor = actorOverride || currentUser;
    const log = createAuditLog(entry, actor);
    const updatedLogs = prependAuditLog(auditLogs, log);
    setAuditLogs(updatedLogs);
    saveState('dz_logs', updatedLogs);
  };

  // Switcher callback for testing multiple profiles
  const handleChangeUser = (userId: string) => {
    const selectedUser = users.find(u => u.id === userId);
    if (selectedUser) {
      if (selectedUser.role === 'hr_admin' || selectedUser.role === 'hr_agent') {
        if (currentUser && currentUser.id === selectedUser.id) return;
        setPendingSwitchUser(selectedUser);
        setEnteredGatePassword('');
        setGateError(null);
      } else {
        setCurrentUser(selectedUser);
        saveState('dz_active_user', selectedUser);
        if (activeNav === 'reports') {
          setActiveNav('dashboard');
        }
      }
    }
  };

  const handleVerifyGatePassword = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (enteredGatePassword === adminPassword) {
      if (pendingSwitchUser) {
        try {
          const session = await authenticateUser(pendingSwitchUser.email, enteredGatePassword);
          sessionStorage.setItem('dz_session_token', session.token);
          localStorage.setItem('dz_session_token', session.token);
          setCurrentUser(session.user);
          saveState('dz_active_user', session.user);
          setPendingSwitchUser(null);
          setEnteredGatePassword('');
          setGateError(null);
        } catch (error) {
          setGateError(error instanceof Error ? error.message : currentLang === 'zh' ? '无法建立安全登入会话。' : 'Unable to create a secure login session.');
        }
      }
    } else {
      setGateError(currentLang === 'zh' ? '※ 管理员验证密码不正确，请重试或向人事主管查询！' : 'Invalid administrator passcode. Please try again or consult with your unit head.');
    }
  };

  const handleUpdateAdminPassword = (newPass: string) => {
    setAdminPassword(newPass);
    saveState('dz_admin_password', newPass);
  };

  const handleLogin = (user: User, token?: string) => {
    if (token) {
      sessionStorage.setItem('dz_session_token', token);
      localStorage.setItem('dz_session_token', token);
    }
    setCurrentUser(user);
    saveState('dz_active_user', user);
    appendAuditLog({
      recordId: 'AUTH',
      recordTitle: 'User Login',
      staffName: user.name,
      action: 'Login',
      actorName: user.name,
      actorRole: user.role,
      actorEmail: user.email,
      remarks: `${user.role.toUpperCase()} account signed in.`
    }, user);

    void fetchAppState()
      .then((remote) => {
        if (!remote.initialized) return;
        const remoteDepartments = normalizeDepartments(remote.departments);
        const remoteEvaluationTemplates = remote.evaluationTemplates?.length ? remote.evaluationTemplates : DEFAULT_EVALUATION_TEMPLATES;

        setUsers(remote.users);
        setRecords(remote.records);
        setAnnouncements(remote.announcements);
        setPolicies(remote.policies);
        setDepartments(remoteDepartments);
        setPointRule(remote.pointRule || INITIAL_POI_RULES);
        setAuditLogs(remote.logs);
        setNotifications(remote.notifications);
        setEvaluationTemplates(remoteEvaluationTemplates);
        setEvaluationResponses(remote.evaluationResponses || []);
        setAdminPassword(remote.adminPassword || 'admin123');

        localStorage.setItem('dz_users', JSON.stringify(remote.users));
        localStorage.setItem('dz_records', JSON.stringify(remote.records));
        localStorage.setItem('dz_announcements', JSON.stringify(remote.announcements));
        localStorage.setItem('dz_policies', JSON.stringify(remote.policies));
        localStorage.setItem('dz_departments', JSON.stringify(remoteDepartments));
        localStorage.setItem('dz_rule', JSON.stringify(remote.pointRule || INITIAL_POI_RULES));
        localStorage.setItem('dz_logs', JSON.stringify(remote.logs));
        localStorage.setItem('dz_notifications', JSON.stringify(remote.notifications));
        localStorage.setItem('dz_evaluation_templates', JSON.stringify(remoteEvaluationTemplates));
        localStorage.setItem('dz_evaluation_responses', JSON.stringify(remote.evaluationResponses || []));
        localStorage.setItem('dz_admin_password', JSON.stringify(remote.adminPassword || 'admin123'));
      })
      .catch((error) => {
        console.warn('Cloud data refresh after login failed; continuing with local cache.', error);
      });
  };

  const handleLogout = () => {
    if (currentUser) {
      appendAuditLog({
        recordId: 'AUTH',
        recordTitle: 'User Logout',
        staffName: currentUser.name,
        action: 'Logout',
        remarks: `${currentUser.role.toUpperCase()} account signed out.`
      });
    }
    setCurrentUser(null);
    localStorage.removeItem('dz_active_user');
    sessionStorage.removeItem('dz_active_user');
    localStorage.removeItem('dz_session_token');
    sessionStorage.removeItem('dz_session_token');
  };

  const handleAddStaffAccount = (newUser: User) => {
    const updatedUsers = [...users, newUser];
    cacheUsersLocally(updatedUsers);
    void userApi.create(newUser).then(({ item }) => upsertCachedUser(item)).catch(handleItemApiError);
    appendAuditLog({
      recordId: newUser.id,
      recordTitle: `Created account: ${newUser.email}`,
      staffName: newUser.name,
      action: 'Manage Account',
      remarks: `Account created with role ${newUser.role}.`
    });
  };

  const handleUpdateStaffAccount = (id: string, updatedUser: User) => {
    const oldUser = users.find(user => user.id === id);
    const updated = users.map(u => u.id === id ? updatedUser : u);
    cacheUsersLocally(updated);
    void userApi.patch(id, updatedUser, oldUser?.version).then(({ item }) => upsertCachedUser(item)).catch(handleItemApiError);
    appendAuditLog({
      recordId: id,
      recordTitle: `Updated account: ${updatedUser.email}`,
      staffName: updatedUser.name,
      action: 'Manage Account',
      remarks: `Account profile updated. Role: ${updatedUser.role}.`
    });

    // If current logged-in user is updated, refresh their state
    if (currentUser && currentUser.id === id) {
      setCurrentUser(updatedUser);
      saveState('dz_active_user', updatedUser);
    }
  };

  const handleDeleteStaffAccount = (id: string) => {
    const deletedUser = users.find(u => u.id === id);
    const updated = users.filter(u => u.id !== id);
    cacheUsersLocally(updated);
    void userApi.delete(id, deletedUser?.version).catch(handleItemApiError);
    appendAuditLog({
      recordId: id,
      recordTitle: `Deleted account: ${deletedUser?.email || id}`,
      staffName: deletedUser?.name || 'Unknown account',
      action: 'Manage Account',
      remarks: 'Account removed from active user registry.'
    });
  };

  const handleAddDepartment = (newDept: string) => {
    const updated = [...departments, newDept];
    setDepartments(updated);
    saveState('dz_departments', updated);

    // Audit Log for creating a department
    const log: AuditLog = {
      id: `audit-dept-add-${Date.now()}`,
      recordId: 'N/A',
      recordTitle: `Created: ${newDept}`,
      staffName: 'System Core',
      action: 'Manage Departments' as any,
      actorName: currentUser?.name || 'HR Admin',
      actorRole: currentUser?.role,
      actorEmail: currentUser?.email,
      timestamp: new Date().toLocaleString(),
      remarks: `New administrative unit entered: "${newDept}"`
    };
    const updatedLogs = [log, ...auditLogs];
    setAuditLogs(updatedLogs);
    saveState('dz_logs', updatedLogs);
  };

  const handleUpdateDepartment = (oldDeptName: string, newDeptName: string) => {
    const updated = departments.map(d => d === oldDeptName ? newDeptName : d);
    setDepartments(updated);
    saveState('dz_departments', updated);

    // Dynamic cascade updates to user rosters
    const updatedUsers = users.map(u => u.department === oldDeptName ? { ...u, department: newDeptName } : u);
    cacheUsersLocally(updatedUsers);
    updatedUsers
      .filter(user => user.department === newDeptName && users.find(existing => existing.id === user.id)?.department === oldDeptName)
      .forEach(user => {
        const previous = users.find(existing => existing.id === user.id);
        void userApi.patch(user.id, user, previous?.version).then(({ item }) => upsertCachedUser(item)).catch(handleItemApiError);
      });

    // Dynamic cascade updates to history records
    const updatedRecords = records.map(r => r.department === oldDeptName ? { ...r, department: newDeptName } : r);
    cacheRecordsLocally(updatedRecords);
    updatedRecords
      .filter(record => record.department === newDeptName && records.find(existing => existing.id === record.id)?.department === oldDeptName)
      .forEach(record => {
        const previous = records.find(existing => existing.id === record.id);
        void patchRemoteRecord(record.id, record, previous?.version).then(({ record: savedRecord }) => upsertCachedRecord(savedRecord)).catch(handleRecordApiError);
      });

    // Hot session reload if current session is part of this department
    if (currentUser && currentUser.department === oldDeptName) {
      const updatedCurr = { ...currentUser, department: newDeptName };
      setCurrentUser(updatedCurr);
      saveState('dz_active_user', updatedCurr);
    }

    // Audit Log for renaming a department
    const log: AuditLog = {
      id: `audit-dept-edit-${Date.now()}`,
      recordId: 'N/A',
      recordTitle: `Renamed: ${oldDeptName} -> ${newDeptName}`,
      staffName: 'System Core',
      action: 'Manage Departments' as any,
      actorName: currentUser?.name || 'HR Admin',
      actorRole: currentUser?.role,
      actorEmail: currentUser?.email,
      timestamp: new Date().toLocaleString(),
      remarks: `Averaged department re-tagged. Successfully updated related user logins and prior verified entries.`
    };
    const updatedLogs = [log, ...auditLogs];
    setAuditLogs(updatedLogs);
    saveState('dz_logs', updatedLogs);
  };

  const handleDeleteDepartment = (deptName: string) => {
    const updated = departments.filter(d => d !== deptName);
    setDepartments(updated);
    saveState('dz_departments', updated);

    // Audit Log for removing a department
    const log: AuditLog = {
      id: `audit-dept-del-${Date.now()}`,
      recordId: 'N/A',
      recordTitle: `Deleted: ${deptName}`,
      staffName: 'System Core',
      action: 'Manage Departments' as any,
      actorName: currentUser?.name || 'HR Admin',
      actorRole: currentUser?.role,
      actorEmail: currentUser?.email,
      timestamp: new Date().toLocaleString(),
      remarks: `Department unit permanently cleared from HR active directory registries.`
    };
    const updatedLogs = [log, ...auditLogs];
    setAuditLogs(updatedLogs);
    saveState('dz_logs', updatedLogs);
  };

  // --- ACTIONS: STAFF ---
  const handleAddOrEditRecord = (
    newRecord: Omit<TrainingRecord, 'id' | 'staffName' | 'staffEmail' | 'department' | 'submissionDate'> & {
      id?: string;
      storageKey?: string;
      storageUrl?: string;
    }
  ) => {
    if (newRecord.id) {
      // EDIT existing
      const existingRecord = records.find(r => r.id === newRecord.id);
      if (!existingRecord) return;
      const updatedRecord = stampRecordUpdate({
        ...existingRecord,
        title: newRecord.title,
        organiser: newRecord.organiser,
        type: newRecord.type,
        date: newRecord.date,
        endDate: newRecord.endDate,
        duration: newRecord.duration,
        venue: newRecord.venue,
        description: newRecord.description,
        skillArea: newRecord.skillArea,
        lecturer: newRecord.lecturer,
        trainingTime: newRecord.trainingTime,
        fileName: newRecord.fileName || existingRecord.fileName,
        fileSize: newRecord.fileSize || existingRecord.fileSize,
        fileData: newRecord.fileData !== undefined ? newRecord.fileData : existingRecord.fileData,
        storageKey: newRecord.storageKey !== undefined ? newRecord.storageKey : existingRecord.storageKey,
        storageUrl: newRecord.storageUrl !== undefined ? newRecord.storageUrl : existingRecord.storageUrl,
        status: 'Pending Verification' as const
      });
      cacheRecordsLocally(records.map(r => r.id === newRecord.id ? updatedRecord : r));
      void patchRemoteRecord(newRecord.id, updatedRecord, existingRecord.version).then(({ record }) => {
        upsertCachedRecord(record);
      }).catch(handleRecordApiError);
      appendAuditLog({
        recordId: newRecord.id,
        recordTitle: newRecord.title,
        staffName: currentUser.name,
        action: 'Submit Record',
        remarks: `Staff edited training record and resubmitted for verification. Previous title: ${existingRecord?.title || 'N/A'}.`
      });
    } else {
      // CREATE brand new
      const recordToAdd: TrainingRecord = stampRecordUpdate({
        id: `rec-${Date.now()}`,
        staffName: currentUser.name,
        staffEmail: currentUser.email,
        department: currentUser.department,
        title: newRecord.title,
        organiser: newRecord.organiser,
        type: newRecord.type,
        date: newRecord.date,
        endDate: newRecord.endDate,
        duration: newRecord.duration,
        venue: newRecord.venue,
        description: newRecord.description,
        skillArea: newRecord.skillArea,
        lecturer: newRecord.lecturer,
        trainingTime: newRecord.trainingTime,
        fileName: newRecord.fileName || 'credential_certificate.pdf',
        fileSize: newRecord.fileSize || '380 KB',
        fileData: newRecord.fileData,
        storageKey: newRecord.storageKey,
        storageUrl: newRecord.storageUrl,
        submissionDate: new Date().toISOString().split('T')[0],
        status: 'Pending Verification'
      });
      const updated = [recordToAdd, ...records];
      cacheRecordsLocally(updated);
      void createRemoteRecord(recordToAdd).then(({ record }) => {
        upsertCachedRecord(record);
      }).catch(handleRecordApiError);
      appendAuditLog({
        recordId: recordToAdd.id,
        recordTitle: recordToAdd.title,
        staffName: recordToAdd.staffName,
        action: 'Submit Record',
        remarks: `Staff submitted a training record for HR verification. Duration: ${recordToAdd.duration} hours.`
      });
    }
  };

  const handleDeleteRecord = (id: string) => {
    const deletedRecord = records.find(r => r.id === id);
    const filtered = records.filter(r => r.id !== id);
    cacheRecordsLocally(filtered);
    void deleteRemoteRecord(id, deletedRecord?.version).catch(handleRecordApiError);
    appendAuditLog({
      recordId: id,
      recordTitle: deletedRecord?.title || id,
      staffName: deletedRecord?.staffName || currentUser.name,
      action: 'Delete Record',
      remarks: `Training record deleted by ${currentUser.role}.`
    });
  };

  // --- ACTIONS: HR ADMIN VERIFICATION ---
  const handleVerifyRecord = (
    id: string, 
    status: 'Verified' | 'Rejected', 
    remarks: string,
    adjustedHours?: number
  ) => {
    // Audit actions
    const oldRecord = records.find(r => r.id === id);
    if (!oldRecord) return;
    const finalRemarks = remarks.trim();
    if (status === 'Rejected' && !finalRemarks) {
      alert(currentLang === 'zh'
        ? 'HR 驳回职员培训申报时必须填写原因。'
        : 'HR must enter a rejection reason before returning a staff training submission.');
      return;
    }

    const actionText = status === 'Verified' ? 'Verify' : 'Reject';

    const log: AuditLog = {
      id: `audit-${Date.now()}`,
      recordId: id,
      recordTitle: oldRecord.title,
      staffName: oldRecord.staffName,
      action: actionText as any,
      actorName: currentUser.name,
      actorRole: currentUser.role,
      actorEmail: currentUser.email,
      timestamp: new Date().toLocaleString(),
      remarks: finalRemarks
    };

    const updatedLogs = [log, ...auditLogs];
    setAuditLogs(updatedLogs);
    saveState('dz_logs', updatedLogs);

    // Create an AppNotification to instantly alert the staff member
    const newNotif: AppNotification = {
      id: `notif-${Date.now()}`,
      userEmail: oldRecord.staffEmail,
      titleZh: status === 'Rejected' ? '❌ 申报审核未通过（学时申请已退回）' : '✅ 申报学时已被通过入账！',
      titleEn: status === 'Rejected' ? '❌ Submission Rejected (Returned for Correction)' : '✅ Submission Approved and Verified!',
      messageZh: status === 'Rejected' 
        ? `您的培训学时申请《${oldRecord.title}》已被管理员退回。审查意见：${finalRemarks}`
        : `您的培训学时申请《${oldRecord.title}》已被管理员审核通过。`,
      messageEn: status === 'Rejected' 
        ? `Your claim for "${oldRecord.title}" was returned by the HR Admin. Remarks: "${finalRemarks}"`
        : `Your claim for "${oldRecord.title}" was verified and approved by the HR Admin.`,
      recordId: id,
      recordTitle: oldRecord.title,
      timestamp: new Date().toLocaleString(),
      isRead: false,
      type: status === 'Rejected' ? 'rejected' : 'verified'
    };

    const updatedNotifications = [newNotif, ...notifications];
    setNotifications(updatedNotifications);
    saveState('dz_notifications', updatedNotifications);

    const updatedRecords = records.map(r => {
      if (r.id === id) {
        return {
          ...applyRecordVerification(r, status === 'Verified' ? 'Verified' : 'Rejected', finalRemarks, adjustedHours)
        };
      }
      return r;
    });

    const verifiedRecord = updatedRecords.find(record => record.id === id);
    cacheRecordsLocally(updatedRecords);
    if (verifiedRecord) {
      void patchRemoteRecord(id, verifiedRecord, oldRecord.version).then(({ record }) => {
        upsertCachedRecord(record);
      }).catch(handleRecordApiError);
    }
  };

  const handleMarkNotificationsRead = (email: string) => {
    const updated = notifications.map(n => n.userEmail.toLowerCase() === email.toLowerCase() ? { ...n, isRead: true } : n);
    setNotifications(updated);
    saveState('dz_notifications', updated);
    appendAuditLog({
      recordId: 'NOTIFICATIONS',
      recordTitle: 'Notifications marked as read',
      staffName: currentUser.name,
      action: 'Notification',
      remarks: `Notifications marked as read for ${email}.`
    });
  };

  const handleClearNotifications = (email: string) => {
    const updated = notifications.filter(n => n.userEmail.toLowerCase() !== email.toLowerCase());
    setNotifications(updated);
    saveState('dz_notifications', updated);
    appendAuditLog({
      recordId: 'NOTIFICATIONS',
      recordTitle: 'Notifications cleared',
      staffName: currentUser.name,
      action: 'Notification',
      remarks: `Notifications cleared for ${email}.`
    });
  };

  // Direct edit incorrect training data by Admin when necessary
  const handleEditRecordByAdmin = (id: string, updatedFields: Partial<TrainingRecord>) => {
    const oldRecord = records.find(r => r.id === id);
    if (!oldRecord) return;

    const log: AuditLog = {
      id: `audit-edit-${Date.now()}`,
      recordId: id,
      recordTitle: updatedFields.title || oldRecord.title,
      staffName: oldRecord.staffName,
      action: 'Edit Data',
      actorName: currentUser.currentUser?.name || currentUser.name,
      actorRole: currentUser.role,
      actorEmail: currentUser.email,
      timestamp: new Date().toLocaleString(),
      remarks: `Direct data correction: Duration altered to ${updatedFields.duration}h`
    };

    const updatedLogs = [log, ...auditLogs];
    setAuditLogs(updatedLogs);
    saveState('dz_logs', updatedLogs);

    const updated = records.map(r => {
      if (r.id === id) {
        return {
          ...r,
          ...updatedFields,
          updatedAt: new Date().toISOString()
        };
      }
      return r;
    });
    const editedRecord = updated.find(record => record.id === id);
    cacheRecordsLocally(updated);
    if (editedRecord) {
      void patchRemoteRecord(id, editedRecord, oldRecord.version).then(({ record }) => {
        upsertCachedRecord(record);
      }).catch(handleRecordApiError);
    }
  };

  const handleAddRecordsByAdmin = (newRecords: TrainingRecord[]) => {
    const updated = [...newRecords, ...records];
    cacheRecordsLocally(updated);
    newRecords.forEach(record => {
      void createRemoteRecord(record).then(({ record: savedRecord }) => {
        upsertCachedRecord(savedRecord);
      }).catch(handleRecordApiError);
    });

    // Create audit logs for each record
    let updatedLogs = [...auditLogs];
    newRecords.forEach(rec => {
      const log: AuditLog = {
        id: `audit-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        recordId: rec.id,
        recordTitle: rec.title,
        staffName: rec.staffName,
        action: 'Verify',
        actorName: currentUser?.name || 'HR Admin',
        actorRole: currentUser?.role,
        actorEmail: currentUser?.email,
        timestamp: new Date().toLocaleString(),
        remarks: 'Admin Direct Entry / Bulk Entry'
      };
      updatedLogs.unshift(log);
    });
    setAuditLogs(updatedLogs);
    saveState('dz_logs', updatedLogs);

    // Create notification alerts for each record
    let updatedNotifs = [...notifications];
    newRecords.forEach(rec => {
      const notif: AppNotification = {
        id: `notif-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        userEmail: rec.staffEmail,
        titleZh: '📢 管理员直录学时入账',
        titleEn: '📢 Direct Credit by Admin',
        messageZh: `管理员为您录入了学时项目《${rec.title}》（${rec.duration}学时，状态：${rec.status === 'Verified' ? '已核实' : '待核实'}）。`,
        messageEn: `The administrator added training record "${rec.title}" (${rec.duration} hrs, status: ${rec.status === 'Verified' ? 'Verified' : 'Pending'}).`,
        recordId: rec.id,
        recordTitle: rec.title,
        timestamp: new Date().toLocaleString(),
        isRead: false,
        type: 'verified'
      };
      updatedNotifs.unshift(notif);
    });
    setNotifications(updatedNotifs);
    saveState('dz_notifications', updatedNotifs);
  };

  // Rule configuration updates
  const handleUpdatePointRule = (rule: PointRule) => {
    setPointRule(rule);
    saveState('dz_rule', rule);
  };

  // --- ACTIONS: ANNOUNCEMENTS ---
  const createMandatoryAnnouncementNotifications = (
    announcement: TrainingAnnouncement,
    existingNotifications: AppNotification[]
  ) => {
    if (!announcement.isMandatory || !announcement.assignedStaff?.length) {
      return existingNotifications;
    }

    const notificationBaseId = `mandatory-ann-${announcement.id}`;
    const remainingNotifications = existingNotifications.filter(
      notification => notification.recordId !== notificationBaseId
    );
    const assignmentNotifications: AppNotification[] = announcement.assignedStaff.map((staff) => ({
      id: `notif-${notificationBaseId}-${staff.email}-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      userEmail: staff.email,
      titleZh: '📌 HR 指定必修培训',
      titleEn: '📌 Mandatory Training Assigned',
      messageZh: `HR 已指定您参加培训《${announcement.title}》。请进入“最新培训资讯”接受或拒绝，并在拒绝时填写原因。`,
      messageEn: `HR assigned you to mandatory training "${announcement.title}". Please open Upcoming Opportunities to accept or reject with a reason.`,
      recordId: notificationBaseId,
      recordTitle: announcement.title,
      timestamp: new Date().toLocaleString(),
      isRead: false,
      type: 'general'
    }));

    return [...assignmentNotifications, ...remainingNotifications];
  };

  const sendMandatoryAnnouncementEmails = (announcement: TrainingAnnouncement) => {
    if (!announcement.isMandatory || !announcement.assignedStaff?.length) {
      return;
    }

    void sendMandatoryAnnouncementEmail({
      subject: `Mandatory training assigned: ${announcement.title}`,
      title: announcement.title,
      date: announcement.date,
      time: announcement.time,
      venue: announcement.venue,
      deadline: announcement.deadline,
      recipients: announcement.assignedStaff.map((staff) => ({
        email: staff.email,
        name: staff.name,
        chineseName: staff.chineseName,
      })),
    }).then((result) => {
      if (result.skipped > 0) {
        console.warn(`Mandatory announcement email skipped for ${result.skipped} recipient(s): ${result.reason || 'provider unavailable'}`);
      }
    }).catch((error) => {
      console.error('Mandatory announcement email delivery failed:', error);
    });
  };

  const handleAddOrEditAnnouncement = (
    newAnn: Omit<TrainingAnnouncement, 'id'> & { id?: string }
  ) => {
    if (newAnn.id) {
      let updatedAnnouncement: TrainingAnnouncement | null = null;
      const updated = announcements.map(a => {
        if (a.id === newAnn.id) {
          updatedAnnouncement = {
            ...a,
            title: newAnn.title,
            date: newAnn.date,
            time: newAnn.time,
            venue: newAnn.venue,
            organiser: newAnn.organiser,
            targetParticipants: newAnn.targetParticipants,
            category: newAnn.category,
            skillArea: newAnn.skillArea,
            capacityLimit: newAnn.capacityLimit,
            isMandatory: newAnn.isMandatory,
            evaluationTemplateId: newAnn.evaluationTemplateId,
            evaluationPushedAt: newAnn.evaluationPushedAt ?? a.evaluationPushedAt,
            isCourseCompleted: newAnn.isCourseCompleted ?? a.isCourseCompleted,
            assignedStaff: newAnn.assignedStaff,
            deadline: newAnn.deadline,
            registrationLink: newAnn.registrationLink,
            contactPerson: newAnn.contactPerson,
            description: newAnn.description
          };
          return updatedAnnouncement;
        }
        return a;
      });
      cacheAnnouncementsLocally(updated);
      if (updatedAnnouncement) {
        void announcementApi.patch(updatedAnnouncement.id, updatedAnnouncement, announcements.find(item => item.id === updatedAnnouncement!.id)?.version)
          .then(({ item }) => upsertCachedAnnouncement(item))
          .catch(handleItemApiError);
        const updatedNotifications = createMandatoryAnnouncementNotifications(updatedAnnouncement, notifications);
        setNotifications(updatedNotifications);
        saveState('dz_notifications', updatedNotifications);
        sendMandatoryAnnouncementEmails(updatedAnnouncement);
        appendAuditLog({
          recordId: updatedAnnouncement.id,
          recordTitle: updatedAnnouncement.title,
          staffName: 'Course participants',
          action: 'Manage Announcement',
          remarks: `Training announcement updated. Mandatory: ${updatedAnnouncement.isMandatory ? 'Yes' : 'No'}.`
        });
      }
    } else {
      const annToAdd: TrainingAnnouncement = {
        ...newAnn,
        id: `ann-${Date.now()}`
      };
      const updated = [annToAdd, ...announcements];
      cacheAnnouncementsLocally(updated);
      void announcementApi.create(annToAdd).then(({ item }) => upsertCachedAnnouncement(item)).catch(handleItemApiError);
      const updatedNotifications = createMandatoryAnnouncementNotifications(annToAdd, notifications);
      setNotifications(updatedNotifications);
      saveState('dz_notifications', updatedNotifications);
      sendMandatoryAnnouncementEmails(annToAdd);
      appendAuditLog({
        recordId: annToAdd.id,
        recordTitle: annToAdd.title,
        staffName: 'Course participants',
        action: 'Manage Announcement',
        remarks: `Training announcement published. Mandatory: ${annToAdd.isMandatory ? 'Yes' : 'No'}.`
      });
    }
  };

  const handleArchiveAnnouncement = (id: string) => {
    const targetAnnouncement = announcements.find(a => a.id === id);
    const updated = announcements.map(a => {
      if (a.id === id) {
        return { ...a, isArchived: !a.isArchived };
      }
      return a;
    });
    const archivedAnnouncement = updated.find(item => item.id === id);
    cacheAnnouncementsLocally(updated);
    if (archivedAnnouncement) {
      void announcementApi.patch(id, archivedAnnouncement, targetAnnouncement?.version)
        .then(({ item }) => upsertCachedAnnouncement(item))
        .catch(handleItemApiError);
    }
    appendAuditLog({
      recordId: id,
      recordTitle: targetAnnouncement?.title || id,
      staffName: 'Course participants',
      action: 'Manage Announcement',
      remarks: `Training announcement ${targetAnnouncement?.isArchived ? 'restored' : 'archived'}.`
    });
  };

  const handleDeleteAnnouncement = (id: string) => {
    const deletedAnnouncement = announcements.find(a => a.id === id);
    const filtered = announcements.filter(a => a.id !== id);
    cacheAnnouncementsLocally(filtered);
    void announcementApi.delete(id, deletedAnnouncement?.version).catch(handleItemApiError);
    appendAuditLog({
      recordId: id,
      recordTitle: deletedAnnouncement?.title || id,
      staffName: 'Course participants',
      action: 'Manage Announcement',
      remarks: 'Training announcement deleted.'
    });
  };

  const handleRegisterAnnouncement = (annId: string, user: User, isRegistering: boolean) => {
    const targetAnnouncement = announcements.find(a => a.id === annId);
    const updated = announcements.map(a => {
      if (a.id === annId) {
        const currentStaffList = a.registeredStaff || [];
        let newStaffList;
        if (isRegistering) {
          if (currentStaffList.some(s => s.email.toLowerCase() === user.email.toLowerCase())) {
            return a;
          }
          newStaffList = [
            ...currentStaffList,
            {
              email: user.email,
              name: user.name,
              chineseName: user.chineseName,
              department: user.department,
              staffNo: user.staffNo,
              timestamp: new Date().toLocaleString()
            }
          ];
        } else {
          newStaffList = currentStaffList.filter(s => s.email.toLowerCase() !== user.email.toLowerCase());
        }
        return {
          ...a,
          registeredStaff: newStaffList
        };
      }
      return a;
    });
    const updatedAnnouncement = updated.find(item => item.id === annId);
    cacheAnnouncementsLocally(updated);
    if (updatedAnnouncement) {
      void announcementApi.patch(annId, updatedAnnouncement, targetAnnouncement?.version)
        .then(({ item }) => upsertCachedAnnouncement(item))
        .catch(handleItemApiError);
    }
    appendAuditLog({
      recordId: annId,
      recordTitle: targetAnnouncement?.title || annId,
      staffName: user.name,
      action: 'Register Training',
      actorName: user.name,
      actorRole: user.role,
      actorEmail: user.email,
      remarks: `${user.name} ${isRegistering ? 'registered for' : 'withdrew from'} this training announcement.`
    }, user);
  };

  const handleRespondAnnouncementAssignment = (
    annId: string,
    user: User,
    status: 'Accepted' | 'Rejected',
    reason?: string
  ) => {
    const updated = announcements.map(a => {
      if (a.id !== annId) return a;
      return updateMandatoryAssignmentResponse(a, user, status, reason);
    });
    const previousAnnouncement = announcements.find(item => item.id === annId);
    const updatedAnnouncement = updated.find(item => item.id === annId);
    cacheAnnouncementsLocally(updated);
    if (updatedAnnouncement) {
      void announcementApi.patch(annId, updatedAnnouncement, previousAnnouncement?.version)
        .then(({ item }) => upsertCachedAnnouncement(item))
        .catch(handleItemApiError);
    }
    appendAuditLog({
      recordId: annId,
      recordTitle: announcements.find(a => a.id === annId)?.title || annId,
      staffName: user.name,
      action: 'Mandatory Response',
      actorName: user.name,
      actorRole: user.role,
      actorEmail: user.email,
      remarks: `Mandatory training response: ${status}${reason ? `; reason: ${reason}` : ''}.`
    }, user);
  };

  const handleSaveEvaluationTemplates = (templates: EvaluationTemplate[]) => {
    const previousIds = new Set(evaluationTemplates.map(template => template.id));
    const nextIds = new Set(templates.map(template => template.id));
    cacheEvaluationTemplatesLocally(templates);
    templates.forEach((template) => {
      const previous = evaluationTemplates.find(item => item.id === template.id);
      const request = previousIds.has(template.id)
        ? evaluationTemplateApi.patch(template.id, template, previous?.version)
        : evaluationTemplateApi.create(template);
      void request.catch(handleItemApiError);
    });
    evaluationTemplates
      .filter(template => !nextIds.has(template.id))
      .forEach(template => {
        void evaluationTemplateApi.delete(template.id, template.version).catch(handleItemApiError);
      });
    appendAuditLog({
      recordId: 'EVALUATION_TEMPLATES',
      recordTitle: 'Evaluation Template Settings',
      staffName: 'Course participants',
      action: 'Manage Announcement',
      remarks: `Evaluation templates saved. Total templates: ${templates.length}.`
    });
  };

  const handleSubmitEvaluationResponse = (response: EvaluationResponse) => {
    const updated = upsertEvaluationResponse(evaluationResponses, response);
    cacheEvaluationResponsesLocally(updated);
    const previous = evaluationResponses.find(item =>
      item.announcementId === response.announcementId &&
      item.staffEmail.toLowerCase() === response.staffEmail.toLowerCase()
    );
    const request = previous
      ? evaluationResponseApi.patch(previous.id, response, previous.version)
      : evaluationResponseApi.create(response);
    void request.catch(handleItemApiError);
    appendAuditLog({
      recordId: response.announcementId,
      recordTitle: response.announcementTitle,
      staffName: response.staffName,
      action: 'Submit Evaluation',
      actorName: response.staffName,
      actorRole: 'staff',
      actorEmail: response.staffEmail,
      remarks: 'Staff submitted course evaluation response.'
    });
  };

  const getEvaluationTargetStaff = (announcement: TrainingAnnouncement) => {
    const source = announcement.isMandatory && announcement.assignedStaff?.length
      ? announcement.assignedStaff.filter(staff => staff.status !== 'Rejected')
      : announcement.registeredStaff || [];
    return source.map((staff) => ({
      email: staff.email,
      name: staff.name,
      chineseName: staff.chineseName,
      department: staff.department,
      staffNo: staff.staffNo,
    }));
  };

  const handlePushEvaluationForAnnouncement = (announcementId: string) => {
    const targetAnnouncement = announcements.find(ann => ann.id === announcementId);
    if (!targetAnnouncement || !targetAnnouncement.evaluationTemplateId) return;

    const pushedAt = new Date().toLocaleString();
    const targetStaff = getEvaluationTargetStaff(targetAnnouncement);
    const updatedAnnouncements = announcements.map(ann => ann.id === announcementId
      ? {
          ...ann,
          isCourseCompleted: true,
          evaluationPushedAt: pushedAt,
          evaluationDistributedCount: targetStaff.length,
          evaluationRecipientEmails: targetStaff.map(staff => staff.email.toLowerCase())
        }
      : ann
    );
    const updatedAnnouncement = updatedAnnouncements.find(item => item.id === announcementId);
    cacheAnnouncementsLocally(updatedAnnouncements);
    if (updatedAnnouncement) {
      void announcementApi.patch(announcementId, updatedAnnouncement, targetAnnouncement.version)
        .then(({ item }) => upsertCachedAnnouncement(item))
        .catch(handleItemApiError);
    }

    const existingWithoutCourseEval = notifications.filter(
      notification => notification.recordId !== `eval-${announcementId}`
    );
    const evaluationNotifications: AppNotification[] = targetStaff.map((staff) => ({
      id: `notif-eval-${announcementId}-${staff.email}-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      userEmail: staff.email,
      titleZh: '📝 培训评价表待填写',
      titleEn: '📝 Training Evaluation Pending',
      messageZh: `课程《${targetAnnouncement.title}》已完成。请进入“最新培训资讯”填写培训评价表。`,
      messageEn: `Course "${targetAnnouncement.title}" has been completed. Please open Upcoming Opportunities to submit the evaluation form.`,
      recordId: `eval-${announcementId}`,
      recordTitle: targetAnnouncement.title,
      timestamp: pushedAt,
      isRead: false,
      type: 'general'
    }));
    const updatedNotifications = [...evaluationNotifications, ...existingWithoutCourseEval];
    setNotifications(updatedNotifications);
    saveState('dz_notifications', updatedNotifications);
    appendAuditLog({
      recordId: announcementId,
      recordTitle: targetAnnouncement.title,
      staffName: 'Evaluation recipients',
      action: 'Push Evaluation',
      remarks: `Evaluation form pushed to ${targetStaff.length} staff member(s).`
    });
  };

  // --- ACTIONS: POLICIES ---
  const handleUpdatePolicy = (id: string, updatedFields: Partial<PolicySection>) => {
    const updated = policies.map(p => {
      if (p.id === id) {
        return {
          ...p,
          ...updatedFields
        };
      }
      return p;
    });
    setPolicies(updated);
    saveState('dz_policies', updated);
    appendAuditLog({
      recordId: id,
      recordTitle: 'Training Policy',
      staffName: 'All accounts',
      action: 'Update Policy',
      remarks: `Policy section updated: ${id}.`
    });
  };

  const t = TRANSLATIONS[currentLang];

  if (!currentUser) {
    return (
      <Login 
        currentLang={currentLang}
        onLogin={handleLogin}
        usersList={users}
        adminPassword={adminPassword}
        onLangChange={setLang}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#f8fafc] text-slate-800 antialiased flex flex-col justify-between">
      <div>
        {/* Bilingual Navbar & impersonation controller */}
        <Navbar 
          currentLang={currentLang}
          setLang={setLang}
          currentUser={currentUser}
          usersList={users}
          onChangeUser={handleChangeUser}
          onLogout={handleLogout}
        />

        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
          
          {/* Primary View Switcher Navigation Tab bar - Styled in Bento Grid aesthetic */}
          <div className="flex bg-slate-100 p-1.5 rounded-3xl border border-slate-200/80 overflow-x-auto">
            <button
              onClick={() => setActiveNav('dashboard')}
              className={`flex-1 py-3 px-4 rounded-2xl text-center text-xs md:text-sm font-bold tracking-wide transition duration-150 flex items-center justify-center space-x-2 whitespace-nowrap ${
                activeNav === 'dashboard'
                  ? 'bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-sm'
                  : 'text-slate-600 hover:text-blue-700 hover:bg-white'
              }`}
            >
              <Layers className="w-4 h-4" />
              <span>{(currentUser.role === 'hr_admin' || currentUser.role === 'hr_agent') ? (currentLang === 'zh' ? '核实工作台' : 'Verification Desk') : t.dashboard}</span>
            </button>
            <button
              onClick={() => setActiveNav('announcements')}
              className={`flex-1 py-3 px-4 rounded-2xl text-center text-xs md:text-sm font-bold tracking-wide transition duration-150 flex items-center justify-center space-x-2 whitespace-nowrap ${
                activeNav === 'announcements'
                  ? 'bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-sm'
                  : 'text-slate-600 hover:text-blue-700 hover:bg-white'
              }`}
            >
              <Megaphone className="w-4 h-4" />
              <span>{t.upcomingTraining}</span>
            </button>
            <button
              onClick={() => setActiveNav('policy')}
              className={`flex-1 py-3 px-4 rounded-2xl text-center text-xs md:text-sm font-bold tracking-wide transition duration-150 flex items-center justify-center space-x-2 whitespace-nowrap ${
                activeNav === 'policy'
                  ? 'bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-sm'
                  : 'text-slate-600 hover:text-blue-700 hover:bg-white'
              }`}
            >
              <BookOpen className="w-4 h-4" />
              <span>{t.trainingPolicy}</span>
            </button>
            {(currentUser.role === 'hr_admin' || currentUser.role === 'hr_agent') && (
              <button
                onClick={() => setActiveNav('reports')}
                className={`flex-1 py-3 px-4 rounded-2xl text-center text-xs md:text-sm font-bold tracking-wide transition duration-150 flex items-center justify-center space-x-2 whitespace-nowrap ${
                  activeNav === 'reports'
                    ? 'bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-sm'
                    : 'text-slate-600 hover:text-blue-700 hover:bg-white'
                }`}
              >
                <BarChart4 className="w-4 h-4" />
                <span>{currentLang === 'zh' ? '统计报表中心' : t.generateReports}</span>
              </button>
            )}
          </div>

          {activeNav === 'dashboard' && (
            (currentUser.role === 'hr_admin' || currentUser.role === 'hr_agent') ? (
              <AdminDashboard 
                currentLang={currentLang}
                currentUser={currentUser}
                records={records}
                users={users}
                pointRule={pointRule}
                onUpdatePointRule={handleUpdatePointRule}
                onVerifyRecord={handleVerifyRecord}
                onEditRecordByAdmin={handleEditRecordByAdmin}
                onAddRecordsByAdmin={handleAddRecordsByAdmin}
                auditLogs={auditLogs}
                evaluationTemplates={evaluationTemplates}
                onSaveEvaluationTemplates={handleSaveEvaluationTemplates}
                adminPassword={adminPassword}
                onUpdateAdminPassword={handleUpdateAdminPassword}
                onAddStaffAccount={handleAddStaffAccount}
                onUpdateStaffAccount={handleUpdateStaffAccount}
                onDeleteStaffAccount={handleDeleteStaffAccount}
                departments={departments}
                onAddDepartment={handleAddDepartment}
                onUpdateDepartment={handleUpdateDepartment}
                onDeleteDepartment={handleDeleteDepartment}
              />
            ) : (
              <StaffDashboard 
                currentLang={currentLang}
                currentUser={currentUser}
                records={records}
                pointRule={pointRule}
                onSubmitRecord={handleAddOrEditRecord}
                onDeleteRecord={handleDeleteRecord}
                notifications={notifications}
                onMarkNotificationsRead={handleMarkNotificationsRead}
                onClearNotifications={handleClearNotifications}
              />
            )
          )}

          {activeNav === 'announcements' && (
            <AnnouncementManager 
              currentLang={currentLang}
              currentUser={currentUser}
              users={users}
              announcements={announcements}
              evaluationTemplates={evaluationTemplates}
              evaluationResponses={evaluationResponses}
              onAddAnnouncement={handleAddOrEditAnnouncement}
              onArchiveAnnouncement={handleArchiveAnnouncement}
              onDeleteAnnouncement={handleDeleteAnnouncement}
              onRegisterAnnouncement={handleRegisterAnnouncement}
              onRespondAnnouncementAssignment={handleRespondAnnouncementAssignment}
              onSubmitEvaluationResponse={handleSubmitEvaluationResponse}
              onPushEvaluation={handlePushEvaluationForAnnouncement}
            />
          )}

          {activeNav === 'policy' && (
            <PolicyManager 
              currentLang={currentLang}
              currentUser={currentUser}
              policies={policies}
              onUpdatePolicy={handleUpdatePolicy}
            />
          )}

          {activeNav === 'reports' && (currentUser.role === 'hr_admin' || currentUser.role === 'hr_agent') && (
            <ReportsManager 
              currentLang={currentLang}
              currentUser={currentUser}
              records={records}
              users={users}
              pointRule={pointRule}
              announcements={announcements}
              evaluationTemplates={evaluationTemplates}
              evaluationResponses={evaluationResponses}
            />
          )}

        </main>
      </div>

      {/* FOOTER */}
      <footer className="bg-slate-900 text-slate-400 text-xs py-8 border-t border-slate-800 mt-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center sm:text-left flex flex-col sm:flex-row justify-between items-center gap-4">
          <div>
            <p className="font-bold text-slate-100 uppercase tracking-wider text-[10px] mb-1">
              {t.appName}
            </p>
            <p className="text-slate-500 font-mono">
              © 2026 United Chinese School Committees' Association of Malaysia (Dong Zong 董总). All rights reserved.
            </p>
          </div>
          <div className="flex items-center space-x-5 font-mono text-[10px] uppercase">
            <span>ISO 9001 COMPLIANT</span>
            <span>•</span>
            <span>DATA ENCRYPTED</span>
            <span>•</span>
            <span className="text-blue-700 font-extrabold bg-white rounded px-2 py-0.5">DZ-TMS-V2</span>
          </div>
        </div>
      </footer>

      {/* SECURITY ACCESS PASSWORD GATE MODAL */}
      {pendingSwitchUser && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-md flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-md w-full overflow-hidden transform transition duration-300 scale-100">
            {/* Header branding */}
            <div className="bg-gradient-to-r from-blue-700 to-indigo-800 text-white px-6 py-5 flex items-center justify-between">
              <div className="flex items-center space-x-2.5">
                <span className="text-xl">🔒</span>
                <div>
                  <h3 className="text-sm font-bold uppercase tracking-wider">
                    {currentLang === 'zh' ? '安全身份验证' : 'Identity Verification Gate'}
                  </h3>
                  <p className="text-[10px] text-blue-200 font-medium">
                    {currentLang === 'zh' ? '必须配置的管理员认证权限' : 'Requires security credential access authorization'}
                  </p>
                </div>
              </div>
              <button 
                onClick={() => { setPendingSwitchUser(null); setEnteredGatePassword(''); setGateError(null); }}
                className="p-1 hover:bg-white/10 rounded-lg text-slate-200 hover:text-white"
              >
                ✕
              </button>
            </div>

            {/* Input body field */}
            <form onSubmit={handleVerifyGatePassword} className="p-6 space-y-4">
              <div className="text-xs text-slate-600 space-y-1.5 leading-relaxed">
                <p>
                  {currentLang === 'zh' ? '您正在尝试切换进入具有管理及审核权限的账号：' : 'You are attempting to grant credentials for a restricted Administrator session:'}
                </p>
                <div className="bg-slate-50 border border-slate-100 p-3 rounded-xl flex items-center space-x-2.5 my-2">
                  <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-xs uppercase">
                    {pendingSwitchUser.name.charAt(0)}
                  </div>
                  <div>
                    <div className="font-extrabold text-slate-800 text-xs">
                      {getUserDisplayName(pendingSwitchUser, currentLang)}
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono font-bold">
                      {pendingSwitchUser.email} • {currentLang === 'zh' ? '人事处管理员' : 'HR Unit Admin'}
                    </div>
                  </div>
                </div>
                <p>
                  {currentLang === 'zh' ? '请输入管理员专用控制密码以允许访问。' : 'Please authenticate with the security system passcode to allow authorized session access.'}
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[10px] font-bold uppercase text-slate-500 tracking-wider">
                  {currentLang === 'zh' ? '管理员审核密码' : 'HR Admin Access Passcode'}
                </label>
                <input
                  type="password"
                  required
                  autoFocus
                  placeholder={currentLang === 'zh' ? '输入密码（默认：admin123）' : 'Enter passcode (default: admin123)'}
                  value={enteredGatePassword}
                  onChange={(e) => setEnteredGatePassword(e.target.value)}
                  className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-blue-600 transition font-mono"
                />
              </div>

              {gateError && (
                <div className="bg-rose-50 border border-rose-250 text-rose-800 text-[11px] font-semibold p-3 rounded-xl animate-shake">
                  {gateError}
                </div>
              )}

              <div className="flex space-x-2 pt-2">
                <button
                  type="button"
                  onClick={() => { setPendingSwitchUser(null); setEnteredGatePassword(''); setGateError(null); }}
                  className="flex-1 border border-slate-200 text-slate-600 font-bold py-2.5 rounded-xl text-xs hover:bg-slate-50 hover:text-slate-800 transition"
                >
                  {currentLang === 'zh' ? '取消' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="flex-1 bg-blue-600 hover:bg-blue-700 text-white font-bold py-2.5 rounded-xl text-xs transition shadow-md active:scale-95"
                >
                  {currentLang === 'zh' ? '验证登录' : 'Verify Authorization'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
