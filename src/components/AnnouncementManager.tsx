import React, { useState } from 'react';
import { confirmSave } from '../lib/confirmed-save';
import { TRANSLATIONS, Language } from '../translations';
import { User, TrainingAnnouncement, EvaluationTemplate, EvaluationResponse } from '../types';
import { getUserDisplayName } from '../utils/displayName';
import { getSkillAreas, getSkillAreaLabel } from '../utils/skillAreas';
import { getActiveStaffUsers } from '../utils/users';
import { formatValidationErrors, validateAnnouncementForm } from '../services/formValidationService';
import { 
  Megaphone, Calendar, MapPin, UserCheck, Anchor, Link2,
  Plus, Edit, Archive, Eye, Trash2, X, Users, AlertCircle, BookmarkCheck
} from 'lucide-react';

interface AnnouncementManagerProps {
  currentLang: Language;
  currentUser: User;
  users: User[];
  announcements: TrainingAnnouncement[];
  evaluationTemplates: EvaluationTemplate[];
  evaluationResponses: EvaluationResponse[];
  onAddAnnouncement: (ann: Omit<TrainingAnnouncement, 'id'> & { id?: string; requestId?: string }) => Promise<void>;
  onArchiveAnnouncement: (id: string) => Promise<void>;
  onDeleteAnnouncement: (id: string) => Promise<void>;
  onRegisterAnnouncement: (annId: string, user: User, isRegistering: boolean) => Promise<void>;
  onRespondAnnouncementAssignment: (annId: string, user: User, status: 'Accepted' | 'Rejected', reason?: string) => Promise<void>;
  onSubmitEvaluationResponse: (response: EvaluationResponse) => Promise<void>;
  onPushEvaluation: (announcementId: string) => Promise<void>;
}

export const AnnouncementManager: React.FC<AnnouncementManagerProps> = ({
  currentLang,
  currentUser,
  users,
  announcements,
  evaluationTemplates,
  evaluationResponses,
  onAddAnnouncement,
  onArchiveAnnouncement,
  onDeleteAnnouncement,
  onRegisterAnnouncement,
  onRespondAnnouncementAssignment,
  onSubmitEvaluationResponse,
  onPushEvaluation
}) => {
  const t = TRANSLATIONS[currentLang];
  const isHr = currentUser.role === 'hr_admin' || currentUser.role === 'hr_agent';

  // Tabs
  const [activeSubTab, setActiveSubTab] = useState<'active' | 'archived'>('active');

  // Form states (Add/Edit)
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingVersion, setEditingVersion] = useState<number | undefined>();
  const [requestId,setRequestId] = useState(()=>crypto.randomUUID());
  
  const [formTitle, setFormTitle] = useState('');
  const [formDate, setFormDate] = useState('');
  const [formTime, setFormTime] = useState('');
  const [formVenue, setFormVenue] = useState('');
  const [formOrganiser, setFormOrganiser] = useState('');
  const [formTarget, setFormTarget] = useState('');
  const [formSkillArea, setFormSkillArea] = useState(() => getSkillAreas()[0]?.id || 'communication');
  const [formCapacityLimit, setFormCapacityLimit] = useState<number>(0);
  const [formIsMandatory, setFormIsMandatory] = useState(false);
  const [formAssignedUserIds, setFormAssignedUserIds] = useState<string[]>([]);
  const [formEvaluationTemplateId, setFormEvaluationTemplateId] = useState('');
  const [formDeadline, setFormDeadline] = useState('');
  const [formRegLink, setFormRegLink] = useState('');
  const [formContact, setFormContact] = useState('');
  const [formDesc, setFormDesc] = useState('');

  // Simulation signup feedback states
  const [viewingAnn, setViewingAnn] = useState<TrainingAnnouncement | null>(null);
  const [evaluatingAnn, setEvaluatingAnn] = useState<TrainingAnnouncement | null>(null);
  const [evaluationAnswers, setEvaluationAnswers] = useState<Record<string, string | number>>({});
  const staffUsers = getActiveStaffUsers(users);

  const canViewAnnouncement = (announcement: TrainingAnnouncement) => {
    if (isHr) return true;
    if (!announcement.isMandatory) return true;
    return !!announcement.assignedStaff?.some(
      staff => staff.email.toLowerCase() === currentUser.email.toLowerCase()
    );
  };

  // Filter lists
  const visibleAnnouncements = announcements.filter(canViewAnnouncement);
  const activeAnnouncements = visibleAnnouncements.filter(a => !a.isArchived);
  const archivedAnnouncements = visibleAnnouncements.filter(a => a.isArchived);
  const listToUse = activeSubTab === 'active' ? activeAnnouncements : archivedAnnouncements;

  // Open Form for Adding
  const openAddForm = () => {
    setRequestId(crypto.randomUUID());
    setEditingId(null);
    setFormTitle('');
    setFormDate('');
    setFormTime('');
    setFormVenue('');
    setFormOrganiser('');
    setFormTarget('');
    setFormSkillArea(getSkillAreas()[0]?.id || 'communication');
    setFormCapacityLimit(0);
    setFormIsMandatory(false);
    setFormAssignedUserIds([]);
    setFormEvaluationTemplateId(evaluationTemplates[0]?.id || '');
    setFormDeadline('');
    setFormRegLink('');
    setFormContact('');
    setFormDesc('');
    setShowFormModal(true);
  };

  // Open Form for Editing
  const openEditForm = (ann: TrainingAnnouncement) => {
    setEditingVersion(ann.version);
    setEditingId(ann.id);
    setFormTitle(ann.title);
    setFormDate(ann.date);
    setFormTime(ann.time);
    setFormVenue(ann.venue);
    setFormOrganiser(ann.organiser);
    setFormTarget(ann.targetParticipants);
    setFormSkillArea(ann.skillArea || getSkillAreas()[0]?.id || 'communication');
    setFormCapacityLimit(ann.capacityLimit || 0);
    setFormIsMandatory(!!ann.isMandatory);
    const activeStaffEmails = new Set(staffUsers.map(staff => staff.email.toLowerCase()));
    setFormAssignedUserIds((ann.assignedStaff || [])
      .map(staff => staff.email)
      .filter(email => activeStaffEmails.has(email.toLowerCase())));
    setFormEvaluationTemplateId(ann.evaluationTemplateId || evaluationTemplates[0]?.id || '');
    setFormDeadline(ann.deadline);
    setFormRegLink(ann.registrationLink);
    setFormContact(ann.contactPerson);
    setFormDesc(ann.description);
    setShowFormModal(true);
  };

  // Form submit
  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErrors = validateAnnouncementForm({
      title: formTitle,
      date: formDate,
      deadline: formDeadline,
      registrationLink: formRegLink,
      capacityLimit: Number(formCapacityLimit),
      isMandatory: formIsMandatory,
      assignedUserIds: formAssignedUserIds,
    }, currentLang);
    if (validationErrors.length > 0) {
      alert(formatValidationErrors(validationErrors));
      return;
    }
    if (!formTitle || !formDate || !formDeadline) return;

    if (!await confirmSave(() => onAddAnnouncement({
      id: editingId || undefined,
      requestId,
      version: editingId ? editingVersion : undefined,
      title: formTitle,
      date: formDate,
      time: formTime || '09:00 - 17:00',
      venue: formVenue || 'N/A',
      organiser: formOrganiser || 'Dong Zong Unit',
      targetParticipants: formTarget || 'All Staff',
      category: 'General',
      skillArea: formSkillArea,
      capacityLimit: formCapacityLimit > 0 ? formCapacityLimit : undefined,
      isMandatory: formIsMandatory,
      evaluationTemplateId: formEvaluationTemplateId || undefined,
      assignedStaff: formAssignedUserIds.map((id) => {
        const staff = staffUsers.find(user => (user.id || user.email) === id || user.email === id);
        const existing = announcements
          .find(ann => ann.id === editingId)
          ?.assignedStaff
          ?.find(item => item.email.toLowerCase() === (staff?.email || id).toLowerCase());
        return existing || {
          email: staff?.email || id,
          name: staff?.name || id,
          chineseName: staff?.chineseName,
          department: staff?.department,
          staffNo: staff?.staffNo,
          status: 'Assigned' as const,
          timestamp: new Date().toLocaleString()
        };
      }),
      deadline: formDeadline,
      registrationLink: formRegLink || 'https://forms.dongzong.my',
      contactPerson: formContact || 'HR Officer',
      description: formDesc || '',
      isArchived: activeSubTab === 'archived' // retain status
    }))) return;

    setShowFormModal(false);
  };

  // Register or cancel registration for the event
  const handleRegisterSimulation = async (id: string) => {
    const ann = announcements.find(a => a.id === id);
    if (!ann) return;
    
    const isCurrentlyRegistered = ann.registeredStaff?.some(s => s.email.toLowerCase() === currentUser.email.toLowerCase()) || false;
    const isFull = !!ann.capacityLimit && (ann.registrationCount ?? ann.registeredStaff?.length ?? 0) >= ann.capacityLimit;
    if (!isCurrentlyRegistered && isFull) {
      alert(currentLang === 'zh' ? '此课程报名名额已满。' : 'This course has reached its staff limit.');
      return;
    }
    if (!await confirmSave(() => onRegisterAnnouncement(id, currentUser, !isCurrentlyRegistered))) return;

    if (isCurrentlyRegistered) {
      alert(currentLang === 'zh' ? '您已撤销对本项培训的登记。' : 'Registration interest cancelled.');
    } else {
      alert(currentLang === 'zh' ? '登记已保存。' : 'Your registration has been saved.');
    }
  };

  const handleAssignmentResponse = async (ann: TrainingAnnouncement, status: 'Accepted' | 'Rejected') => {
    let reason = '';
    if (status === 'Rejected') {
      reason = window.prompt(currentLang === 'zh' ? '请输入拒绝参加原因：' : 'Please enter the reason for rejecting this assigned training:')?.trim() || '';
      if (!reason) {
        alert(currentLang === 'zh' ? '拒绝指定培训必须填写原因。' : 'A rejection reason is required.');
        return;
      }
    }
    await confirmSave(() => onRespondAnnouncementAssignment(ann.id, currentUser, status, reason));
  };

  const hasSubmittedEvaluation = (announcementId: string) =>
    evaluationResponses.some(
      response => response.announcementId === announcementId && response.staffEmail.toLowerCase() === currentUser.email.toLowerCase()
    );

  const openEvaluationForm = (ann: TrainingAnnouncement) => {
    setEvaluatingAnn(ann);
    setEvaluationAnswers({});
  };

  const submitEvaluation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evaluatingAnn?.evaluationTemplateId) return;
    const template = evaluationTemplates.find(item => item.id === evaluatingAnn.evaluationTemplateId);
    if (!template) return;
    const missing = template.questions.find(question => evaluationAnswers[question.id] === undefined || evaluationAnswers[question.id] === '');
    if (missing) {
      alert(currentLang === 'zh' ? '请完整填写所有评价问题。' : 'Please complete all evaluation questions.');
      return;
    }

    if (!await confirmSave(() => onSubmitEvaluationResponse({
      id: `eval-response-${evaluatingAnn.id}-${currentUser.email}-${Date.now()}`,
      announcementId: evaluatingAnn.id,
      announcementTitle: evaluatingAnn.title,
      templateId: template.id,
      staffEmail: currentUser.email,
      staffName: getUserDisplayName(currentUser, currentLang),
      staffNo: currentUser.staffNo,
      department: currentUser.department,
      answers: evaluationAnswers,
      submittedAt: new Date().toLocaleString()
    }))) return;
    setEvaluatingAnn(null);
    setEvaluationAnswers({});
    alert(currentLang === 'zh' ? '评价表已提交，谢谢您的反馈。' : 'Evaluation submitted. Thank you for your feedback.');
  };

  return (
    <div className="space-y-6">
      {/* Upper header action frame */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-6 rounded-3xl border border-slate-200">
        <div>
          <h2 className="text-xl font-bold text-slate-800 flex items-center space-x-2">
            <Megaphone className="text-blue-700 w-5 h-5" />
            <span>{t.upcomingTraining}</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            {currentLang === 'zh' ? '董总主办或对口推荐之校级、省际专业高新技术培训及研讨会一览。' : 'Explore workshops curated for professional credentials.'}
          </p>
        </div>

        {/* HR Add Announcement Action */}
        {isHr && (
          <button
            onClick={openAddForm}
            className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-4 py-2.5 rounded-xl transition shadow-sm flex items-center space-x-1.5 self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>{t.addAnnouncement}</span>
          </button>
        )}
      </div>

      {/* Announcements Tabs Drawer */}
      <div className="flex border-b border-slate-200">
        <button
          onClick={() => setActiveSubTab('active')}
          className={`py-3.5 px-6 text-sm font-semibold border-b-2 transition ${
            activeSubTab === 'active' 
              ? 'border-blue-600 text-blue-700 font-bold' 
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          {t.activeAnnouncements} ({activeAnnouncements.length})
        </button>
        <button
          onClick={() => setActiveSubTab('archived')}
          className={`py-3.5 px-6 text-sm font-semibold border-b-2 transition ${
            activeSubTab === 'archived' 
              ? 'border-blue-600 text-blue-700 font-bold' 
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          {t.archivedAnnouncements} ({archivedAnnouncements.length})
        </button>
      </div>

      {/* Core Announcements Grid */}
      {listToUse.length === 0 ? (
        <div className="text-center py-20 bg-white border rounded-3xl text-slate-400">
          {currentLang === 'zh' ? '暂没有任何公布的培训项目计划。' : 'No upcoming trainings or archived plans displayed.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {listToUse.map((ann) => {
            const isRegistered = ann.registeredStaff?.some(s => s.email.toLowerCase() === currentUser.email.toLowerCase()) || false;
            const isDeadlinePassed = new Date(ann.deadline) < new Date();
            const myAssignment = ann.assignedStaff?.find(staff => staff.email.toLowerCase() === currentUser.email.toLowerCase());
            const assignedCount = ann.assignedStaff?.length || 0;
            const acceptedCount = ann.assignedStaff?.filter(staff => staff.status === 'Accepted').length || 0;
            const rejectedCount = ann.assignedStaff?.filter(staff => staff.status === 'Rejected').length || 0;
            const canSubmitEvaluation = currentUser.role === 'staff' && !!ann.evaluationPushedAt && !!ann.evaluationTemplateId && !!ann.evaluationRecipientEmails?.some(email=>email.toLowerCase()===currentUser.email.toLowerCase()) && !hasSubmittedEvaluation(ann.id);
            
            return (
              <div 
                key={ann.id} 
                className="bg-white rounded-3xl border border-slate-200/85 p-6 flex flex-col justify-between shadow-xs hover:shadow-md transition duration-200 relative overflow-hidden"
              >
                {/* Visual decoration tag */}
                <div className="absolute right-0 top-0 translate-x-3 -translate-y-3 w-16 h-16 rounded-full bg-blue-600/5"></div>

                <div className="space-y-4">
                  <div className="flex justify-between items-start">
                    <div className="flex flex-wrap gap-1.5">
                      <span className="bg-blue-50 text-blue-700 border border-blue-150 text-[10px] font-bold px-2.5 py-1 rounded-md uppercase tracking-wide">
                        {ann.category}
                      </span>
                      <span className="bg-indigo-50 text-indigo-700 border border-indigo-150 text-[10px] font-bold px-2.5 py-1 rounded-md tracking-wide">
                        {getSkillAreaLabel(ann.skillArea, currentLang)}
                      </span>
                      {ann.isMandatory && (
                        <span className="bg-rose-50 text-rose-700 border border-rose-150 text-[10px] font-bold px-2.5 py-1 rounded-md tracking-wide">
                          {currentLang === 'zh' ? '指定必修' : 'Mandatory'}
                        </span>
                      )}
                    </div>

                    {/* Deadline alarm tracker badge */}
                    <div className="flex items-center space-x-1 text-xs text-amber-600 font-semibold bg-amber-50 rounded-md py-1 px-2.5 border border-amber-100">
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>{t.deadline}: {ann.deadline}</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <h3 className="text-base font-bold text-slate-800 hover:text-blue-700 transition cursor-pointer" onClick={() => setViewingAnn(ann)}>
                      {ann.title}
                    </h3>
                    <p className="text-xs text-slate-500 line-clamp-2">
                      {ann.description}
                    </p>
                  </div>

                  {/* Core parameters */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-500 pt-1">
                    <div className="flex items-center space-x-2">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      <span className="font-mono">{ann.date} ({ann.time})</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      <span className="truncate" title={ann.venue}>{ann.venue}</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Anchor className="w-3.5 h-3.5 text-slate-400" />
                      <span className="truncate">{ann.organiser}</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Users className="w-3.5 h-3.5 text-slate-400" />
                      <span className="truncate" title={ann.targetParticipants}>{ann.targetParticipants}</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <UserCheck className="w-3.5 h-3.5 text-slate-400" />
                      <span>
                        {ann.capacityLimit
                          ? `${ann.registrationCount ?? ann.registeredStaff?.length ?? 0}/${ann.capacityLimit} ${currentLang === 'zh' ? '名额' : 'seats'}`
                          : (currentLang === 'zh' ? '不限名额' : 'No staff limit')}
                      </span>
                    </div>
                    {isHr && assignedCount > 0 && (
                      <div className="flex items-center space-x-2">
                        <BookmarkCheck className="w-3.5 h-3.5 text-slate-400" />
                        <span>{currentLang === 'zh' ? `指派 ${assignedCount} / 接受 ${acceptedCount} / 拒绝 ${rejectedCount}` : `Assigned ${assignedCount} / Accepted ${acceptedCount} / Rejected ${rejectedCount}`}</span>
                      </div>
                    )}
                  </div>

                  {currentUser.role === 'staff' && myAssignment && (
                    <div className="bg-indigo-50 border border-indigo-100 rounded-2xl p-3 text-xs space-y-2">
                      <div className="font-extrabold text-indigo-800">
                        {currentLang === 'zh' ? `HR 指定培训：${myAssignment.status}` : `HR Assigned Training: ${myAssignment.status}`}
                      </div>
                      {myAssignment.reason && (
                        <div className="text-indigo-700">
                          {currentLang === 'zh' ? '原因：' : 'Reason: '}{myAssignment.reason}
                        </div>
                      )}
                      {myAssignment.status === 'Assigned' && (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => handleAssignmentResponse(ann, 'Accepted')}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-1.5 rounded-lg transition"
                          >
                            {currentLang === 'zh' ? '接受参加' : 'Accept'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAssignmentResponse(ann, 'Rejected')}
                            className="bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 font-bold px-3 py-1.5 rounded-lg transition"
                          >
                            {currentLang === 'zh' ? '拒绝并说明' : 'Reject with Reason'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* HR Staff Listing for each Training Announcement */}
                  {isHr && (
                    <div className="mt-2 pt-2 border-t border-slate-100">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                          <Users className="w-3.5 h-3.5 text-blue-600" />
                          <span>
                            {currentLang === 'zh' 
                              ? `已报备参训教师/职工 (${ann.registeredStaff?.length || 0})` 
                              : `Registered Staff List (${ann.registeredStaff?.length || 0})`}
                          </span>
                        </span>
                      </div>
                      
                      {!ann.registeredStaff || ann.registeredStaff.length === 0 ? (
                        <div className="text-[11px] text-slate-400 italic bg-slate-50 border border-slate-100/50 p-2 text-center rounded-xl">
                          {currentLang === 'zh' ? '暂无人员登记参训意向' : 'No staff registered yet'}
                        </div>
                      ) : (
                        <div className="max-h-[140px] overflow-y-auto space-y-1.5 pr-1 font-sans">
                          {ann.registeredStaff.map((staff, idx) => (
                            <div 
                              key={idx} 
                              className="text-[11px] bg-slate-50 border border-slate-100 hover:border-slate-200 hover:bg-slate-100/50 p-2 rounded-xl flex justify-between items-center transition"
                            >
                              <div className="space-y-0.5">
                                <div className="font-extrabold text-slate-700">
                                  {getUserDisplayName(staff, currentLang)}
                                  <span className="ml-2 font-mono text-[9px] text-slate-400">{staff.staffNo || 'N/A'}</span>
                                </div>
                                <div className="text-[9px] text-slate-450 font-mono font-bold leading-none">
                                  {staff.department} • {staff.email}
                                </div>
                              </div>
                              <span className="text-[8px] text-slate-400 font-mono shrink-0 ml-2">
                                {staff.timestamp}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Operations segment */}
                <div className="border-t pt-4 mt-5 flex justify-between items-center bg-slate-50/40 -mx-6 -mb-6 p-4 rounded-b-2xl">
                  <div className="flex items-center space-x-1">
                    <button
                      onClick={() => setViewingAnn(ann)}
                      className="text-xs font-bold text-slate-600 hover:text-slate-800 px-3 py-1.5 rounded-lg border hover:bg-white bg-slate-50 transition"
                    >
                      {currentLang === 'zh' ? '全屏读览' : 'Full Agenda'}
                    </button>
                    
                    {/* STAFF REGISTER BUTTON */}
                    {currentUser.role === 'staff' && !ann.isArchived && (
                      <>
                      <button
                        onClick={() => handleRegisterSimulation(ann.id)}
                        className={`text-xs font-bold px-3 py-1.5 rounded-lg transition ${
                          isRegistered
                            ? 'bg-amber-100 text-amber-900 border border-amber-200'
                            : 'bg-blue-600 hover:bg-blue-700 text-white flex items-center space-x-1 shadow-sm'
                        }`}
                      >
                        {isRegistered ? (
                          <>
                            <BookmarkCheck className="w-3.5 h-3.5 inline mr-1" />
                            <span>{currentLang === 'zh' ? '已登记意愿' : 'Interested✓'}</span>
                          </>
                        ) : (
                          <span>{currentLang === 'zh' ? '我感兴趣，向HR登记' : 'Register Interest'}</span>
                        )}
                      </button>
                      {canSubmitEvaluation && (
                        <button
                          type="button"
                          onClick={() => openEvaluationForm(ann)}
                          className="text-xs font-bold px-3 py-1.5 rounded-lg transition bg-indigo-600 hover:bg-indigo-700 text-white"
                        >
                          {currentLang === 'zh' ? '填写评价表' : 'Submit Evaluation'}
                        </button>
                      )}
                      </>
                    )}
                  </div>

                  {/* HR ADMINISTRATIVE TRIGGERS */}
                  {isHr && (
                    <div className="flex items-center space-x-1.5">
                      <button
                        onClick={() => openEditForm(ann)}
                        className="p-1.5 hover:bg-amber-100 text-amber-700 rounded-lg transition"
                        title={t.edit}
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                      {ann.evaluationTemplateId && (
                        <button
                          type="button"
                          onClick={() => void confirmSave(() => onPushEvaluation(ann.id))}
                          className="p-1.5 hover:bg-indigo-100 text-indigo-700 rounded-lg transition text-xs font-bold"
                          title={currentLang === 'zh' ? '标记课程完成并推送评价表' : 'Mark completed and push evaluation'}
                        >
                          📝
                        </button>
                      )}
                      <button
                        onClick={() => void confirmSave(() => onArchiveAnnouncement(ann.id))}
                        className="p-1.5 hover:bg-sky-100 text-sky-700 rounded-lg transition"
                        title={ann.isArchived ? (currentLang === 'zh' ? '重新发布' : 'Publish') : t.archive}
                      >
                        <Archive className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => {
                          if (window.confirm(currentLang === 'zh' ? '华文独立中学：确定需要删除本公告吗？' : 'Delete announcement permanently?')) {
                            void confirmSave(() => onDeleteAnnouncement(ann.id));
                          }
                        }}
                        className="p-1.5 hover:bg-rose-100 text-rose-600 rounded-lg transition"
                        title={t.delete}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* FULL ACCORDION DETAIL WINDOW (MODAL PANEL) */}
      {viewingAnn && (() => {
        const freshAnn = announcements.find(a => a.id === viewingAnn.id) || viewingAnn;
        return (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
            <div className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full overflow-hidden shadow-2xl">
              <div className="bg-gradient-to-r from-blue-700 to-indigo-800 text-white p-5 flex justify-between items-center">
                <span className="font-bold text-sm tracking-wide bg-blue-900/40 px-3 py-1 rounded">
                  {freshAnn.category}
                </span>
                <button onClick={() => setViewingAnn(null)} className="p-1 hover:bg-blue-800/80 rounded-lg">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
                <h3 className="text-xl font-extrabold text-slate-800 leading-tight border-b pb-2">
                  {freshAnn.title}
                </h3>

                <p className="text-xs text-slate-600 bg-slate-50 p-4 rounded-xl border border-slate-100 leading-relaxed">
                  {freshAnn.description}
                </p>

                <div className="space-y-2.5 text-xs text-slate-750 pt-1">
                  <p><strong>📅 {currentLang === 'zh' ? '举办日程：' : 'Date / Time: '}</strong> {freshAnn.date} ({freshAnn.time})</p>
                  <p><strong>📍 {currentLang === 'zh' ? '培训地点：' : 'Venue: '}</strong> {freshAnn.venue}</p>
                  <p><strong>🏢 {currentLang === 'zh' ? '主办单位：' : 'Organiser: '}</strong> {freshAnn.organiser}</p>
                  <p><strong>👥 {currentLang === 'zh' ? '参训对象：' : 'Target Participants: '}</strong> {freshAnn.targetParticipants}</p>
                  <p><strong>🎯 Area / Skill: </strong> {getSkillAreaLabel(freshAnn.skillArea, currentLang)}</p>
                  <p><strong>🧮 {currentLang === 'zh' ? '名额上限：' : 'Staff limit: '}</strong> {freshAnn.capacityLimit || (currentLang === 'zh' ? '不限' : 'Unlimited')}</p>
                  <p><strong>📞 {currentLang === 'zh' ? '业务负责人：' : 'Contact coordinate: '}</strong> {freshAnn.contactPerson}</p>
                </div>

                {/* Registration Link Simulation placeholder */}
                <div className="bg-amber-50 p-3.5 rounded-xl border border-amber-100 flex items-center justify-between text-xs">
                  <div>
                    <span className="font-bold text-amber-900 block">{currentLang === 'zh' ? '官办在线预约入口：' : 'Official registration link:'}</span>
                    <span className="underline font-mono text-amber-700 break-all">{freshAnn.registrationLink}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => alert(currentLang === 'zh' ? '※ 正在前往外部统一申报系统' : 'Navigating to external registration...')}
                    className="bg-amber-600 font-bold hover:bg-amber-500 text-white rounded-lg px-3 py-1.5 transition ml-2 whitespace-nowrap"
                  >
                    {currentLang === 'zh' ? '前往' : 'Go'}
                  </button>
                </div>

                {/* HR Roster inside Full Agenda modal */}
                {isHr && (
                  <div className="pt-3 border-t">
                    {freshAnn.assignedStaff && freshAnn.assignedStaff.length > 0 && (
                      <div className="mb-4">
                        <span className="font-bold text-slate-800 text-xs block mb-2 flex items-center gap-1.5">
                          <BookmarkCheck className="w-4 h-4 text-indigo-600" />
                          <span>{currentLang === 'zh' ? `指定必修名单 (${freshAnn.assignedStaff.length}人)` : `Mandatory Assignment List (${freshAnn.assignedStaff.length})`}</span>
                        </span>
                        <div className="max-h-[180px] overflow-y-auto space-y-1.5 border border-indigo-100 bg-indigo-50/30 p-2 text-xs rounded-xl">
                          {freshAnn.assignedStaff.map((staff, idx) => (
                            <div key={`${staff.email}-${idx}`} className="flex justify-between gap-3 py-2 px-2 border-b border-indigo-100 last:border-b-0 bg-white rounded-lg mb-1 shadow-xs">
                              <div>
                                <div className="font-extrabold text-slate-800">
                                  {getUserDisplayName(staff, currentLang)}
                                  <span className="ml-2 font-mono text-[9px] text-slate-400">{staff.staffNo || 'N/A'}</span>
                                </div>
                                <div className="text-[10px] text-slate-450 font-mono font-bold">
                                  {staff.department} • {staff.email}
                                </div>
                                {staff.reason && (
                                  <div className="text-[10px] text-rose-600 mt-1">
                                    {currentLang === 'zh' ? '拒绝原因：' : 'Rejection reason: '}{staff.reason}
                                  </div>
                                )}
                              </div>
                              <span className={`text-[10px] font-extrabold shrink-0 ${
                                staff.status === 'Accepted' ? 'text-emerald-700' : staff.status === 'Rejected' ? 'text-rose-700' : 'text-amber-700'
                              }`}>
                                {staff.status}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <span className="font-bold text-slate-800 text-xs block mb-2 flex items-center gap-1.5">
                      <Users className="w-4 h-4 text-blue-600" />
                      <span>
                        {currentLang === 'zh' 
                          ? `已报备登记参训教师/职工列表 (${freshAnn.registeredStaff?.length || 0}人)` 
                          : `Registered Staff List (${freshAnn.registeredStaff?.length || 0} staff)`}
                      </span>
                    </span>
                    {!freshAnn.registeredStaff || freshAnn.registeredStaff.length === 0 ? (
                      <p className="text-xs text-slate-400 italic bg-slate-50 border p-3 rounded-xl text-center">
                        {currentLang === 'zh' ? '暂无任何教职工登记参训志愿。' : 'No staff registered for this announcement yet.'}
                      </p>
                    ) : (
                      <div className="max-h-[180px] overflow-y-auto space-y-1.5 border border-slate-200 bg-slate-50 p-2 text-xs rounded-xl">
                        {freshAnn.registeredStaff.map((staff, idx) => (
                          <div key={idx} className="flex justify-between items-center py-2 px-2 border-b border-slate-100 last:border-b-0 bg-white rounded-lg mb-1 shadow-xs">
                            <div>
                              <div className="font-extrabold text-slate-800">
                                {getUserDisplayName(staff, currentLang)}
                                <span className="ml-2 font-mono text-[9px] text-slate-400">{staff.staffNo || 'N/A'}</span>
                              </div>
                              <div className="text-[10px] text-slate-450 font-mono font-bold">
                                {staff.department} • {staff.email}
                              </div>
                            </div>
                            <span className="text-[10px] text-slate-400 font-mono shrink-0 ml-2">
                              {staff.timestamp}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="p-4 bg-slate-50 border-t flex justify-end">
                <button
                  type="button"
                  onClick={() => setViewingAnn(null)}
                  className="bg-white border text-xs font-bold px-4 py-2 border-slate-200 text-slate-600 rounded-lg hover:bg-slate-100 transition"
                >
                  {currentLang === 'zh' ? '关闭' : 'Close'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {evaluatingAnn && (() => {
        const template = evaluationTemplates.find(item => item.id === evaluatingAnn.evaluationTemplateId);
        if (!template) return null;
        return (
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
            <div className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full overflow-hidden shadow-2xl">
              <div className="bg-gradient-to-r from-indigo-700 to-blue-800 text-white px-5 py-4 flex justify-between items-center">
                <div>
                  <div className="text-[10px] uppercase font-bold text-indigo-100">{currentLang === 'zh' ? '培训评价表' : 'Training Evaluation'}</div>
                  <h3 className="font-bold text-sm">{evaluatingAnn.title}</h3>
                </div>
                <button type="button" onClick={() => setEvaluatingAnn(null)} className="p-1 hover:bg-white/10 rounded-lg">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={submitEvaluation} className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
                <div className="bg-slate-50 border border-slate-100 rounded-xl p-3 text-xs text-slate-600">
                  <div className="font-extrabold text-slate-800">{template.title}</div>
                  {template.description && <div className="mt-1">{template.description}</div>}
                </div>

                {template.questions.map((question, index) => (
                  <div key={question.id} className="space-y-2">
                    <label className="block text-xs font-bold text-slate-700">
                      {index + 1}. {question.prompt}
                    </label>
                    {question.type === 'rating' ? (
                      <select
                        required
                        value={evaluationAnswers[question.id] || ''}
                        onChange={(e) => setEvaluationAnswers({ ...evaluationAnswers, [question.id]: Number(e.target.value) })}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm"
                      >
                        <option value="">{currentLang === 'zh' ? '请选择评分' : 'Select rating'}</option>
                        {[5, 4, 3, 2, 1].map((score) => (
                          <option key={score} value={score}>{score} / 5</option>
                        ))}
                      </select>
                    ) : (
                      <textarea
                        required
                        rows={3}
                        value={String(evaluationAnswers[question.id] || '')}
                        onChange={(e) => setEvaluationAnswers({ ...evaluationAnswers, [question.id]: e.target.value })}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm"
                      />
                    )}
                  </div>
                ))}

                <div className="border-t pt-4 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEvaluatingAnn(null)}
                    className="bg-white border border-slate-200 text-slate-600 font-bold px-4 py-2.5 rounded-xl text-xs"
                  >
                    {t.cancel}
                  </button>
                  <button
                    type="submit"
                    className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-5 py-2.5 rounded-xl text-xs"
                  >
                    {currentLang === 'zh' ? '提交评价' : 'Submit Evaluation'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* ANNOUNCEMENT CRUD CREATOR MODAL WINDOW */}
      {showFormModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full overflow-hidden shadow-2xl my-auto">
            <form onSubmit={handleFormSubmit}>
              <div className="bg-gradient-to-r from-blue-700 to-indigo-800 text-white px-5 py-4 flex justify-between items-center font-bold">
                <span>{editingId ? (currentLang === 'zh' ? '修改培训公告' : 'Edit Training Announcement') : (currentLang === 'zh' ? '发布新培训公告' : 'Publish Training Announcement')}</span>
                <button type="button" onClick={() => setShowFormModal(false)} className="p-1 hover:bg-blue-800 rounded-lg">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto text-xs grid grid-cols-1 gap-y-3.5">
                {/* Title */}
                <div className="space-y-1">
                  <label className="font-bold text-slate-600 block uppercase tracking-wide">{currentLang === 'zh' ? '公告标题' : 'Announcement Title'}</label>
                  <input
                    type="text"
                    required
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder="e.g. 2026 UEC Moderation guidelines workshop"
                    className="w-full bg-slate-50 border border-slate-200 px-4 py-3 rounded-xl text-xs text-slate-800"
                  />
                </div>

                {/* Organizer */}
                <div className="space-y-1">
                  <label className="font-bold text-slate-600 block uppercase tracking-wide">{currentLang === 'zh' ? '主办部门' : 'Organiser Section'}</label>
                  <input
                    type="text"
                    value={formOrganiser}
                    onChange={(e) => setFormOrganiser(e.target.value)}
                    placeholder="e.g. UEC Exam Unit"
                    className="w-full bg-slate-50 border border-slate-200 px-4 py-3 rounded-xl text-xs text-slate-800"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-600 block uppercase tracking-wide">{currentLang === 'zh' ? 'Area / Skill 技能领域' : 'Area / Skill'}</label>
                    <select
                      value={formSkillArea}
                      onChange={(e) => setFormSkillArea(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 px-4 py-3 rounded-xl text-xs text-slate-800"
                    >
                      {getSkillAreas().map(area => (
                        <option key={area.id} value={area.id}>
                          {currentLang === 'zh' ? `${area.nameZh} (${area.nameEn})` : area.nameEn}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-600 block uppercase tracking-wide">{currentLang === 'zh' ? '职员名额上限' : 'Staff Number Limit'}</label>
                    <input
                      type="number"
                      min="0"
                      value={formCapacityLimit}
                      onChange={(e) => setFormCapacityLimit(Math.max(0, Number(e.target.value)))}
                      placeholder={currentLang === 'zh' ? '0 = 不限名额' : '0 = unlimited'}
                      className="w-full bg-slate-50 border border-slate-200 px-4 py-3 rounded-xl text-xs text-slate-800 font-mono"
                    />
                    <span className="text-[10px] text-slate-400">{currentLang === 'zh' ? '填写 0 表示不限制报名人数。' : 'Use 0 for unlimited registration.'}</span>
                  </div>
                </div>

                {/* Date & Time */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-600 block uppercase tracking-wide">{currentLang === 'zh' ? '举办日期' : 'Seminar Date'}</label>
                    <input
                      type="date"
                      required
                      value={formDate}
                      onChange={(e) => setFormDate(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 px-4 py-3 rounded-xl text-xs text-slate-800 font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-600 block uppercase tracking-wide">{currentLang === 'zh' ? '举办时刻' : 'Seminar Time'}</label>
                    <input
                      type="text"
                      value={formTime}
                      onChange={(e) => setFormTime(e.target.value)}
                      placeholder="e.g. 09:00 - 13:00"
                      className="w-full bg-slate-50 border border-slate-200 px-4 py-3 rounded-xl text-xs text-slate-800 font-mono"
                    />
                  </div>
                </div>

                {/* Venue & Target */}
                <div className="space-y-1">
                  <label className="font-bold text-slate-600 block uppercase tracking-wide">{currentLang === 'zh' ? '培训场所 / 平台介质' : 'Venue / Hosting Medium'}</label>
                  <input
                    type="text"
                    value={formVenue}
                    onChange={(e) => setFormVenue(e.target.value)}
                    placeholder="e.g. ZOOM Hybrid Webinar / Hall B"
                    className="w-full bg-slate-50 border border-slate-200 px-4 py-3 rounded-xl text-xs text-slate-800"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-600 block uppercase tracking-wide">{currentLang === 'zh' ? '参课额定人群说明' : 'Target Staff Audience'}</label>
                  <input
                    type="text"
                    value={formTarget}
                    onChange={(e) => setFormTarget(e.target.value)}
                    placeholder="e.g. All Teachers and Syllabus writers"
                    className="w-full bg-slate-50 border border-slate-200 px-4 py-3 rounded-xl text-xs text-slate-800"
                  />
                </div>

                <div className="space-y-2 bg-indigo-50/50 border border-indigo-100 p-3.5 rounded-2xl">
                  <label className="flex items-center gap-2 text-xs font-extrabold text-indigo-800">
                    <input
                      type="checkbox"
                      checked={formIsMandatory}
                      onChange={(e) => setFormIsMandatory(e.target.checked)}
                      className="rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>{currentLang === 'zh' ? 'Mandatory Training / 指定必修培训' : 'Mandatory Training / Assigned Course'}</span>
                  </label>
                  <p className="text-[10px] text-indigo-600">
                    {currentLang === 'zh' ? '勾选后可指派特定职员；职员必须接受或拒绝并填写原因。' : 'Assign selected staff; each staff member must accept or reject with a reason.'}
                  </p>
                  {formIsMandatory && (
                    <div className="max-h-[150px] overflow-y-auto bg-white border border-indigo-100 rounded-xl divide-y divide-slate-100">
                      <div className="p-2 flex justify-between items-center text-[10px] font-bold text-slate-500">
                        <span>{currentLang === 'zh' ? `已指派 ${formAssignedUserIds.length} 人` : `${formAssignedUserIds.length} assigned`}</span>
                        <button
                          type="button"
                          onClick={() => {
                            if (formAssignedUserIds.length === staffUsers.length) {
                              setFormAssignedUserIds([]);
                            } else {
                              setFormAssignedUserIds(staffUsers.map(user => user.id || user.email));
                            }
                          }}
                          className="text-blue-600 hover:underline"
                        >
                          {formAssignedUserIds.length === staffUsers.length
                            ? (currentLang === 'zh' ? '取消全选' : 'Deselect All')
                            : (currentLang === 'zh' ? '全选职员' : 'Select All Staff')}
                        </button>
                      </div>
                      {staffUsers.map(staff => {
                        const uid = staff.id || staff.email;
                        return (
                          <label key={uid} className="flex items-center gap-2 p-2 text-[11px] hover:bg-slate-50 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={formAssignedUserIds.includes(uid) || formAssignedUserIds.includes(staff.email)}
                              onChange={() => {
                                const isSelected = formAssignedUserIds.includes(uid) || formAssignedUserIds.includes(staff.email);
                                setFormAssignedUserIds(isSelected
                                  ? formAssignedUserIds.filter(id => id !== uid && id !== staff.email)
                                  : [...formAssignedUserIds, uid]);
                              }}
                              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                            />
                            <span className="font-extrabold text-slate-800">{getUserDisplayName(staff, currentLang)}</span>
                            <span className="font-mono text-slate-400">{staff.staffNo || 'N/A'} • {staff.email}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Contact and Registration Link */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-600 block uppercase tracking-wide">{currentLang === 'zh' ? '业务联络协调员' : 'Contact coordinate person'}</label>
                    <input
                      type="text"
                      value={formContact}
                      onChange={(e) => setFormContact(e.target.value)}
                      placeholder="e.g. Mr. Wong (Ext 124)"
                      className="w-full bg-slate-50 border border-slate-200 px-4 py-3 rounded-xl text-xs text-slate-800"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold text-slate-600 block uppercase tracking-wide">{currentLang === 'zh' ? '截止日期' : 'Registration Deadline'}</label>
                    <input
                      type="date"
                      required
                      value={formDeadline}
                      onChange={(e) => setFormDeadline(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 px-4 py-3 rounded-xl text-xs text-slate-800 font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-600 block uppercase tracking-wide">{currentLang === 'zh' ? '在线申报统一链接' : 'Registration hyperlink'}</label>
                  <input
                    type="url"
                    value={formRegLink}
                    onChange={(e) => setFormRegLink(e.target.value)}
                    placeholder="e.g. https://forms.dongzong.my/reg"
                    className="w-full bg-slate-50 border border-slate-200 px-4 py-3 rounded-xl text-xs text-slate-800 font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-600 block uppercase tracking-wide">{currentLang === 'zh' ? '课程评价模板' : 'Evaluation Template'}</label>
                  <select
                    value={formEvaluationTemplateId}
                    onChange={(e) => setFormEvaluationTemplateId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 px-4 py-3 rounded-xl text-xs text-slate-800"
                  >
                    <option value="">{currentLang === 'zh' ? '不设置评价表' : 'No evaluation form'}</option>
                    {evaluationTemplates.map((template) => (
                      <option key={template.id} value={template.id}>
                        {template.title} ({template.questions.length} {currentLang === 'zh' ? '题' : 'questions'})
                      </option>
                    ))}
                  </select>
                  <span className="text-[10px] text-slate-400">
                    {currentLang === 'zh' ? '课程完成后 HR 可推送此评价表给相关职员。' : 'After course completion, HR can push this form to relevant staff.'}
                  </span>
                </div>

                {/* Description */}
                <div className="space-y-1">
                  <label className="font-bold text-slate-600 block uppercase tracking-wide">{currentLang === 'zh' ? '项目简介提要 (Description)' : 'Detailed Syllabus Summary'}</label>
                  <textarea
                    rows={4}
                    value={formDesc}
                    onChange={(e) => setFormDesc(e.target.value)}
                    placeholder="Outline key learning outcomes..."
                    className="w-full bg-slate-50 border border-slate-200 p-3 rounded-xl text-xs text-slate-800"
                  />
                </div>
              </div>

              <div className="p-4 bg-slate-50 border-t flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setShowFormModal(false)}
                  className="bg-white border hover:bg-slate-100 border-slate-200 text-slate-600 font-bold px-4 py-2.5 rounded-xl text-xs"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-5 py-2.5 rounded-xl text-xs shadow-sm"
                >
                  {currentLang === 'zh' ? '确认公布' : 'Publish Plan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
