import React, { useState, useEffect, useRef } from 'react';
import { Navbar } from './components/Navbar';
import { StaffDashboard } from './components/StaffDashboard';
import { AdminDashboard } from './components/AdminDashboard';
import { AnnouncementManager } from './components/AnnouncementManager';
import { PolicyManager } from './components/PolicyManager';
import { ReportsManager } from './components/ReportsManager';
import { Login } from './components/Login';
import { ChangePasswordForm } from './components/ChangePasswordForm';
import { ApiError, announcementApi, announcementAction, authenticateUser, createRemoteRecord, createRemoteRecords, deleteRemoteRecord, evaluationResponseApi, fetchAppState, patchRemoteRecord, saveRemoteCollection, updateOwnNotifications, userApi } from './lib/api';
import { getUserDisplayName } from './utils/displayName';
import { clearCachedAccountData, clearSessionStorage, getSessionToken, SESSION_INVALID_EVENT } from './lib/session';
import { changeAdminPassword, logoutRemoteSession, type AppState } from './lib/api';
import { isUserInactive } from './utils/users';
import { saveCategories, type CourseCategory } from './utils/categories';
import { saveSkillAreas, type SkillArea } from './utils/skillAreas';

import { Language, TRANSLATIONS } from './translations';
import { 
  User, TrainingRecord, TrainingAnnouncement, PolicySection, PointRule, AuditLog, AppNotification, EvaluationTemplate, EvaluationResponse
} from './types';

import { 
  INITIAL_POI_RULES, DEPARTMENTS
} from './initialData';

import { 
  Award, Clock, CheckCircle, HelpCircle, Layers, 
  BookOpen, Megaphone, BarChart4, ClipboardList 
} from 'lucide-react';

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
  const [users, setUsers] = useState<User[]>([]);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const savingRef = useRef(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [collectionVersions, setCollectionVersions] = useState<Record<string, number>>({});
  const [departments, setDepartments] = useState<string[]>([]);

  // Security and access gates state values
  const [pendingSwitchUser, setPendingSwitchUser] = useState<User | null>(null);
  const [enteredGatePassword, setEnteredGatePassword] = useState<string>('');
  const [gateError, setGateError] = useState<string | null>(null);
  // An account signed in with an HR-set temporary password must replace it first.
  const [forcedPasswordUser, setForcedPasswordUser] = useState<User | null>(null);
  const [showChangePassword, setShowChangePassword] = useState(false);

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
    clearSessionStorage();
    setCurrentUser(null);
    setUsers([]);
    setRecords([]);
    setAnnouncements([]);
    setAuditLogs([]);
    setNotifications([]);
    setEvaluationResponses([]);
    setPendingSwitchUser(null);
    setEnteredGatePassword('');
    setActiveNav('dashboard');
  };

  const applyServerState = (remote: AppState) => {
    if (!remote.currentUser || isUserInactive(remote.currentUser)) throw new Error('Please sign in again.');
    setUsers(remote.users);
    setRecords(remote.records);
    setAnnouncements(remote.announcements);
    setPolicies(remote.policies);
    setDepartments(normalizeDepartments(remote.departments));
    setPointRule(remote.pointRule || INITIAL_POI_RULES);
    setAuditLogs(remote.logs);
    setNotifications(remote.notifications);
    setEvaluationTemplates(remote.evaluationTemplates || DEFAULT_EVALUATION_TEMPLATES);
    setEvaluationResponses(remote.evaluationResponses || []);
    setCurrentUser(remote.currentUser);
    setAuthNotice(null);
    setCollectionVersions(remote.collectionVersions);
    if (remote.categories) saveCategories(remote.categories);
    if (remote.skillAreas) saveSkillAreas(remote.skillAreas);
  };

  useEffect(() => {
    let cancelled = false;
    const onInvalidSession = () => {
      clearStoredSession();
      setAuthNotice('登入会话已失效，请重新登入。 Your session is no longer valid. Please sign in again.');
    };
    window.addEventListener(SESSION_INVALID_EVENT, onInvalidSession);
    // Discard passwords and unconfirmed changes cached by older versions.
    clearCachedAccountData();
    const token = getSessionToken();
    if (token) {
      void fetchAppState().then(remote => {
        if (!cancelled && getSessionToken() === token) applyServerState(remote);
      }).catch(() => {
        if (!cancelled && (!getSessionToken() || getSessionToken() === token)) {
          clearStoredSession();
          setAuthNotice('请重新登入以加载已保存的资料。 Please sign in to reload saved data.');
        }
      });
    }
    return () => { cancelled = true; window.removeEventListener(SESSION_INVALID_EVENT, onInvalidSession); };
  }, []);

  // Browser storage is not a database or an authorization source.
  useEffect(() => {
    const listener = (event: StorageEvent) => {
      if (event.key === 'dz_session_token' && !event.newValue) clearStoredSession();
    };
    window.addEventListener('storage',listener);
    return () => window.removeEventListener('storage',listener);
  },[]);

  const runMutation = async (operation: () => Promise<unknown>) => {
    if (savingRef.current) throw new Error('A save is already in progress. Please wait.');
    savingRef.current = true;
    setIsSaving(true);
    setSaveNotice(null);
    const token = getSessionToken();
    try {
      await operation();
      if (getSessionToken() !== token) throw new Error('Your session changed. Reload saved data.');
      try {
        const remote = await fetchAppState();
        if (getSessionToken() === token) applyServerState(remote);
      } catch {
        // The write was confirmed: never invite a duplicate retry just because
        // the subsequent refresh failed.
        setSaveNotice('已保存，但无法刷新画面。请重新加载。 Saved, but the display could not refresh. Please reload.');
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        try { const remote = await fetchAppState(); if (getSessionToken() === token) applyServerState(remote); } catch { /* Keep draft and surface original conflict. */ }
      }
      throw error;
    } finally { savingRef.current = false; setIsSaving(false); }
  };

  const handleChangeUser = (userId: string) => {
    const selected = users.find(u=>u.id===userId && !isUserInactive(u));
    if (!selected || selected.id===currentUser?.id) return;
    setPendingSwitchUser(selected); setEnteredGatePassword(''); setGateError(null);
  };
  const handleVerifyGatePassword = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!pendingSwitchUser) return;
    try {
      const session = await authenticateUser(pendingSwitchUser.email,enteredGatePassword);
      await handleLogin(session.user,session.token);
      setPendingSwitchUser(null); setEnteredGatePassword(''); setGateError(null);
    } catch (error) { setGateError(error instanceof Error ? error.message : 'Unable to sign in.'); }
  };
  const handleUpdateAdminPassword = async (currentPassword:string,newPassword:string) => {
    await changeAdminPassword(currentPassword,newPassword);
    clearStoredSession();
    setAuthNotice('密码已更改，请重新登入。 Password changed. Please sign in again.');
  };
  const handleLogin = async (_user:User,token?:string) => {
    if (!token) throw new Error('A login session is required.');
    if (_user.mustChangePassword) {
      // The server only accepts this session for changing the password.
      clearStoredSession();
      sessionStorage.setItem('dz_session_token',token); localStorage.setItem('dz_session_token',token);
      setForcedPasswordUser(_user);
      return;
    }
    clearCachedAccountData();
    sessionStorage.setItem('dz_session_token',token); localStorage.setItem('dz_session_token',token);
    try {
      const remote = await fetchAppState();
      if (getSessionToken()!==token) return;
      applyServerState(remote); setActiveNav('dashboard');
    } catch (error) {
      if (!getSessionToken() || getSessionToken()===token) clearStoredSession();
      throw error;
    }
  };
  const handleLogout = async () => {
    // Capture the authenticated request before clearing this device's cache.
    const pending = logoutRemoteSession();
    clearStoredSession();
    try { await pending; } catch {
      if (!getSessionToken()) setAuthNotice('此设备已登出，但服务器登出未获确认，旧会话可能在到期前仍有效。 This device signed out, but server sign-out was not confirmed. The previous session may remain valid until it expires.');
    }
  };

  // The server revokes every session of the account after a password change.
  const handleOwnPasswordChanged = () => {
    clearStoredSession();
    setForcedPasswordUser(null);
    setShowChangePassword(false);
    setAuthNotice('密码已更改，请使用新密码重新登入。 Password changed. Please sign in with your new password.');
  };
  const handleCancelForcedPasswordChange = async () => {
    setForcedPasswordUser(null);
    await handleLogout();
  };

  const handleAddStaffAccount = (user:User) => runMutation(()=>userApi.create(user));
  const handleUpdateStaffAccount = (id:string,user:User) => runMutation(()=>userApi.patch(id,user,user.version));
  const handleSetStaffInactive = (id:string,isInactive:boolean) => runMutation(()=>userApi.patch(id,{isInactive},users.find(u=>u.id===id)?.version));
  const handleDeleteStaffAccount = (id:string) => runMutation(()=>userApi.delete(id,users.find(u=>u.id===id)?.version));
  const handleAddDepartment = (name:string) => runMutation(()=>saveRemoteCollection('departments',[...departments,name],collectionVersions.departments));
  const handleUpdateDepartment = (from:string,to:string) => runMutation(()=>saveRemoteCollection('departments',departments.map(d=>d===from?to:d),collectionVersions.departments,{from,to}));
  const handleDeleteDepartment = (name:string) => runMutation(()=>saveRemoteCollection('departments',departments.filter(d=>d!==name),collectionVersions.departments));

  const handleAddOrEditRecord = (record: Omit<TrainingRecord,'id'|'staffName'|'staffEmail'|'department'|'submissionDate'> & {id?:string;requestId?:string}) => runMutation(()=>{
    const {requestId,...data} = record;
    if (data.id) return patchRemoteRecord(data.id,data,data.version);
    return createRemoteRecord({...data,id:requestId || crypto.randomUUID(),staffName:currentUser!.name,staffEmail:currentUser!.email,
      department:currentUser!.department || '',submissionDate:new Date().toISOString().slice(0,10),status:'Pending Verification'});
  });
  const handleDeleteRecord = (id:string) => runMutation(()=>deleteRemoteRecord(id,records.find(r=>r.id===id)?.version));
  const handleVerifyRecord = (id:string,status:'Verified'|'Rejected',remarks:string,adjustedHours?:number) => runMutation(()=>
    patchRemoteRecord(id,{status,remarks,...(adjustedHours===undefined?{}:{duration:adjustedHours})},records.find(r=>r.id===id)?.version));
  const handleEditRecordByAdmin = (id:string,patch:Partial<TrainingRecord>) => runMutation(()=>patchRemoteRecord(id,patch,records.find(r=>r.id===id)?.version));
  const handleAddRecordsByAdmin = (items:TrainingRecord[]) => runMutation(()=>createRemoteRecords(items));
  const handleMarkNotificationsRead = (_email:string) => runMutation(()=>updateOwnNotifications('read'));
  const handleClearNotifications = (_email:string) => runMutation(()=>updateOwnNotifications('clear'));
  const handleUpdatePointRule = (rule:PointRule) => runMutation(()=>saveRemoteCollection('pointRule',rule,collectionVersions.pointRule));
  const handleUpdateCategories = (items:CourseCategory[]) => runMutation(()=>saveRemoteCollection('categories',items,collectionVersions.categories));
  const handleUpdateSkillAreas = (items:SkillArea[]) => runMutation(()=>saveRemoteCollection('skillAreas',items,collectionVersions.skillAreas));

  const handleAddOrEditAnnouncement = (item:Omit<TrainingAnnouncement,'id'> & {id?:string;requestId?:string}) => runMutation(()=>{
    const {requestId,...data} = item;
    if (data.id) return announcementApi.patch(data.id,data,data.version);
    return announcementApi.create({...data,id:requestId || crypto.randomUUID(),registeredStaff:[]});
  });
  const handleArchiveAnnouncement = (id:string) => runMutation(()=>announcementApi.patch(id,{isArchived:!announcements.find(a=>a.id===id)?.isArchived},announcements.find(a=>a.id===id)?.version));
  const handleDeleteAnnouncement = (id:string) => runMutation(()=>announcementApi.delete(id,announcements.find(a=>a.id===id)?.version));
  const handleRegisterAnnouncement = (id:string,_user:User,register:boolean) => runMutation(()=>announcementAction(id,'register',announcements.find(a=>a.id===id)!.version!,{register}));
  const handleRespondAnnouncementAssignment = (id:string,_user:User,status:'Accepted'|'Rejected',reason?:string) =>
    runMutation(()=>announcementAction(id,'respond',announcements.find(a=>a.id===id)!.version!,{status,reason}));
  const handleSaveEvaluationTemplates = (templates:EvaluationTemplate[]) => runMutation(()=>saveRemoteCollection('evaluationTemplates',templates,collectionVersions.evaluationTemplates));
  const handleSubmitEvaluationResponse = (response:EvaluationResponse) => runMutation(()=>{
    const previous = evaluationResponses.find(r=>r.announcementId===response.announcementId && r.staffEmail.toLowerCase()===response.staffEmail.toLowerCase());
    return previous ? evaluationResponseApi.patch(previous.id,{...response,id:previous.id},previous.version) : evaluationResponseApi.create(response);
  });
  const handlePushEvaluationForAnnouncement = (id:string) => runMutation(()=>announcementAction(id,'push-evaluation',announcements.find(a=>a.id===id)!.version!));
  const handleUpdatePolicy = (id:string,patch:Partial<PolicySection>) => runMutation(()=>saveRemoteCollection('policies',policies.map(p=>p.id===id?{...p,...patch}:p),collectionVersions.policies));

  const t = TRANSLATIONS[currentLang];

  if (forcedPasswordUser) {
    return (
      <div className="min-h-screen bg-[#f8fafc]">
        <ChangePasswordForm
          forced
          currentLang={currentLang}
          email={forcedPasswordUser.email}
          onChanged={handleOwnPasswordChanged}
          onCancel={() => { void handleCancelForcedPasswordChange(); }}
        />
      </div>
    );
  }

  if (!currentUser) {
    return (
      <Login
        currentLang={currentLang}
        onLogin={handleLogin}
        usersList={users}
        notice={authNotice}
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
          onChangePassword={() => setShowChangePassword(true)}
        />
        {showChangePassword && (
          <ChangePasswordForm
            currentLang={currentLang}
            onChanged={handleOwnPasswordChanged}
            onCancel={() => setShowChangePassword(false)}
          />
        )}

        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
          
          {saveNotice && <div role="alert" className="rounded-xl bg-amber-50 border border-amber-300 p-4">{saveNotice} <button onClick={()=>window.location.reload()} className="underline">Reload / 重新加载</button></div>}
          {isSaving && <div role="status" className="text-blue-700">保存中，请稍候… Saving, please wait…</div>}
          <fieldset disabled={isSaving} className="min-w-0 space-y-6" aria-busy={isSaving}>
          {/* Navigation and forms are disabled while a server write is pending. */}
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
                onUpdateCategories={handleUpdateCategories}
                onUpdateSkillAreas={handleUpdateSkillAreas}
                onVerifyRecord={handleVerifyRecord}
                onEditRecordByAdmin={handleEditRecordByAdmin}
                onAddRecordsByAdmin={handleAddRecordsByAdmin}
                auditLogs={auditLogs}
                evaluationTemplates={evaluationTemplates}
                onSaveEvaluationTemplates={handleSaveEvaluationTemplates}
                onUpdateAdminPassword={handleUpdateAdminPassword}
                onAddStaffAccount={handleAddStaffAccount}
                onUpdateStaffAccount={handleUpdateStaffAccount}
                onSetStaffInactive={handleSetStaffInactive}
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

          </fieldset>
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
            <span>DONG ZONG TMS</span>
            <span>•</span>
            <span>HTTPS CONNECTION</span>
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
                  {currentLang === 'zh' ? '请输入以下账号的密码以切换身份：' : 'Enter this account’s password to switch identity:'}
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
                  {currentLang === 'zh' ? '身份切换需要重新登入。' : 'Switching accounts requires signing in again.'}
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
                  placeholder={currentLang === 'zh' ? '输入账号密码' : 'Enter the account password'}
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
