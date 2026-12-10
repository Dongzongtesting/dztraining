import { AttachmentLinks } from './AttachmentLinks';
import React, { useState, useEffect } from 'react';
import { TRANSLATIONS, Language } from '../translations';
import { User, TrainingRecord, PointRule, TrainingType, AuditLog, EvaluationTemplate } from '../types';
import { getCategories, saveCategories, DEFAULT_CATEGORIES, CourseCategory, getCategoryLabel } from '../utils/categories';
import { getSkillAreas, saveSkillAreas, DEFAULT_SKILL_AREAS, SkillArea, getSkillAreaLabel } from '../utils/skillAreas';
import { getStaffDisplayName, getUserDisplayName } from '../utils/displayName';
import { getActiveStaffUsers, isUserInactive } from '../utils/users';
import { canAccessAdminTab, getRoleLabel } from '../services/permissions';
import { hasRecordConflict } from '../services/recordService';
import { fetchBackup } from '../lib/api';
import { confirmSave } from '../lib/confirmed-save';
import { useAttachmentUrl } from '../lib/use-attachment-url';
import { ExternalAttachmentNotice } from './ExternalAttachmentNotice';
import { 
  ShieldAlert, Clock, CheckCircle2, XCircle, Search, Layers,
  Check, X, FileEdit, Award, Settings, ListCollapse, Download, RefreshCw, BarChart4, Lock, UserPlus,
  Building, Trash2, Paperclip, ChevronDown, ChevronUp
} from 'lucide-react';

interface AdminDashboardProps {
  currentLang: Language;
  currentUser: User;
  records: TrainingRecord[];
  users: User[];
  pointRule: PointRule;
  onUpdatePointRule: (rule: PointRule) => Promise<void>;
  onUpdateCategories: (items: CourseCategory[]) => Promise<void>;
  onUpdateSkillAreas: (items: SkillArea[]) => Promise<void>;
  onVerifyRecord: (id: string, status: 'Verified' | 'Rejected', remarks: string, adjustedHours?: number) => Promise<void>;
  onEditRecordByAdmin: (id: string, updatedFields: Partial<TrainingRecord>) => Promise<void>;
  onAddRecordsByAdmin: (newRecords: TrainingRecord[]) => Promise<void>;
  auditLogs: AuditLog[];
  evaluationTemplates: EvaluationTemplate[];
  onSaveEvaluationTemplates: (templates: EvaluationTemplate[]) => Promise<void>;
  onUpdateAdminPassword: (currentPassword: string, password: string) => Promise<void>;
  onAddStaffAccount: (newUser: User) => Promise<void>;
  onUpdateStaffAccount: (id: string, updatedUser: User) => Promise<void>;
  onSetStaffInactive: (id: string, isInactive: boolean) => Promise<void>;
  onDeleteStaffAccount: (id: string) => Promise<void>;
  departments: string[];
  onAddDepartment: (name: string) => Promise<void>;
  onUpdateDepartment: (oldName: string, newName: string) => Promise<void>;
  onDeleteDepartment: (name: string) => Promise<void>;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  currentLang,
  currentUser,
  records,
  users,
  pointRule,
  onUpdatePointRule,
  onUpdateCategories,
  onUpdateSkillAreas,
  onVerifyRecord,
  onEditRecordByAdmin,
  onAddRecordsByAdmin,
  auditLogs,
  evaluationTemplates,
  onSaveEvaluationTemplates,
  onUpdateAdminPassword,
  onAddStaffAccount,
  onUpdateStaffAccount,
  onSetStaffInactive,
  onDeleteStaffAccount,
  departments,
  onAddDepartment,
  onUpdateDepartment,
  onDeleteDepartment
}) => {
  const t = TRANSLATIONS[currentLang];
  const getRecordStaff = (record: Pick<TrainingRecord, 'staffEmail'>) =>
    users.find(
      (user) => user.email.trim().toLowerCase() === record.staffEmail.trim().toLowerCase()
    );
  const displayRecordStaffName = (record: Pick<TrainingRecord, 'staffEmail' | 'staffName'>) =>
    getStaffDisplayName(record.staffEmail, record.staffName, users, currentLang);

  // Review interaction states declared early to avoid Temporal Dead Zone (TS2448)
  const [reviewingRecord, setReviewingRecord] = useState<TrainingRecord | null>(null);
  const [reviewRemarks, setReviewRemarks] = useState('');
  const [reviewHours, setReviewHours] = useState<number>(0);

  // Attachment Viewer Interactive Modal States declared early to avoid Temporal Dead Zone (TS2448)
  const [previewAttachmentRecord, setPreviewAttachmentRecord] = useState<TrainingRecord | null>(null);
  const [zoomMultiplier, setZoomMultiplier] = useState<number>(1);
  const reviewAttachment = useAttachmentUrl(reviewingRecord?.storageUrl || reviewingRecord?.fileData || reviewingRecord?.driveFileUrl);
  const previewAttachment = useAttachmentUrl(previewAttachmentRecord?.storageUrl || previewAttachmentRecord?.fileData || previewAttachmentRecord?.driveFileUrl);

  // Admin section tabs
  const [adminTab, setAdminTab] = useState<'approvals' | 'staff-summary' | 'rules' | 'audit' | 'password' | 'staff-creation' | 'department-settings' | 'direct-bulk-entry' | 'evaluation-settings'>('approvals');

  // Guardrail: Reset HR Agent state if trying to access restricted admin tabs
  useEffect(() => {
    if (!canAccessAdminTab(currentUser, adminTab)) {
      setAdminTab('approvals');
    }
  }, [currentUser.role, adminTab]);

  const [isMenuCollapsed, setIsMenuCollapsed] = useState(() => {
    if (typeof window !== 'undefined') {
      return window.innerWidth < 1024;
    }
    return true;
  });
  
  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [complianceFilter, setComplianceFilter] = useState<'all' | 'reached' | 'notReached'>('all');
  const [auditDateFrom, setAuditDateFrom] = useState('');
  const [auditDateTo, setAuditDateTo] = useState('');
  const [auditActorRoleFilter, setAuditActorRoleFilter] = useState<'all' | 'hr_admin' | 'hr_agent' | 'staff' | 'system'>('all');
  const [auditActionFilter, setAuditActionFilter] = useState<string>('all');
  
  // Rule editor inputs
  const [hoursPerPoint, setHoursPerPoint] = useState<number>(pointRule.hoursPerPoint);
  const [maxPointsPerYear, setMaxPointsPerYear] = useState<number>(pointRule.maxPointsPerYear);
  const [showConfigSuccess, setShowConfigSuccess] = useState(false);

  // Security credentials control states

  // Advanced Change Password state variables
  const [currentPasswordConfirm, setCurrentPasswordConfirm] = useState<string>('');
  const [newAdminPassword, setNewAdminPassword] = useState<string>('');
  const [confirmAdminPassword, setConfirmAdminPassword] = useState<string>('');
  const [passwordChangeError, setPasswordChangeError] = useState<string | null>(null);
  const [passwordChangeSuccess, setPasswordChangeSuccess] = useState<boolean>(false);

  // Staff account creation states
  const [createEngName, setCreateEngName] = useState('');
  const [createChiName, setCreateChiName] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [savingAccountIds, setSavingAccountIds] = useState<string[]>([]);
  const [createDept, setCreateDept] = useState(departments[0] || 'Information Technology Department (资讯处)');
  const [createPoints, setCreatePoints] = useState(10);
  const [createStaffNo, setCreateStaffNo] = useState('');
  const [createRole, setCreateRole] = useState<'staff' | 'hr_admin' | 'hr_agent'>('staff');
  const [createInactive, setCreateInactive] = useState(false);
  const [creationError, setCreationError] = useState<string | null>(null);
  const [creationSuccess, setCreationSuccess] = useState<boolean>(false);
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [editingStaffVersion, setEditingStaffVersion] = useState<number | undefined>();
  const [recordBatchId,setRecordBatchId] = useState(()=>crypto.randomUUID());

  // Staff bulk import states
  const [creationSubMode, setCreationSubMode] = useState<'single' | 'bulk'>('single');
  const [bulkImportText, setBulkImportText] = useState('');
  const [bulkImportError, setBulkImportError] = useState<string | null>(null);
  const [bulkImportSuccessMsg, setBulkImportSuccessMsg] = useState<string | null>(null);
  const [bulkPreviewUsers, setBulkPreviewUsers] = useState<{
    staffNo: string;
    name: string;
    chineseName: string;
    email: string;
    role: 'staff';
    department: string;
    targetPoints: number;
    password: string;
  }[]>([]);

  // Department settings states
  const [editingDeptName, setEditingDeptName] = useState<string | null>(null);
  const [deptFormName, setDeptFormName] = useState<string>('');
  const [deptError, setDeptError] = useState<string | null>(null);
  const [deptSuccess, setDeptSuccess] = useState<string | null>(null);
  const [confirmDeleteDept, setConfirmDeleteDept] = useState<string | null>(null);

  // Dynamic Course Categories States
  const [categories, setCategories] = useState<CourseCategory[]>(() => getCategories());
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [newCategoryId, setNewCategoryId] = useState('');
  const [categoryNameZh, setCategoryNameZh] = useState('');
  const [categoryNameEn, setCategoryNameEn] = useState('');
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [categorySuccess, setCategorySuccess] = useState<string | null>(null);
  const [skillAreas, setSkillAreas] = useState<SkillArea[]>(() => getSkillAreas());
  const [editingSkillAreaId, setEditingSkillAreaId] = useState<string | null>(null);
  const [newSkillAreaId, setNewSkillAreaId] = useState('');
  const [skillAreaNameZh, setSkillAreaNameZh] = useState('');
  const [skillAreaNameEn, setSkillAreaNameEn] = useState('');
  const [skillAreaError, setSkillAreaError] = useState<string | null>(null);
  const [skillAreaSuccess, setSkillAreaSuccess] = useState<string | null>(null);

  // Sync default creation department selection
  React.useEffect(() => {
    if (departments.length > 0 && !departments.includes(createDept)) {
      setCreateDept(departments[0]);
    }
  }, [departments, createDept]);

  // Ledger Sorting state variables
  const [ledgerSortField, setLedgerSortField] = useState<'name' | 'department' | 'hours' | 'points' | 'progress'>('name');
  const [ledgerSortOrder, setLedgerSortOrder] = useState<'asc' | 'desc'>('asc');

  const handleLedgerSort = (field: 'name' | 'department' | 'hours' | 'points' | 'progress') => {
    if (ledgerSortField === field) {
      setLedgerSortOrder(ledgerSortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setLedgerSortField(field);
      setLedgerSortOrder(field === 'name' || field === 'department' ? 'asc' : 'desc');
    }
  };

  // Edit record state
  const [editingRecord, setEditingRecord] = useState<TrainingRecord | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editOrganiser, setEditOrganiser] = useState('');
  const [editDuration, setEditDuration] = useState<number>(0);
  const [editEndDate, setEditEndDate] = useState('');
  const [editLecturer, setEditLecturer] = useState('');
  const [editTrainingTime, setEditTrainingTime] = useState('');

  // Direct & Bulk insertion states
  const [entryMode, setEntryMode] = useState<'individual' | 'bulk'>('individual');
  const [bulkSelectedUserIds, setBulkSelectedUserIds] = useState<string[]>([]);
  const [directStaffId, setDirectStaffId] = useState<string>(''); // For single staff mode
  const [recipientSortField, setRecipientSortField] = useState<'staffNo' | 'name' | 'department'>('staffNo');
  const [recipientSortOrder, setRecipientSortOrder] = useState<'asc' | 'desc'>('asc');
  const [entryTitle, setEntryTitle] = useState('');
  const [entryOrganiser, setEntryOrganiser] = useState('');
  const [entryType, setEntryType] = useState<TrainingType>(() => {
    const cats = getCategories();
    return cats.length > 0 ? cats[0].id : 'internal';
  });
  const [entrySkillArea, setEntrySkillArea] = useState<string>(() => {
    const areas = getSkillAreas();
    return areas.length > 0 ? areas[0].id : 'communication';
  });
  const [entryDate, setEntryDate] = useState(new Date().toISOString().split('T')[0]);
  const [entryEndDate, setEntryEndDate] = useState('');
  const [entryLecturer, setEntryLecturer] = useState('');
  const [entryTrainingTime, setEntryTrainingTime] = useState('');
  const [entryDuration, setEntryDuration] = useState<number>(2);
  const [entryVenue, setEntryVenue] = useState('');
  const [entryDescription, setEntryDescription] = useState('');
  const [entryStatus, setEntryStatus] = useState<'Verified' | 'Pending Verification'>('Verified');
  const [entryError, setEntryError] = useState<string | null>(null);
  const [entrySuccess, setEntrySuccess] = useState<boolean>(false);
  const [editingEvaluationTemplateId, setEditingEvaluationTemplateId] = useState<string | null>(null);
  const [evaluationTemplateTitle, setEvaluationTemplateTitle] = useState('');
  const [evaluationTemplateDesc, setEvaluationTemplateDesc] = useState('');
  const [evaluationQuestionDraft, setEvaluationQuestionDraft] = useState('');
  const [evaluationQuestionType, setEvaluationQuestionType] = useState<'rating' | 'text'>('rating');
  const [evaluationDraftQuestions, setEvaluationDraftQuestions] = useState<EvaluationTemplate['questions']>([]);

  const staffUsers = getActiveStaffUsers(users);
  const sortedRecipientStaff = [...staffUsers].sort((left, right) => {
    const leftValue = recipientSortField === 'staffNo'
      ? left.staffNo?.trim() || ''
      : recipientSortField === 'department'
        ? left.department?.trim() || ''
        : getUserDisplayName(left, currentLang);
    const rightValue = recipientSortField === 'staffNo'
      ? right.staffNo?.trim() || ''
      : recipientSortField === 'department'
        ? right.department?.trim() || ''
        : getUserDisplayName(right, currentLang);

    if (!leftValue && rightValue) return 1;
    if (leftValue && !rightValue) return -1;

    const comparison = leftValue.localeCompare(rightValue, undefined, {
      numeric: true,
      sensitivity: 'base'
    });
    return recipientSortOrder === 'asc' ? comparison : -comparison;
  });

  // Summary logic
  const totalSubmissionsCount = records.length;
  const pendingCount = records.filter(r => r.status === 'Pending Verification').length;
  const verifiedCount = records.filter(r => r.status === 'Verified').length;
  const rejectedCount = records.filter(r => r.status === 'Rejected').length;

  // Calculation per staff member helper
  const calculateStaffStats = (email: string) => {
    const rcs = records.filter(r => r.staffEmail === email && r.status === 'Verified');
    const hours = rcs.reduce((sum, r) => sum + r.duration, 0);
    const rawVal = hours / pointRule.hoursPerPoint;
    const points = Math.min(rawVal, pointRule.maxPointsPerYear);
    const reached = points >= pointRule.maxPointsPerYear;
    return { hours, points, reached };
  };

  const reachedCount = staffUsers.filter(u => calculateStaffStats(u.email).reached).length;
  const notReachedCount = staffUsers.length - reachedCount;

  useEffect(()=>{setCategories(getCategories());setSkillAreas(getSkillAreas());},[users]);

  // Handles updating the rules
  const handleRuleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!await confirmSave(() => onUpdatePointRule({
      hoursPerPoint: Number(hoursPerPoint),
      maxPointsPerYear: Number(maxPointsPerYear)
    }))) return;
    setShowConfigSuccess(true);
    setTimeout(() => setShowConfigSuccess(false), 3000);
  };

  // Dynamic Course/Training category actions
  const handleCategoryCreateOrUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCategoryError(null);
    setCategorySuccess(null);

    const cleanId = newCategoryId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const cleanZh = categoryNameZh.trim();
    const cleanEn = categoryNameEn.trim();

    if (!cleanZh || !cleanEn) {
      setCategoryError(currentLang === 'zh' ? '中文及英文名称均不能为空！' : 'Both Chinese and English names are required.');
      return;
    }

    if (editingCategoryId) {
      // Update existing
      const updated = categories.map(cat => {
        if (cat.id === editingCategoryId) {
          return { ...cat, nameZh: cleanZh, nameEn: cleanEn };
        }
        return cat;
      });
      if (!await confirmSave(()=>onUpdateCategories(updated))) return;
      setCategories(updated);
      setCategorySuccess(currentLang === 'zh' ? '✅ 类别更新成功！' : '✅ Category updated successfully!');
      
      // Reset editing mode
      setEditingCategoryId(null);
      setNewCategoryId('');
      setCategoryNameZh('');
      setCategoryNameEn('');
    } else {
      // Create new
      if (!cleanId) {
        setCategoryError(currentLang === 'zh' ? '类别唯一代码（ID）无效或未填！' : 'Category unique code (ID) is invalid.');
        return;
      }
      if (categories.some(cat => cat.id.toLowerCase() === cleanId)) {
        setCategoryError(currentLang === 'zh' ? '此唯一代码（ID）已存在！请更换其他唯一的字母代码。' : 'This unique code (ID) already exists! Please use a different key.');
        return;
      }
      const newCat: CourseCategory = {
        id: cleanId,
        nameZh: cleanZh,
        nameEn: cleanEn
      };
      const updated = [...categories, newCat];
      if (!await confirmSave(()=>onUpdateCategories(updated))) return;
      setCategories(updated);
      setCategorySuccess(currentLang === 'zh' ? '🎉 新增培训类别成功！' : '🎉 New training category created!');
      
      // Reset inputs
      setNewCategoryId('');
      setCategoryNameZh('');
      setCategoryNameEn('');
    }
  };

  const startEditCategory = (cat: CourseCategory) => {
    setEditingCategoryId(cat.id);
    setNewCategoryId(cat.id);
    setCategoryNameZh(cat.nameZh);
    setCategoryNameEn(cat.nameEn);
    setCategoryError(null);
    setCategorySuccess(null);
  };

  const cancelEditCategory = () => {
    setEditingCategoryId(null);
    setNewCategoryId('');
    setCategoryNameZh('');
    setCategoryNameEn('');
    setCategoryError(null);
    setCategorySuccess(null);
  };

  const handleDeleteCategory = async (id: string) => {
    if (categories.length <= 1) {
      setCategoryError(currentLang === 'zh' ? '※ 系统必须保留至少 1 个培训类别！' : '※ The system requires at least 1 training category.');
      return;
    }
    const hasRecords = records.some(r => r.type.toLowerCase() === id.toLowerCase());
    const confirmMsg = hasRecords 
      ? (currentLang === 'zh' 
          ? `⚠️ 该类别 [${id}] 下目前已有教职员提交了培训申报。删除它可能会影响原有申报数据的显示。确定要强行删除吗？` 
          : `⚠️ There are staff claims filed under category [${id}]. Deleting it might disrupt pre-existing record displays. Are you sure you want to delete anyway?`)
      : (currentLang === 'zh' 
          ? `确定要删除类别 [${id}] 吗？` 
          : `Are you sure you want to delete category [${id}]?`);

    if (window.confirm(confirmMsg)) {
      const filtered = categories.filter(cat => cat.id !== id);
      if (!await confirmSave(()=>onUpdateCategories(filtered))) return;
      setCategories(filtered);
      setCategorySuccess(currentLang === 'zh' ? '🗑️ 培训类别已被移除。' : '🗑️ Training category deleted successfully.');
      cancelEditCategory();
    }
  };

  const handleResetCategoriesToDefault = async () => {
    if (window.confirm(currentLang === 'zh' ? '确定要恢复默认的 6 大常态化培训类别吗？这将覆盖您所做的自定义改动。' : 'Are you sure you want to reset all training categories to defaults? This will overwrite your customized changes.')) {
      if (!await confirmSave(()=>onUpdateCategories(DEFAULT_CATEGORIES))) return;
      setCategories(DEFAULT_CATEGORIES);
      setCategorySuccess(currentLang === 'zh' ? '🔄 已恢复默认培训类别设置！' : '🔄 Categories reset to defaults!');
      cancelEditCategory();
    }
  };

  const handleSkillAreaCreateOrUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSkillAreaError(null);
    setSkillAreaSuccess(null);

    const cleanId = newSkillAreaId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const cleanZh = skillAreaNameZh.trim();
    const cleanEn = skillAreaNameEn.trim();

    if (!cleanZh || !cleanEn) {
      setSkillAreaError(currentLang === 'zh' ? '技能领域中文及英文名称均不能为空！' : 'Both Chinese and English skill area names are required.');
      return;
    }

    if (editingSkillAreaId) {
      const updated = skillAreas.map(area =>
        area.id === editingSkillAreaId ? { ...area, nameZh: cleanZh, nameEn: cleanEn } : area
      );
      if (!await confirmSave(()=>onUpdateSkillAreas(updated))) return;
      setSkillAreas(updated);
      setSkillAreaSuccess(currentLang === 'zh' ? '✅ 技能领域更新成功！' : '✅ Skill area updated successfully!');
      setEditingSkillAreaId(null);
      setNewSkillAreaId('');
      setSkillAreaNameZh('');
      setSkillAreaNameEn('');
      return;
    }

    if (!cleanId) {
      setSkillAreaError(currentLang === 'zh' ? '技能领域唯一代码（ID）无效或未填！' : 'Skill area unique code (ID) is invalid.');
      return;
    }
    if (skillAreas.some(area => area.id.toLowerCase() === cleanId)) {
      setSkillAreaError(currentLang === 'zh' ? '此技能领域代码已存在！' : 'This skill area code already exists.');
      return;
    }

    const updated = [...skillAreas, { id: cleanId, nameZh: cleanZh, nameEn: cleanEn }];
    if (!await confirmSave(()=>onUpdateSkillAreas(updated))) return;
    setSkillAreas(updated);
    setSkillAreaSuccess(currentLang === 'zh' ? '🎉 新增技能领域成功！' : '🎉 New skill area created!');
    setNewSkillAreaId('');
    setSkillAreaNameZh('');
    setSkillAreaNameEn('');
  };

  const startEditSkillArea = (area: SkillArea) => {
    setEditingSkillAreaId(area.id);
    setNewSkillAreaId(area.id);
    setSkillAreaNameZh(area.nameZh);
    setSkillAreaNameEn(area.nameEn);
    setSkillAreaError(null);
    setSkillAreaSuccess(null);
  };

  const cancelEditSkillArea = () => {
    setEditingSkillAreaId(null);
    setNewSkillAreaId('');
    setSkillAreaNameZh('');
    setSkillAreaNameEn('');
    setSkillAreaError(null);
    setSkillAreaSuccess(null);
  };

  const handleDeleteSkillArea = async (id: string) => {
    if (skillAreas.length <= 1) {
      setSkillAreaError(currentLang === 'zh' ? '※ 系统必须保留至少 1 个技能领域！' : '※ The system requires at least 1 skill area.');
      return;
    }
    if (window.confirm(currentLang === 'zh' ? `确定要删除技能领域 [${id}] 吗？` : `Delete skill area [${id}]?`)) {
      const filtered = skillAreas.filter(area => area.id !== id);
      if (!await confirmSave(()=>onUpdateSkillAreas(filtered))) return;
      setSkillAreas(filtered);
      setSkillAreaSuccess(currentLang === 'zh' ? '🗑️ 技能领域已被移除。' : '🗑️ Skill area deleted successfully.');
      cancelEditSkillArea();
    }
  };

  const handleResetSkillAreasToDefault = async () => {
    if (window.confirm(currentLang === 'zh' ? '确定要恢复默认技能领域吗？' : 'Reset skill areas to defaults?')) {
      if (!await confirmSave(()=>onUpdateSkillAreas(DEFAULT_SKILL_AREAS))) return;
      setSkillAreas(DEFAULT_SKILL_AREAS);
      setSkillAreaSuccess(currentLang === 'zh' ? '🔄 已恢复默认技能领域设置！' : '🔄 Skill areas reset to defaults!');
      cancelEditSkillArea();
    }
  };

  const resetEvaluationTemplateForm = () => {
    setEditingEvaluationTemplateId(null);
    setEvaluationTemplateTitle('');
    setEvaluationTemplateDesc('');
    setEvaluationQuestionDraft('');
    setEvaluationQuestionType('rating');
    setEvaluationDraftQuestions([]);
  };

  const startEditEvaluationTemplate = (template: EvaluationTemplate) => {
    setEditingEvaluationTemplateId(template.id);
    setEvaluationTemplateTitle(template.title);
    setEvaluationTemplateDesc(template.description || '');
    setEvaluationDraftQuestions(template.questions);
    setEvaluationQuestionDraft('');
    setEvaluationQuestionType('rating');
  };

  const addEvaluationQuestionToDraft = () => {
    const prompt = evaluationQuestionDraft.trim();
    if (!prompt) return;
    setEvaluationDraftQuestions([
      ...evaluationDraftQuestions,
      {
        id: `q-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        prompt,
        type: evaluationQuestionType
      }
    ]);
    setEvaluationQuestionDraft('');
  };

  const saveEvaluationTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evaluationTemplateTitle.trim() || evaluationDraftQuestions.length === 0) {
      alert(currentLang === 'zh' ? '请填写模板名称并至少添加一个问题。' : 'Please enter a template title and at least one question.');
      return;
    }

    const template: EvaluationTemplate = {
      id: editingEvaluationTemplateId || `eval-template-${Date.now()}`,
      title: evaluationTemplateTitle.trim(),
      description: evaluationTemplateDesc.trim() || undefined,
      questions: evaluationDraftQuestions,
      createdAt: editingEvaluationTemplateId
        ? evaluationTemplates.find(item => item.id === editingEvaluationTemplateId)?.createdAt || new Date().toISOString()
        : new Date().toISOString()
    };
    const updated = editingEvaluationTemplateId
      ? evaluationTemplates.map(item => item.id === editingEvaluationTemplateId ? template : item)
      : [template, ...evaluationTemplates];
    if (!await confirmSave(() => onSaveEvaluationTemplates(updated))) return;
    resetEvaluationTemplateForm();
  };

  const deleteEvaluationTemplate = async (id: string) => {
    if (!window.confirm(currentLang === 'zh' ? '确定删除此评价模板？' : 'Delete this evaluation template?')) return;
    if (!await confirmSave(() => onSaveEvaluationTemplates(evaluationTemplates.filter(template => template.id !== id)))) return;
    if (editingEvaluationTemplateId === id) resetEvaluationTemplateForm();
  };

  // Handles updating the HR admin password setting
  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordChangeError(null);
    setPasswordChangeSuccess(false);

    if (!newAdminPassword.trim()) {
      setPasswordChangeError(currentLang === 'zh' ? '※ 新密码不能为空！' : 'New password cannot be empty.');
      return;
    }

    if (newAdminPassword !== confirmAdminPassword) {
      setPasswordChangeError(currentLang === 'zh' ? '※ 确认密码与新密码不一致！' : 'New password and confirmation do not match.');
      return;
    }

    try { await onUpdateAdminPassword(currentPasswordConfirm, newAdminPassword); }
    catch (error) { setPasswordChangeError(error instanceof Error ? error.message : 'Password change failed.'); return; }
    setPasswordChangeSuccess(true);
    setCurrentPasswordConfirm('');
    setNewAdminPassword('');
    setConfirmAdminPassword('');

    setTimeout(() => {
      setPasswordChangeSuccess(false);
    }, 4000);
  };

  // Handles creating or updating a staff account
  const handleCreateStaffUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreationError(null);
    setCreationSuccess(false);

    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailPattern.test(createEmail.trim())) {
      setCreationError(currentLang === 'zh' ? '※ 请输入符合标准格式的有效邮箱地址！' : 'Please provide a valid email address.');
      return;
    }

    if (!createEngName.trim()) {
      setCreationError(currentLang === 'zh' ? '※ 英文姓名不能为空！' : 'English name cannot be empty.');
      return;
    }

    if (!createChiName.trim()) {
      setCreationError(currentLang === 'zh' ? '※ 中文姓名不能为空！' : 'Chinese name cannot be empty.');
      return;
    }

    // Admin-set passwords are temporary: the person must choose their own at first sign-in.
    if ((!editingStaffId || createPassword) && createPassword.trim().length < 8) {
      setCreationError(currentLang === 'zh' ? '※ 临时密码过短，至少应包含8个字符！' : 'Temporary password is too short. Minimum 8 characters.');
      return;
    }

    if (editingStaffId) {
      // Edit mode checks email exists in OTHER users
      const emailExists = users.some(u => u.id !== editingStaffId && u.email.trim().toLowerCase() === createEmail.trim().toLowerCase());
      if (emailExists) {
        setCreationError(currentLang === 'zh' ? '※ 此邮箱地址已被别的账号绑定注册！' : 'This email is already associated with another account.');
        return;
      }

      const existing = users.find(u => u.id === editingStaffId);
      if (editingStaffId === currentUser.id && createInactive) {
        setCreationError(currentLang === 'zh' ? '※ 无法停用当前正在使用的账号。' : 'You cannot mark your own active session account as inactive.');
        return;
      }
      const finalRole = currentUser.role === 'hr_admin' ? createRole : (existing ? existing.role : 'staff');
      const updatedUser: User = {
        id: editingStaffId,
        version: editingStaffVersion,
        name: createEngName.trim(),
        chineseName: createChiName.trim(),
        email: createEmail.trim().toLowerCase(),
        role: finalRole,
        department: (finalRole === 'hr_admin' || finalRole === 'hr_agent') ? undefined : createDept,
        targetPoints: (finalRole === 'hr_admin' || finalRole === 'hr_agent') ? undefined : (Number(createPoints) || 10),
        ...(createPassword ? { password: createPassword.trim() } : {}),
        staffNo: createStaffNo.trim() || undefined,
        isInactive: createInactive
      };

      try { await onUpdateStaffAccount(editingStaffId, updatedUser); }
      catch (error) { setCreationError(error instanceof Error ? error.message : 'Account was not saved.'); return; }
      setEditingStaffId(null);
      
      // Clear form
      setCreateEngName('');
      setCreateChiName('');
      setCreateEmail('');
      setCreatePassword('');
      setCreatePoints(10);
      setCreateStaffNo('');
      setCreateRole('staff');
      setCreateInactive(false);
      
      // Trigger a temporary success message
      setCreationSuccess(true);
    } else {
      // Create mode checklist
      const emailExists = users.some(u => u.email.trim().toLowerCase() === createEmail.trim().toLowerCase());
      if (emailExists) {
        setCreationError(currentLang === 'zh' ? '※ 此邮箱地址已被别的账号绑定注册！' : 'This email is already associated with an account.');
        return;
      }

      const finalRole = currentUser.role === 'hr_admin' ? createRole : 'staff';
      const newUser: User = {
        id: `staff-${Date.now()}`,
        name: createEngName.trim(),
        chineseName: createChiName.trim(),
        email: createEmail.trim().toLowerCase(),
        role: finalRole,
        department: (finalRole === 'hr_admin' || finalRole === 'hr_agent') ? undefined : createDept,
        targetPoints: (finalRole === 'hr_admin' || finalRole === 'hr_agent') ? undefined : (Number(createPoints) || 10),
        password: createPassword.trim(),
        staffNo: createStaffNo.trim() || undefined,
        isInactive: createInactive
      };

      try { await onAddStaffAccount(newUser); }
      catch (error) { setCreationError(error instanceof Error ? error.message : 'Account was not saved.'); return; }
      setCreationSuccess(true);
      
      // Clear the form
      setCreateEngName('');
      setCreateChiName('');
      setCreateEmail('');
      setCreatePassword('');
      setCreatePoints(10);
      setCreateStaffNo('');
      setCreateRole('staff');
      setCreateInactive(false);
    }

    setTimeout(() => {
      setCreationSuccess(false);
    }, 5000);
  };

  // Parser for CSV / TSV text clipboard paste
  const parseBulkImportText = (text: string) => {
    setBulkImportError(null);
    setBulkImportSuccessMsg(null);
    setBulkImportText(text);
    
    if (!text.trim()) {
      setBulkPreviewUsers([]);
      return;
    }

    const lines = text.split(/\r?\n/);
    if (lines.length === 0) {
      setBulkPreviewUsers([]);
      return;
    }

    // Determine separator: comma or tab
    let sep = ',';
    if (lines[0].includes('\t')) {
      sep = '\t';
    }

    const parsedUsers: {
      staffNo: string;
      name: string;
      chineseName: string;
      email: string;
      role: 'staff';
      department: string;
      targetPoints: number;
      password: string;
    }[] = [];
    let startIdx = 0;

    // Detect if first line is a header
    const firstLineLower = lines[0].toLowerCase();
    const isHeader =
      firstLineLower.includes('email') ||
      firstLineLower.includes('name') ||
      firstLineLower.includes('chinese') ||
      firstLineLower.includes('english') ||
      firstLineLower.includes('staff no') ||
      firstLineLower.includes('部门') ||
      firstLineLower.includes('邮箱') ||
      firstLineLower.includes('职员编号') ||
      firstLineLower.includes('职员号');
    if (isHeader) {
      startIdx = 1;
    }

    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const parseCsvLine = (line: string) => {
      const values: string[] = [];
      let value = '';
      let inQuotes = false;

      for (let index = 0; index < line.length; index++) {
        const character = line[index];
        if (character === '"') {
          if (inQuotes && line[index + 1] === '"') {
            value += '"';
            index++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (character === ',' && !inQuotes) {
          values.push(value.trim());
          value = '';
        } else {
          value += character;
        }
      }

      values.push(value.trim());
      return values;
    };

    for (let i = startIdx; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      let parts: string[] = [];
      if (sep === ',') {
        parts = parseCsvLine(line);
      } else {
        parts = line.split(sep).map(p => p.trim());
      }

      if (parts.length < 7) {
        continue;
      }

      const staffNoValue = parts[0]?.trim() || '';
      const engName = parts[1]?.trim() || '';
      const chiName = parts[2]?.trim() || '';
      const emailValue = parts[3]?.trim().toLowerCase() || '';
      // A blank cell creates an account with no saved password: it signs in
      // once with the legacy default and must then choose its own password.
      const password = parts[4]?.trim() || '';
      if (password && password.length < 8) continue;
      const rawDept = parts[5]?.trim() || '';
      const targetPoints = Number(parts[6]) || 10;
      
      if (!staffNoValue || !engName || !chiName || !emailValue || !emailPattern.test(emailValue)) {
        continue;
      }

      let matchedDept = departments[0] || 'Information Technology Department (资讯处)';
      if (rawDept) {
        const found = departments.find(d => d.toLowerCase().includes(rawDept.toLowerCase()) || rawDept.toLowerCase().includes(d.toLowerCase()));
        if (found) {
          matchedDept = found;
        }
      }

      parsedUsers.push({
        staffNo: staffNoValue,
        name: engName,
        chineseName: chiName,
        email: emailValue,
        role: 'staff',
        department: matchedDept,
        targetPoints: targetPoints,
        password: password
      });
    }

    setBulkPreviewUsers(parsedUsers);
  };

  const handleConfirmBulkImport = async () => {
    setBulkImportError(null);
    setBulkImportSuccessMsg(null);

    if (bulkPreviewUsers.length === 0) {
      setBulkImportError(currentLang === 'zh' ? '※ 当前预览中没有任何有效的教职员账户数据可供导入！' : 'No valid records to import in the current preview.');
      return;
    }

    let successCount = 0;
    let skippedCount = 0;

    for (const previewUsr of bulkPreviewUsers) {
      const emailExists = users.some(u => u.email.trim().toLowerCase() === previewUsr.email.trim().toLowerCase());
      if (emailExists) {
        skippedCount++;
        continue;
      }

      const newUser: User = {
        id: `staff-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        name: previewUsr.name,
        chineseName: previewUsr.chineseName,
        email: previewUsr.email,
        role: 'staff',
        department: previewUsr.department,
        targetPoints: previewUsr.targetPoints,
        ...(previewUsr.password ? { password: previewUsr.password } : {}),
        staffNo: previewUsr.staffNo || undefined
      };

      try { await onAddStaffAccount(newUser); successCount++; }
      catch (error) {
        setBulkImportError(`${successCount} saved. Import stopped: ${error instanceof Error ? error.message : 'Save failed.'}`);
        return;
      }
    }

    if (successCount > 0) {
      const msgZh = `✓ 成功批量导入并激活 ${successCount} 个新职员账号！` + (skippedCount > 0 ? `另外已自动跳过 ${skippedCount} 个系统中已注册的相同邮箱。` : '');
      const msgEn = `Successfully bulk-imported and registered ${successCount} new staff accounts!` + (skippedCount > 0 ? ` (Skipped ${skippedCount} items with email conflicts)` : '');
      setBulkImportSuccessMsg(currentLang === 'zh' ? msgZh : msgEn);
      setBulkImportText('');
      setBulkPreviewUsers([]);
    } else {
      setBulkImportError(currentLang === 'zh' ? '※ 未导入任何账号：检测到此处的邮箱地址在董总人员花名册中均已存在注册。' : 'No accounts imported: all emails listed already exist as registered users.');
    }
  };

  const downloadBulkTemplate = () => {
    const escapeCsv = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;
    const sampleDepartment = departments[0] || 'Information Technology Department (资讯处)';
    const rows = [
      ['Staff No.', 'English Name', 'Chinese Name', 'Email', 'Temporary Password (8+ chars; blank = staff123, must be changed at first sign-in)', 'Department', 'Annual Target Points'],
      ['000431', 'Wong Ken Ming', '黄建明', 'kmwong@dongzong.my', '', sampleDepartment, 10],
      ['000432', 'Tan Mei Ling', '陈美玲', 'mltan@dongzong.my', '', sampleDepartment, 12]
    ];
    const csvContent = "data:text/csv;charset=utf-8,\uFEFF" +
      rows.map(row => row.map(escapeCsv).join(',')).join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", "Dong_Zong_Staff_Bulk_Import_Template.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleBulkFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      if (text) {
        parseBulkImportText(text);
      }
    };
    reader.readAsText(file);
  };

  const startEditStaff = (profile: User) => {
    setEditingStaffVersion(profile.version);
    setEditingStaffId(profile.id);
    setCreateEngName(profile.name);
    setCreateChiName(profile.chineseName);
    setCreateEmail(profile.email);
    setCreatePassword('');
    setCreateDept(profile.department || departments[0] || '');
    setCreatePoints(profile.targetPoints || 10);
    setCreateStaffNo(profile.staffNo || '');
    setCreateRole(profile.role);
    setCreateInactive(profile.isInactive === true);
    setCreationError(null);
    setCreationSuccess(false);
  };

  const cancelEditStaff = () => {
    setEditingStaffId(null);
    setCreateEngName('');
    setCreateChiName('');
    setCreateEmail('');
    setCreatePassword('');
    setCreateDept(departments[0] || '');
    setCreatePoints(10);
    setCreateStaffNo('');
    setCreateRole('staff');
    setCreateInactive(false);
    setCreationError(null);
    setCreationSuccess(false);
  };

  const handleStaffDelete = async (profile: User) => {
    setCreationError(null);
    setCreationSuccess(false);

    // Admin cannot delete themselves to prevent locking out
    if (profile.id === currentUser.id) {
      alert(currentLang === 'zh' ? '※ 无法注销您当前正在使用的管理员账号！' : 'Cannot delete the account you are currently logged in with.');
      return;
    }

    if (window.confirm(
      currentLang === 'zh'
        ? `❓ 确定要彻底注销/删除职员 "${getUserDisplayName(profile, currentLang)}" 的账号吗？该操作会将此账号从董总花名册中永久清除。`
        : `Are you sure you want to permanently delete the staff account for "${getUserDisplayName(profile, currentLang)}"?`
    )) {
      if (!await confirmSave(() => onDeleteStaffAccount(profile.id))) return;
      
      // If we are currently editing this staff, cancel editing
      if (editingStaffId === profile.id) {
        cancelEditStaff();
      }
    }
  };

  const handleToggleStaffInactive = async (profile: User, isInactive: boolean) => {
    setCreationError(null);
    setCreationSuccess(false);

    if (profile.id === currentUser.id && isInactive) {
      setCreationError(currentLang === 'zh' ? '※ 无法停用当前正在使用的账号。' : 'You cannot mark your own active session account as inactive.');
      return;
    }

    if (savingAccountIds.includes(profile.id)) return;
    setSavingAccountIds(ids => [...ids, profile.id]);
    try {
      await onSetStaffInactive(profile.id, isInactive);
      if (editingStaffId === profile.id) setCreateInactive(isInactive);
    } catch (error) {
      setCreationError(currentLang === 'zh'
        ? `未确认保存，请重新加载后再试：${error instanceof Error ? error.message : ''}`
        : `Save was not confirmed. Reload before retrying: ${error instanceof Error ? error.message : ''}`);
    } finally { setSavingAccountIds(ids => ids.filter(id => id !== profile.id)); }
  };

  // Handles adding or editing a department
  const handleDeptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeptError(null);
    setDeptSuccess(null);

    const trimmed = deptFormName.trim();
    if (!trimmed) {
      setDeptError(currentLang === 'zh' ? '※ 部门名称不能为空！' : 'Department name cannot be empty.');
      return;
    }

    if (editingDeptName) {
      // AMEND MODE
      if (trimmed.toLowerCase() === editingDeptName.toLowerCase()) {
        // Unchanged
        setEditingDeptName(null);
        setDeptFormName('');
        return;
      }

      const exists = departments.some(
        d => d.toLowerCase() === trimmed.toLowerCase() && d.toLowerCase() !== editingDeptName.toLowerCase()
      );
      if (exists) {
        setDeptError(currentLang === 'zh' ? '※ 已存在同名的部门处室！' : 'A department with this name already exists.');
        return;
      }

      if (!await confirmSave(() => onUpdateDepartment(editingDeptName, trimmed))) return;
      setDeptSuccess(currentLang === 'zh' ? `✓ 已成功将部门名称改为 "${trimmed}"` : `Successfully renamed department to "${trimmed}"`);
      setEditingDeptName(null);
      setDeptFormName('');
    } else {
      // BRAND NEW ADD MODE
      const exists = departments.some(d => d.toLowerCase() === trimmed.toLowerCase());
      if (exists) {
        setDeptError(currentLang === 'zh' ? '※ 已存在同名的部门处室！' : 'A department with this name already exists.');
        return;
      }

      if (!await confirmSave(() => onAddDepartment(trimmed))) return;
      setDeptSuccess(currentLang === 'zh' ? `✓ 已成功录入新部门 "${trimmed}"` : `Successfully added department "${trimmed}"`);
      setDeptFormName('');
    }

    setTimeout(() => {
      setDeptSuccess(null);
    }, 4000);
  };

  const startEditDept = (dept: string) => {
    setEditingDeptName(dept);
    setDeptFormName(dept);
    setDeptError(null);
    setDeptSuccess(null);
  };

  const cancelEditDept = () => {
    setEditingDeptName(null);
    setDeptFormName('');
    setDeptError(null);
    setDeptSuccess(null);
  };

  const handleDeptDelete = (dept: string) => {
    setDeptError(null);
    setDeptSuccess(null);

    // Safeguard: Do not allow deletion of default departments if children are mapped to it!
    const activeStaff = staffUsers.filter(usr => usr.department === dept);
    if (activeStaff.length > 0) {
      const staffNames = activeStaff.map((staff) => getUserDisplayName(staff, currentLang)).slice(0, 3).join(', ');
      setDeptError(
        currentLang === 'zh'
          ? `※ 无法删除该部门！系统目前有 ${activeStaff.length} 名教职员（如 ${staffNames} 等）归属于本部门下。请首先去教职员管理重置或修改这些职员的部门，然后再执行删除。`
          : `Cannot delete department: ${activeStaff.length} active staff member(s) (e.g. ${staffNames}) are assigned to it.`
      );
      return;
    }

    setConfirmDeleteDept(dept);
  };

  // Submits direct or bulk training records by HR Admin
  const handleDirectBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEntryError(null);
    setEntrySuccess(false);

    if (!entryTitle.trim()) {
      setEntryError(currentLang === 'zh' ? '※ 请填写学时申报项目名称！' : 'Please provide the training project title.');
      return;
    }
    if (!entryOrganiser.trim()) {
      setEntryError(currentLang === 'zh' ? '※ 请填写主办方名称！' : 'Please provide the organizer.');
      return;
    }
    if (!entryDate) {
      setEntryError(currentLang === 'zh' ? '※ 请选择培训日期！' : 'Please select the training date.');
      return;
    }
    if (entryDuration <= 0) {
      setEntryError(currentLang === 'zh' ? '※ 学时时数必须为正数！' : 'Stated hours must be a positive number.');
      return;
    }

    // Determine target users
    const targetUsers: User[] = [];
    const activeStaffUsers = staffUsers;

    if (entryMode === 'individual') {
      const selectedId = directStaffId || (activeStaffUsers[0]?.id);
      const single = activeStaffUsers.find(u => u.id === selectedId);
      if (!single) {
        setEntryError(currentLang === 'zh' ? '※ 请先选择或创建一个有效的职员账号！' : 'Please select a valid staff member account.');
        return;
      }
      targetUsers.push(single);
    } else {
      if (bulkSelectedUserIds.length === 0) {
        setEntryError(currentLang === 'zh' ? '※ 请至少勾选一位职员进行批量发放！' : 'Please select at least one staff member for bulk entry.');
        return;
      }
      bulkSelectedUserIds.forEach(id => {
        const u = activeStaffUsers.find(usr => usr.id === id);
        if (u) targetUsers.push(u);
      });
    }

    // Build the records
    const newRecordsList: TrainingRecord[] = targetUsers.map(u => ({
      id: `${recordBatchId}-${u.id}`,
      staffName: u.name || u.chineseName,
      staffEmail: u.email,
      department: u.department,
      title: entryTitle.trim(),
      organiser: entryOrganiser.trim(),
      type: entryType,
      date: entryDate,
      endDate: entryEndDate ? entryEndDate : undefined,
      duration: Number(entryDuration),
      venue: entryVenue.trim() || (currentLang === 'zh' ? '董总多功能厅 (Dong Zong Hall)' : 'Dong Zong Multi-Purpose Hall'),
      description: entryDescription.trim() || (currentLang === 'zh' ? '由培训/人事管理员统一录入并核实的学时记录。' : 'Direct training credit assigned and verified by Administrator.'),
      skillArea: entrySkillArea,
      lecturer: entryLecturer ? entryLecturer.trim() : undefined,
      trainingTime: entryTrainingTime ? entryTrainingTime.trim() : undefined,
      submissionDate: new Date().toISOString().split('T')[0],
      status: entryStatus,
      remarks: currentLang === 'zh' ? '人事部直录学时入账' : 'Admin assigned direct credit'
    }));

    // Trigger parent callback
    if (!await confirmSave(() => onAddRecordsByAdmin(newRecordsList))) return;
    setRecordBatchId(crypto.randomUUID());

    // Reset Form and set success state
    setEntrySuccess(true);
    setEntryTitle('');
    setEntryOrganiser('');
    setEntryVenue('');
    setEntryDescription('');
    setEntryEndDate('');
    setEntryLecturer('');
    setEntryTrainingTime('');
    setBulkSelectedUserIds([]);
    
    // Clear success banner after 4 seconds
    setTimeout(() => {
      setEntrySuccess(false);
    }, 4000);
  };

  React.useEffect(() => {
    // Keep directStaffId set to an active staff user.
    const activeStaff = getActiveStaffUsers(users);
    if (activeStaff.length > 0 && (!directStaffId || !activeStaff.some(usr => usr.id === directStaffId))) {
      setDirectStaffId(activeStaff[0].id);
    }
  }, [users, directStaffId]);

  // Submits the HR review decision
  const handleReviewSubmission = async (status: 'Verified' | 'Rejected') => {
    if (!reviewingRecord) return;
    const latestRecord = records.find(record => record.id === reviewingRecord.id);
    if (hasRecordConflict(latestRecord, reviewingRecord)) {
      alert(currentLang === 'zh'
        ? '此申报记录已被其他用户更新。为避免覆盖资料，请重新打开最新记录后再审核。'
        : 'This claim was updated by another user. To avoid overwriting changes, please reopen the latest record before reviewing.');
      setReviewingRecord(null);
      setReviewRemarks('');
      return;
    }
    if (currentUser.role === 'hr_agent' && reviewingRecord.staffEmail === currentUser.email) {
      alert(currentLang === 'zh' ? '※ 安全限制：您不能审核或批准您自己提交的申报记录。' : 'Security Guardrail: Self-auditing is strictly forbidden.');
      return;
    }
    if (status === 'Rejected' && !reviewRemarks.trim()) {
      alert(currentLang === 'zh'
        ? 'HR 驳回职员培训申报时必须填写原因，不能使用系统自动生成原因。'
        : 'HR must enter a rejection reason before returning a staff training submission.');
      return;
    }
    const finalRemarks = reviewRemarks.trim() || (
      currentLang === 'zh' ? '经审核确认无误，学时入账。' : 'Claim verified. Credits successfully added.'
    );

    if (!await confirmSave(() => onVerifyRecord(reviewingRecord.id, status, finalRemarks, Number(reviewHours)))) return;
    setReviewingRecord(null);
    setReviewRemarks('');
  };

  // Admin manual corrections submission
  const handleAdminRecordEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord) return;
    const latestRecord = records.find(record => record.id === editingRecord.id);
    if (hasRecordConflict(latestRecord, editingRecord)) {
      alert(currentLang === 'zh'
        ? '此申报记录已被其他用户更新。为避免覆盖资料，请重新打开最新记录后再编辑。'
        : 'This claim was updated by another user. To avoid overwriting changes, please reopen the latest record before editing.');
      setEditingRecord(null);
      return;
    }
    if (!await confirmSave(() => onEditRecordByAdmin(editingRecord.id, {
      title: editTitle,
      organiser: editOrganiser,
      duration: Number(editDuration),
      endDate: editEndDate ? editEndDate : undefined,
      lecturer: editLecturer ? editLecturer : undefined,
      trainingTime: editTrainingTime ? editTrainingTime : undefined
    }))) return;
    setEditingRecord(null);
  };

  // Export dynamically to CSV
  const handleExportCSV = () => {
    // Columns: Staff No, Staff Name, Email, Department, Verified Hours, Verified Points, Target Reached
    const headers = ['Staff No,Staff Name,Email,Department,Verified Hours,Verified Points,Target Reached (10 pts)'];
    const rows = staffUsers.map(usr => {
      const stats = calculateStaffStats(usr.email);
      return `"${usr.staffNo || ''}","${usr.name}","${usr.email}","${usr.department}",${stats.hours},${stats.points},"${stats.reached ? 'YES' : 'NO'}"`;
    });
    
    const csvContent = "data:text/csv;charset=utf-8,\uFEFF" + [headers, ...rows].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `Dong_Zong_Staff_Training_Point_Summary_2026.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const filteredAuditLogs = auditLogs.filter((log) => {
    const parsedTimestamp = Date.parse(log.timestamp);
    const logDate = Number.isNaN(parsedTimestamp) ? '' : new Date(parsedTimestamp).toISOString().slice(0, 10);
    const role = log.actorRole || 'system';
    const matchesDateFrom = !auditDateFrom || (logDate && logDate >= auditDateFrom);
    const matchesDateTo = !auditDateTo || (logDate && logDate <= auditDateTo);
    const matchesRole = auditActorRoleFilter === 'all' || role === auditActorRoleFilter;
    const matchesAction = auditActionFilter === 'all' || log.action === auditActionFilter;
    return matchesDateFrom && matchesDateTo && matchesRole && matchesAction;
  });

  const auditActionOptions = Array.from(new Set(auditLogs.map(log => log.action))).sort();

  const handleExportAuditLogs = () => {
    const escapeCsv = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const rows = filteredAuditLogs.map((log) => {
      const record = records.find((item) => item.id === log.recordId);
      const targetName = record ? displayRecordStaffName(record) : log.staffName;
      const actorRole = log.actorRole === 'hr_admin'
        ? 'HR Admin'
        : log.actorRole === 'hr_agent'
          ? 'HR Agent'
          : log.actorRole === 'staff'
            ? 'Staff'
            : 'System';

      return [
        log.id,
        log.timestamp,
        log.actorName,
        actorRole,
        log.actorEmail || '',
        log.action,
        targetName,
        log.recordId,
        log.recordTitle,
        log.remarks || ''
      ].map(escapeCsv).join(',');
    });

    const csvContent = "data:text/csv;charset=utf-8,\uFEFF" + [
      'Log ID,Timestamp,Actor Name,Actor Role,Actor Email,Action,Target,Record ID,Item / Activity,Remarks',
      ...rows
    ].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `Dong_Zong_System_Activity_Logbook_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExportSystemBackup = async () => {
    try {
      const backup = await fetchBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `dztraining-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(link.href);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Backup export failed.');
    }
  };

  // Filter records
  const filteredRecords = records.filter(rec => {
    const matchesSearch = rec.title.toLowerCase().includes(searchQuery.toLowerCase()) || 
                          displayRecordStaffName(rec).toLowerCase().includes(searchQuery.toLowerCase()) ||
                          rec.staffName.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          rec.organiser.toLowerCase().includes(searchQuery.toLowerCase());
    
    // Exact division match
    const matchesDept = deptFilter === 'all' || rec.department === deptFilter;
    const matchesStatus = statusFilter === 'all' || rec.status === statusFilter;

    return matchesSearch && matchesDept && matchesStatus;
  });

  const recentAuditCount = auditLogs.slice(0, 10).length;
  const hrActionCount = filteredAuditLogs.filter(log => log.actorRole === 'hr_admin' || log.actorRole === 'hr_agent').length;
  const staffActionCount = filteredAuditLogs.filter(log => log.actorRole === 'staff').length;

  return (
    <div className="space-y-6">
      {/* Tab Selector Menu Container */}
      <div className="bg-white rounded-2xl border border-slate-205 overflow-hidden shadow-xs">
        {/* Header Bar */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-slate-50 border-b border-slate-200">
          <div className="flex items-center space-x-2">
            <div className="p-1 px-1.5 bg-blue-50 rounded-lg text-blue-700">
              <ListCollapse className="w-4 h-4" />
            </div>
            <span className="font-bold text-xs sm:text-sm text-slate-700 font-sans">
              {currentLang === 'zh' ? '核实工作台功能导航' : 'Verification Workshop Navigation'}
            </span>
            <span className="hidden sm:inline-block px-2 py-0.5 text-[10px] bg-amber-100 text-amber-800 font-extrabold rounded-full">
              {adminTab === 'approvals' && (currentLang === 'zh' ? '未审与所有申报' : 'All Submissions')}
              {adminTab === 'staff-summary' && (currentLang === 'zh' ? '教师与职员档案汇总' : 'Staff Archives')}
              {adminTab === 'direct-bulk-entry' && (currentLang === 'zh' ? '代录系统与发证' : 'Direct & Bulk Entry')}
              {adminTab === 'rules' && (currentLang === 'zh' ? '积分与标准制定' : 'Points & Standards')}
              {adminTab === 'password' && (currentLang === 'zh' ? '安全设置与验证锁' : 'Security Locks')}
              {adminTab === 'staff-creation' && (currentLang === 'zh' ? '账号创建中心' : 'Staffs Setup')}
              {adminTab === 'department-settings' && (currentLang === 'zh' ? '部门系统设置' : 'Depts Setup')}
              {adminTab === 'evaluation-settings' && (currentLang === 'zh' ? '培训评价模板' : 'Evaluation Templates')}
              {adminTab === 'audit' && (currentLang === 'zh' ? '系统核查审计日志' : 'Audit Logs')}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setIsMenuCollapsed(!isMenuCollapsed)}
            className="flex items-center space-x-1.5 px-3 py-1.5 bg-white hover:bg-slate-50 active:bg-slate-100 border border-slate-200 rounded-lg text-xs font-sans font-bold text-slate-600 transition cursor-pointer shadow-xs select-none"
          >
            {isMenuCollapsed ? (
              <>
                <ChevronDown className="w-3.5 h-3.5 text-blue-600 animate-pulse" />
                <span>{currentLang === 'zh' ? '展开菜单' : 'Expand Menu'}</span>
              </>
            ) : (
              <>
                <ChevronUp className="w-3.5 h-3.5 text-blue-600" />
                <span>{currentLang === 'zh' ? '收起菜单' : 'Collapse Menu'}</span>
              </>
            )}
          </button>
        </div>

        {/* Menu Buttons Frame */}
        <div className={`transition-all duration-300 overflow-hidden ${
          isMenuCollapsed ? 'max-h-0' : 'max-h-[1000px] opacity-100 py-1'
        }`}>
          <div className="flex flex-wrap bg-white p-2">
            <button
              onClick={() => {
                setAdminTab('approvals');
                if (window.innerWidth < 1024) setIsMenuCollapsed(true);
              }}
              className={`py-3.5 px-5 text-xs sm:text-sm font-semibold tracking-wide border-b-2 transition duration-150 flex items-center space-x-2 ${
                adminTab === 'approvals'
                  ? 'border-blue-600 text-blue-700 font-bold'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{t.allSubmissions} ({pendingCount})</span>
            </button>
            <button
              onClick={() => {
                setAdminTab('staff-summary');
                if (window.innerWidth < 1024) setIsMenuCollapsed(true);
              }}
              className={`py-3.5 px-5 text-xs sm:text-sm font-semibold tracking-wide border-b-2 transition duration-150 flex items-center space-x-2 ${
                adminTab === 'staff-summary'
                  ? 'border-blue-600 text-blue-700 font-bold'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Layers className="w-4 h-4 shrink-0" />
              <span>{t.staffProfiles}</span>
            </button>
            <button
              onClick={() => {
                setAdminTab('direct-bulk-entry');
                if (window.innerWidth < 1024) setIsMenuCollapsed(true);
              }}
              className={`py-3.5 px-5 text-xs sm:text-sm font-semibold tracking-wide border-b-2 transition duration-150 flex items-center space-x-2 ${
                adminTab === 'direct-bulk-entry'
                  ? 'border-blue-600 text-blue-700 font-bold'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Award className="w-4 h-4 text-amber-600 animate-pulse shrink-0" />
              <span className="font-extrabold">{currentLang === 'zh' ? '代录与批量发证' : 'Direct & Bulk Entry'}</span>
            </button>
            {(currentUser.role === 'hr_admin' || currentUser.role === 'hr_agent') && (
              <button
                onClick={() => {
                  setAdminTab('rules');
                  if (window.innerWidth < 1024) setIsMenuCollapsed(true);
                }}
                className={`py-3.5 px-5 text-xs sm:text-sm font-semibold tracking-wide border-b-2 transition duration-150 flex items-center space-x-2 ${
                  adminTab === 'rules'
                    ? 'border-blue-600 text-blue-700 font-bold'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Settings className="w-4 h-4 shrink-0" />
                <span>{t.pointScheme}</span>
              </button>
            )}
            {(currentUser.role === 'hr_admin' || currentUser.role === 'hr_agent') && (
              <button
                onClick={() => {
                  setAdminTab('password');
                  if (window.innerWidth < 1024) setIsMenuCollapsed(true);
                }}
                className={`py-3.5 px-5 text-xs sm:text-sm font-semibold tracking-wide border-b-2 transition duration-150 flex items-center space-x-2 ${
                  adminTab === 'password'
                    ? 'border-blue-600 text-blue-700 font-bold'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Lock className="w-4 h-4 shrink-0" />
                <span>{currentLang === 'zh' ? '管理员审核密码设置' : 'Security Settings'}</span>
              </button>
            )}
            <button
              onClick={() => {
                setAdminTab('evaluation-settings');
                if (window.innerWidth < 1024) setIsMenuCollapsed(true);
              }}
              className={`py-3.5 px-5 text-xs sm:text-sm font-semibold tracking-wide border-b-2 transition duration-150 flex items-center space-x-2 ${
                adminTab === 'evaluation-settings'
                  ? 'border-blue-600 text-blue-700 font-bold'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <FileEdit className="w-4 h-4 shrink-0" />
              <span>{currentLang === 'zh' ? '培训评价模板' : 'Evaluation Templates'}</span>
            </button>
            <button
              onClick={() => {
                setAdminTab('staff-creation');
                if (window.innerWidth < 1024) setIsMenuCollapsed(true);
              }}
              className={`py-3.5 px-5 text-xs sm:text-sm font-semibold tracking-wide border-b-2 transition duration-150 flex items-center space-x-2 ${
                adminTab === 'staff-creation'
                  ? 'border-blue-600 text-blue-700 font-bold'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              <span>{currentLang === 'zh' ? '职员账号创建中心' : 'Staff Register Station'}</span>
            </button>
            {currentUser.role === 'hr_admin' && (
              <button
                onClick={() => {
                  setAdminTab('department-settings');
                  if (window.innerWidth < 1024) setIsMenuCollapsed(true);
                }}
                className={`py-3.5 px-5 text-xs sm:text-sm font-semibold tracking-wide border-b-2 transition duration-150 flex items-center space-x-2 ${
                  adminTab === 'department-settings'
                    ? 'border-blue-600 text-blue-700 font-bold'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Building className="w-4 h-4 shrink-0" />
                <span>{currentLang === 'zh' ? '处室/部门管理设置' : 'Department Settings'}</span>
              </button>
            )}
            {currentUser.role === 'hr_admin' && (
              <button
                onClick={() => {
                  setAdminTab('audit');
                  if (window.innerWidth < 1024) setIsMenuCollapsed(true);
                }}
                className={`py-3.5 px-5 text-xs sm:text-sm font-semibold tracking-wide border-b-2 transition duration-150 flex items-center space-x-2 ${
                  adminTab === 'audit'
                    ? 'border-blue-600 text-blue-750 font-bold'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <ListCollapse className="w-4 h-4 shrink-0" />
                <span>{currentLang === 'zh' ? '系统核实日志' : 'System Activity Logbook'}</span>
              </button>
            )}
          </div>
        </div>

        {/* When collapsed, display an extremely tidy single-line feedback bar */}
        {isMenuCollapsed && (
          <div className="bg-slate-50/70 px-5 py-3 flex items-center justify-between text-xs text-slate-600 font-medium font-sans border-t border-slate-100">
            <div className="flex items-center space-x-1.5 min-w-0">
              <span className="text-blue-500 select-none animate-pulse">📌</span>
              <span className="font-extrabold text-slate-700 truncate">
                {currentLang === 'zh' ? '当前视图：' : 'Active Workspace: '}
                {adminTab === 'approvals' && (currentLang === 'zh' ? `${t.allSubmissions} (${pendingCount})` : `${t.allSubmissions} (${pendingCount})`)}
                {adminTab === 'staff-summary' && (currentLang === 'zh' ? t.staffProfiles : 'Staff Profiles')}
                {adminTab === 'direct-bulk-entry' && (currentLang === 'zh' ? '代录与批量发证' : 'Direct & Bulk Entry')}
                {adminTab === 'rules' && t.pointScheme}
                {adminTab === 'password' && (currentLang === 'zh' ? '管理员审核密码设置' : 'Security Settings')}
                {adminTab === 'staff-creation' && (currentLang === 'zh' ? '职员账号创建中心' : 'Staff Register Station')}
                {adminTab === 'department-settings' && (currentLang === 'zh' ? '处室/部门管理设置' : 'Department Settings')}
                {adminTab === 'evaluation-settings' && (currentLang === 'zh' ? '培训评价模板设置' : 'Evaluation Template Settings')}
                {adminTab === 'audit' && (currentLang === 'zh' ? '系统核实日志' : 'System Activity Logbook')}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setIsMenuCollapsed(false)}
              className="text-blue-650 hover:text-blue-800 font-bold text-[11px] shrink-0 cursor-pointer flex items-center gap-1 bg-white border border-slate-200 rounded-md px-2 py-1 shadow-2xs hover:shadow-xs transition ml-2"
            >
              {currentLang === 'zh' ? '切换模块 ➔' : 'Switch ➔'}
            </button>
          </div>
        )}
      </div>

      {/* PRIORITY ACTIONS */}
      <div className="bg-gradient-to-r from-slate-950 via-blue-950 to-indigo-950 text-white rounded-3xl border border-slate-800 p-5 md:p-6 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="text-[10px] font-black tracking-[0.25em] uppercase text-amber-300">
              {currentLang === 'zh' ? '今日优先处理' : 'Today Priority Desk'}
            </div>
            <h3 className="text-xl font-black mt-1">
              {currentLang === 'zh' ? '先处理最影响流程的项目' : 'Start with the work that blocks the workflow'}
            </h3>
            <p className="text-xs text-blue-100 mt-1">
              {currentLang === 'zh' ? '系统已把待核实、未达标与近期活动整理成快捷入口。' : 'Pending reviews, below-target staff, and recent activity are grouped as quick actions.'}
            </p>
          </div>
          <div className={`grid grid-cols-1 ${currentUser.role === 'hr_admin' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3 w-full lg:w-auto`}>
            <button
              type="button"
              onClick={() => {
                setAdminTab('approvals');
                setStatusFilter('Pending Verification');
                setDeptFilter('all');
                setSearchQuery('');
              }}
              className="bg-white/10 hover:bg-white/15 border border-white/15 rounded-2xl p-4 text-left transition"
            >
              <div className="text-2xl font-black text-amber-300">{pendingCount}</div>
              <div className="text-xs font-bold">{currentLang === 'zh' ? '待核实申报' : 'Pending Reviews'}</div>
              <div className="text-[10px] text-blue-100 mt-1">{currentLang === 'zh' ? '立即进入审核队列' : 'Open review queue'}</div>
            </button>
            <button
              type="button"
              onClick={() => {
                setAdminTab('staff-summary');
                setComplianceFilter('notReached');
                setSearchQuery('');
              }}
              className="bg-white/10 hover:bg-white/15 border border-white/15 rounded-2xl p-4 text-left transition"
            >
              <div className="text-2xl font-black text-rose-300">{notReachedCount}</div>
              <div className="text-xs font-bold">{currentLang === 'zh' ? '未达标职员' : 'Below Target Staff'}</div>
              <div className="text-[10px] text-blue-100 mt-1">{currentLang === 'zh' ? '查看年度积分风险' : 'View annual point risk'}</div>
            </button>
            {currentUser.role === 'hr_admin' && (
              <button
                type="button"
                onClick={() => setAdminTab('audit')}
                className="bg-white/10 hover:bg-white/15 border border-white/15 rounded-2xl p-4 text-left transition"
              >
                <div className="text-2xl font-black text-emerald-300">{recentAuditCount}</div>
                <div className="text-xs font-bold">{currentLang === 'zh' ? '近期活动' : 'Recent Activity'}</div>
                <div className="text-[10px] text-blue-100 mt-1">{currentLang === 'zh' ? '检查系统追溯记录' : 'Review audit trail'}</div>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* METRICS STACK */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {/* Total submissions */}
        <button
          type="button"
          onClick={() => {
            setAdminTab('approvals');
            setStatusFilter('all');
            setDeptFilter('all');
            setSearchQuery('');
          }}
          className={`text-left p-5 flex items-center justify-between rounded-3xl border shadow-xs transition duration-200 cursor-pointer select-none hover:scale-[1.02] hover:shadow-md active:scale-[0.98] focus:outline-hidden ${
            adminTab === 'approvals' && statusFilter === 'all'
              ? 'ring-2 ring-blue-600 border-blue-600 bg-blue-50/20'
              : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/30'
          }`}
          title={currentLang === 'zh' ? '点击跳转至：全员申报（全部列表）' : 'Click to view: All submissions'}
        >
          <div>
            <span className="text-[11px] text-slate-500 uppercase tracking-widest block font-bold">
              {t.totalSubmissions}
            </span>
            <span className="text-2xl font-black text-slate-800 font-display">
              {totalSubmissionsCount}
            </span>
          </div>
          <div className="p-3 bg-slate-50 text-slate-500 rounded-xl">
            <Layers className="w-5 h-5" />
          </div>
        </button>

        {/* Pending with Red alert tag */}
        <button
          type="button"
          onClick={() => {
            setAdminTab('approvals');
            setStatusFilter('Pending Verification');
            setDeptFilter('all');
            setSearchQuery('');
          }}
          className={`text-left p-5 flex items-center justify-between rounded-3xl border shadow-xs transition duration-200 cursor-pointer select-none hover:scale-[1.02] hover:shadow-md active:scale-[0.98] focus:outline-hidden ${
            adminTab === 'approvals' && statusFilter === 'Pending Verification'
              ? 'ring-2 ring-amber-500 border-amber-500 bg-amber-50/40'
              : (pendingCount > 0 
                  ? 'bg-amber-50/30 border-amber-300 hover:border-amber-400 hover:bg-amber-50/60' 
                  : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/30')
          }`}
          title={currentLang === 'zh' ? '点击跳转至：待审核件' : 'Click to view: Pending audit items'}
        >
          <div>
            <span className="text-[11px] text-slate-500 uppercase tracking-widest block font-bold">
              {currentLang === 'zh' ? '待审核件' : 'Pending Verification'}
            </span>
            <span className={`text-2xl font-black font-display flex items-center ${
              pendingCount > 0 ? 'text-amber-750 font-black' : 'text-slate-800'
            }`}>
              {pendingCount}
              {pendingCount > 0 && <span className="ml-2 w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>}
            </span>
          </div>
          <div className="p-3 bg-amber-100/80 text-amber-700 rounded-xl">
            <Clock className="w-5 h-5" />
          </div>
        </button>

        {/* Verified hours */}
        <button
          type="button"
          onClick={() => {
            setAdminTab('approvals');
            setStatusFilter('Verified');
            setDeptFilter('all');
            setSearchQuery('');
          }}
          className={`text-left p-5 flex items-center justify-between rounded-3xl border shadow-xs transition duration-200 cursor-pointer select-none hover:scale-[1.02] hover:shadow-md active:scale-[0.98] focus:outline-hidden ${
            adminTab === 'approvals' && statusFilter === 'Verified'
              ? 'ring-2 ring-emerald-500 border-emerald-500 bg-emerald-50/20'
              : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/30'
          }`}
          title={currentLang === 'zh' ? '点击跳转至：已核实通过列表' : 'Click to view: Approved items'}
        >
          <div>
            <span className="text-[11px] text-slate-500 uppercase tracking-widest block font-bold">
              {t.recordsVerified}
            </span>
            <span className="text-2xl font-black text-blue-700 font-display">
              {verifiedCount}
            </span>
          </div>
          <div className="p-3 bg-blue-50 text-blue-600 rounded-xl">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </button>

        {/* Targets achieved */}
        <button
          type="button"
          onClick={() => {
            setAdminTab('staff-summary');
            setComplianceFilter('reached');
            setSearchQuery('');
          }}
          className={`text-left p-5 flex items-center justify-between rounded-3xl border shadow-xs transition duration-200 cursor-pointer select-none hover:scale-[1.02] hover:shadow-md active:scale-[0.98] focus:outline-hidden ${
            adminTab === 'staff-summary' && complianceFilter === 'reached'
              ? 'ring-2 ring-blue-600 border-blue-600 bg-blue-50/20'
              : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/30'
          }`}
          title={currentLang === 'zh' ? '点击查看：已达成10积分考核指标的职员名单' : 'Click to filter: Staff who met target'}
        >
          <div>
            <span className="text-[11px] text-slate-500 uppercase tracking-widest block font-bold">
              {currentLang === 'zh' ? '已达10分目标人数' : 'Reached 10 pts target'}
            </span>
            <span className="text-2xl font-black text-blue-700 font-display">
              {reachedCount} <span className="text-xs text-slate-400 font-normal">/ {staffUsers.length}</span>
            </span>
          </div>
          <div className="p-3 bg-blue-50 text-blue-700 rounded-xl">
            <Award className="w-5 h-5" />
          </div>
        </button>

        {/* Not reached targets */}
        <button
          type="button"
          onClick={() => {
            setAdminTab('staff-summary');
            setComplianceFilter('notReached');
            setSearchQuery('');
          }}
          className={`text-left p-5 flex items-center justify-between rounded-3xl border shadow-xs transition duration-200 cursor-pointer select-none hover:scale-[1.02] hover:shadow-md active:scale-[0.98] focus:outline-hidden ${
            adminTab === 'staff-summary' && complianceFilter === 'notReached'
              ? 'ring-2 ring-rose-500 border-rose-500 bg-rose-50/25'
              : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/30'
          }`}
          title={currentLang === 'zh' ? '点击查看：未达标考核指标教职员名单' : 'Click to filter: Below target staff'}
        >
          <div>
            <span className="text-[11px] text-slate-500 uppercase tracking-widest block font-bold">
              {currentLang === 'zh' ? '未满10分考核人数' : 'Below target staff'}
            </span>
            <span className="text-2xl font-black text-rose-700 font-display">
              {notReachedCount}
            </span>
          </div>
          <div className="p-3 bg-rose-50 text-rose-600 rounded-xl">
            <XCircle className="w-5 h-5" />
          </div>
        </button>
      </div>

      {/* VIEW: VERIFICATIONS PORTAL */}
      {adminTab === 'approvals' && (
        <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b">
            <div>
              <h2 className="text-lg font-bold text-slate-800">
                {currentLang === 'zh' ? '全员申报审核台' : 'All Staff Submissions Review Station'}
              </h2>
              <p className="text-xs text-slate-500">
                {currentLang === 'zh' ? '审核职员填写的培训小时，通过佐证文件转换最终积分' : 'Verify proof transcripts, approve or request correction adjustments.'}
              </p>
            </div>

            {/* Admin filters */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                className="bg-slate-50 border border-slate-200 text-slate-700 text-xs px-2.5 py-1.5 rounded-lg font-semibold"
              >
                <option value="all">{t.filterDepartment}</option>
                {departments.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept.split(' (')[0]}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="bg-slate-50 border border-slate-200 text-slate-700 text-xs px-2.5 py-1.5 rounded-lg font-semibold"
              >
                <option value="all">{t.filterStatus}</option>
                <option value="Pending Verification">{t.pending}</option>
                <option value="Verified">{t.verified}</option>
                <option value="Rejected">{t.rejected}</option>
              </select>
            </div>
          </div>

          {/* Search bar */}
          <div className="relative">
            <input
              type="text"
              placeholder={currentLang === 'zh' ? '输入申报员工姓名、培训项目名称、举办单位搜索...' : 'Search by staff name, title, organizer...'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-slate-50 text-slate-700 border border-slate-200 pl-10 pr-4 py-3 rounded-xl text-sm focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-blue-600 transition"
            />
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">🔍</span>
          </div>

          {/* Full Table Grid */}
          {filteredRecords.length === 0 ? (
            <div className="text-center py-16 text-slate-400 text-sm">
              {currentLang === 'zh' ? '暂无符合检索条件的职员培训申报。' : 'No staff validation sheets found matching filters.'}
            </div>
          ) : (
            <div>
              {/* Desktop Table Layout */}
              <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200/60">
                <table className="w-full text-left text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase text-xs tracking-wider">
                      <th className="p-4">{currentLang === 'zh' ? '职员姓名 / 编号' : 'Staff Name / No.'}</th>
                      <th className="p-4">{t.trainingTitle}</th>
                      <th className="p-4">{t.durationHours}</th>
                      <th className="p-4">{t.status}</th>
                      <th className="p-4 text-right">{currentLang === 'zh' ? '审核管理' : 'Action Options'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRecords.map((rec) => {
                      const staff = getRecordStaff(rec);
                      return (
                      <tr key={rec.id} className="hover:bg-slate-50/50 transition duration-150">
                        <td className="p-4 whitespace-nowrap">
                          <div className="font-bold text-slate-800">{displayRecordStaffName(rec)}</div>
                          {staff && (
                            <div className="mt-0.5 text-xs text-slate-400">
                              {currentLang === 'zh'
                                ? staff.name
                                : staff.chineseName}
                            </div>
                          )}
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-700">
                              {currentLang === 'zh' ? '职员编号' : 'Staff No.'}: {staff?.staffNo || 'N/A'}
                            </span>
                            <span className="text-xs text-slate-400 font-mono">{rec.department.split(' ')[0]}</span>
                          </div>
                        </td>
                        <td className="p-4">
                          <div className="font-semibold text-slate-800 leading-tight">{rec.title}</div>
                          <div className="text-xs text-slate-400 mt-0.5 max-w-sm truncate">{rec.organiser} • {rec.date}</div>
                          {rec.fileName && (
                            <button
                              type="button"
                              onClick={() => {
                                setPreviewAttachmentRecord(rec);
                                setZoomMultiplier(1);
                              }}
                              className="mt-1.5 flex items-center gap-1 text-[11px] text-emerald-700 bg-emerald-50/70 border border-emerald-200 hover:bg-emerald-100/70 hover:text-emerald-800 rounded-lg px-2 py-0.5 w-fit transition cursor-pointer"
                              title={currentLang === 'zh' ? '查看附件审查报告' : 'Inspect training attachment'}
                            >
                              <Paperclip className="w-3 h-3 text-emerald-600 shrink-0" />
                              <span className="font-mono truncate max-w-[200px]" title={rec.fileName}>{rec.fileName}</span>
                              {rec.fileSize && <span className="text-slate-400 text-[10px]">({rec.fileSize})</span>}
                            </button>
                          )}
                        </td>
                        <td className="p-4 font-mono text-xs whitespace-nowrap">
                          <span className="font-bold text-slate-700 bg-slate-100 border px-2 py-0.5 rounded">
                            {rec.duration} hours
                          </span>
                        </td>
                        <td className="p-4 whitespace-nowrap">
                          <span className={`inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                            rec.status === 'Verified' ? 'bg-emerald-50 border border-emerald-200 text-emerald-700' : rec.status === 'Rejected' ? 'bg-rose-50 border border-rose-250 text-rose-700' : 'bg-amber-50 border border-amber-200 text-amber-700'
                          }`}>
                            <span>{rec.status === 'Verified' ? t.verified : rec.status === 'Rejected' ? t.rejected : t.pending}</span>
                          </span>
                        </td>
                        <td className="p-4 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end space-x-2">
                            {/* QUICK EDIT FOR ADMIN CORRECTIONS - Super Admin only */}
                            {currentUser.role === 'hr_admin' && (
                              <button
                                onClick={() => {
                                  setEditingRecord(rec);
                                  setEditTitle(rec.title);
                                  setEditOrganiser(rec.organiser);
                                  setEditDuration(rec.duration);
                                  setEditEndDate(rec.endDate || '');
                                  setEditLecturer(rec.lecturer || '');
                                  setEditTrainingTime(rec.trainingTime || '');
                                }}
                                className="p-1.5 bg-sky-50 hover:bg-sky-100 text-sky-800 rounded-lg transition"
                                title={currentLang === 'zh' ? '修正申报时数数据' : 'Edit claim data directly'}
                              >
                                <FileEdit className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {/* REVIEW PORTAL MODAL TRIGGER */}
                            {(rec.status === 'Pending Verification' || currentUser.role === 'hr_admin') && (
                              currentUser.role === 'hr_agent' && rec.staffEmail === currentUser.email ? (
                                <span className="text-[10px] text-rose-600 bg-rose-50 border border-rose-100 px-2.5 py-1.5 rounded-lg flex items-center space-x-1 font-bold">
                                  <span>🔒</span>
                                  <span>{currentLang === 'zh' ? '自审受限' : 'Self Audit Locked'}</span>
                                </span>
                              ) : (
                                <button
                                  onClick={() => {
                                    setReviewingRecord(rec);
                                    setReviewRemarks(rec.remarks || '');
                                    setReviewHours(rec.duration);
                                  }}
                                  className={`px-3 py-1.5 text-xs font-bold rounded-lg transition flex items-center space-x-1 cursor-pointer ${
                                    rec.status === 'Pending Verification'
                                      ? 'bg-amber-500 hover:bg-amber-400 text-slate-900 border border-amber-400 shadow-sm'
                                      : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                                  }`}
                                >
                                  <span>{rec.status === 'Pending Verification' ? (currentLang === 'zh' ? '核实' : 'Audit') : (currentLang === 'zh' ? '重审' : 'Re-audit')}</span>
                                </button>
                              )
                            )}
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Card Stack Layout */}
              <div className="block md:hidden space-y-4">
                {filteredRecords.map((rec) => {
                  const staff = getRecordStaff(rec);
                  return (
                  <div 
                    key={rec.id} 
                    className="p-4 bg-slate-50/55 rounded-2xl border border-slate-200 space-y-3 shadow-xs"
                  >
                    <div className="flex justify-between items-start gap-2">
                      <div className="space-y-0.5">
                        <h4 className="font-black text-slate-850 text-sm leading-snug">
                          {displayRecordStaffName(rec)}
                        </h4>
                        {staff && (
                          <div className="text-[11px] text-slate-500">
                            {currentLang === 'zh' ? staff.name : staff.chineseName}
                          </div>
                        )}
                        <div className="text-[11px] font-bold text-slate-400 font-mono tracking-tight">
                          {currentLang === 'zh' ? '职员编号' : 'Staff No.'}: {staff?.staffNo || 'N/A'} • {rec.department.split(' ')[0]} • {rec.date}
                        </div>
                      </div>
                      <span className={`inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                        rec.status === 'Verified' ? 'bg-emerald-50 border border-emerald-150 text-emerald-700' : rec.status === 'Rejected' ? 'bg-rose-50 border border-rose-150 text-rose-700' : 'bg-amber-50 border border-amber-150 text-amber-700'
                      }`}>
                        <span className={`w-1 h-1 rounded-full ${
                          rec.status === 'Verified' ? 'bg-emerald-400' : rec.status === 'Rejected' ? 'bg-rose-400' : 'bg-amber-400'
                        }`}></span>
                        <span>{rec.status === 'Verified' ? t.verified : rec.status === 'Rejected' ? t.rejected : t.pending}</span>
                      </span>
                    </div>

                    <div className="bg-white p-3 rounded-xl border border-slate-100 space-y-1">
                      <div className="font-bold text-xs text-slate-800 leading-snug">
                        {rec.title}
                      </div>
                      <div className="text-[10px] text-slate-450 font-medium whitespace-nowrap overflow-hidden text-ellipsis">
                        {rec.organiser}
                      </div>
                      <div className="text-[10px] text-sky-800 font-black pt-1 block">
                        ⚡ {rec.duration} {currentLang === 'zh' ? '小时 (申报)' : 'hrs (Claimed)'}
                      </div>
                    </div>

                    {rec.fileName && (
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewAttachmentRecord(rec);
                          setZoomMultiplier(1);
                        }}
                        className="flex items-center gap-1.5 text-[10px] font-mono font-bold text-emerald-700 bg-emerald-50/80 border border-emerald-200 rounded-lg px-2.5 py-1 w-full transition cursor-pointer"
                      >
                        <Paperclip className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span className="truncate flex-1 text-left">{rec.fileName}</span>
                      </button>
                    )}

                    <div className="flex items-center justify-end gap-2.5 pt-1.5 border-t border-slate-100">
                      {/* QUICK EDIT */}
                      {currentUser.role === 'hr_admin' && (
                        <button
                          onClick={() => {
                            setEditingRecord(rec);
                            setEditTitle(rec.title);
                            setEditOrganiser(rec.organiser);
                            setEditDuration(rec.duration);
                            setEditEndDate(rec.endDate || '');
                            setEditLecturer(rec.lecturer || '');
                            setEditTrainingTime(rec.trainingTime || '');
                          }}
                          className="p-2 border bg-white text-sky-800 hover:bg-slate-50 rounded-xl transition cursor-pointer"
                          title={currentLang === 'zh' ? '修正申报时数数据' : 'Edit claim data directly'}
                        >
                          <FileEdit className="w-4 h-4" />
                        </button>
                      )}

                      {/* AUDIT TRIGGER */}
                      {(rec.status === 'Pending Verification' || currentUser.role === 'hr_admin') && (
                        currentUser.role === 'hr_agent' && rec.staffEmail === currentUser.email ? (
                          <span className="text-[10px] text-rose-600 bg-rose-50 border border-rose-100 px-3 py-2 rounded-xl flex items-center space-x-1 font-bold">
                            <span>🔒</span>
                            <span>{currentLang === 'zh' ? '自行审计锁' : 'Self Audit'}</span>
                          </span>
                        ) : (
                          <button
                            onClick={() => {
                              setReviewingRecord(rec);
                              setReviewRemarks(rec.remarks || '');
                              setReviewHours(rec.duration);
                            }}
                            className={`px-4 py-2 text-xs font-extrabold rounded-xl transition flex items-center space-x-1.5 cursor-pointer border ${
                              rec.status === 'Pending Verification'
                                ? 'bg-amber-500 hover:bg-amber-400 text-slate-900 border-amber-400 shadow-xs'
                                : 'bg-slate-100 hover:bg-slate-200 border-slate-250 text-slate-700'
                            }`}
                          >
                            <span>{rec.status === 'Pending Verification' ? (currentLang === 'zh' ? '核实审计' : 'Verify Audit') : (currentLang === 'zh' ? '重新抽审' : 'Re-verify')}</span>
                          </button>
                        )
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW: STAFF PROGRESS SUMMARY PROFILE */}
      {adminTab === 'staff-summary' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4 animate-fade-in">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-4">
            <div>
              <h2 className="text-lg font-bold text-slate-800">
                {currentLang === 'zh' ? '董总全体职员成长档案 & 积分统计' : 'Staff Training Points Report Ledger'}
              </h2>
              <p className="text-xs text-slate-400">
                {currentLang === 'zh' ? '全员各部门之培训小时与年度考核10积分达成情况。支持导出报表数据。' : 'Lists total verified stats. Only HR-verified records contribute to official point calculations.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 self-start sm:self-auto">
              <select
                value={complianceFilter}
                onChange={(e) => setComplianceFilter(e.target.value as any)}
                className="bg-slate-50 border border-slate-200 text-slate-700 text-xs px-3 py-2.5 rounded-xl font-bold cursor-pointer focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
              >
                <option value="all">{currentLang === 'zh' ? '🔍 全部指标状态' : '📊 All Goal Statuses'}</option>
                <option value="reached">{currentLang === 'zh' ? '⭐ 已满10分考核达标' : '⭐ Reached 10 PTS'}</option>
                <option value="notReached">{currentLang === 'zh' ? '⚠️ 未满10分的职员' : '⚠️ Below 10 PTS'}</option>
              </select>

              <select
                value={`${ledgerSortField}-${ledgerSortOrder}`}
                onChange={(e) => {
                  const [field, order] = e.target.value.split('-');
                  setLedgerSortField(field as any);
                  setLedgerSortOrder(order as any);
                }}
                className="bg-slate-50 border border-slate-200 text-slate-700 text-xs px-3 py-2.5 rounded-xl font-bold cursor-pointer focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-sans"
              >
                <option value="name-asc">🔤 {currentLang === 'zh' ? '姓名 (正序 A-Z)' : 'Name (A-Z)'}</option>
                <option value="name-desc">🔤 {currentLang === 'zh' ? '姓名 (倒序 Z-A)' : 'Name (Z-A)'}</option>
                <option value="department-asc">🏢 {currentLang === 'zh' ? '部门 (正序 A-Z)' : 'Department (A-Z)'}</option>
                <option value="department-desc">🏢 {currentLang === 'zh' ? '部门 (倒序 Z-A)' : 'Department (Z-A)'}</option>
                <option value="hours-desc">⏱️ {currentLang === 'zh' ? '通过核实小时 (高到低)' : 'Verified Hours (High-Low)'}</option>
                <option value="hours-asc">⏱️ {currentLang === 'zh' ? '通过核实小时 (低到高)' : 'Verified Hours (Low-High)'}</option>
                <option value="points-desc">🏆 {currentLang === 'zh' ? '获得总积分 (高到低)' : 'Total Points (High-Low)'}</option>
                <option value="points-asc">🏆 {currentLang === 'zh' ? '获得总积分 (低到高)' : 'Total Points (Low-High)'}</option>
                <option value="progress-desc">📈 {currentLang === 'zh' ? '考核目标进度 (高到低)' : 'Goal Progress (High-Low)'}</option>
                <option value="progress-asc">📈 {currentLang === 'zh' ? '考核目标进度 (低到高)' : 'Goal Progress (Low-High)'}</option>
              </select>

              <button
                onClick={handleExportCSV}
                className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-4 py-2.5 rounded-xl transition shadow-xs flex items-center space-x-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>{t.exportCsv}</span>
              </button>
            </div>
          </div>

          {(() => {
            const sortedAndFilteredStaffUsers = [...staffUsers].filter((usr) => {
              const stats = calculateStaffStats(usr.email);
              if (complianceFilter === 'reached') return stats.reached;
              if (complianceFilter === 'notReached') return !stats.reached;
              return true;
            }).sort((a, b) => {
              let valA: any = '';
              let valB: any = '';

              if (ledgerSortField === 'name') {
                valA = (a.name || '').toLowerCase();
                valB = (b.name || '').toLowerCase();
              } else if (ledgerSortField === 'department') {
                valA = (a.department || '').toLowerCase();
                valB = (b.department || '').toLowerCase();
              } else if (ledgerSortField === 'hours' || ledgerSortField === 'points' || ledgerSortField === 'progress') {
                const statsA = calculateStaffStats(a.email);
                const statsB = calculateStaffStats(b.email);
                if (ledgerSortField === 'hours') {
                  valA = statsA.hours;
                  valB = statsB.hours;
                } else if (ledgerSortField === 'points') {
                  valA = statsA.points;
                  valB = statsB.points;
                } else {
                  valA = statsA.points;
                  valB = statsB.points;
                }
              }

              if (valA < valB) return ledgerSortOrder === 'asc' ? -1 : 1;
              if (valA > valB) return ledgerSortOrder === 'asc' ? 1 : -1;
              return 0;
            });

            return (
              <div>
                {/* Desktop Table Presentation */}
                <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200/60">
                  <table className="w-full text-left text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase text-xs tracking-wider select-none">
                        <th className="p-4 cursor-pointer hover:bg-slate-100 transition duration-150" onClick={() => handleLedgerSort('name')}>
                          <div className="flex items-center space-x-1">
                            <span>{t.staffName}</span>
                            <span className="text-slate-400 font-sans">{ledgerSortField === 'name' ? (ledgerSortOrder === 'asc' ? '▲' : '▼') : '↕'}</span>
                          </div>
                        </th>
                        <th className="p-4 cursor-pointer hover:bg-slate-100 transition duration-150" onClick={() => handleLedgerSort('department')}>
                          <div className="flex items-center space-x-1">
                            <span>{t.department}</span>
                            <span className="text-slate-400 font-sans">{ledgerSortField === 'department' ? (ledgerSortOrder === 'asc' ? '▲' : '▼') : '↕'}</span>
                          </div>
                        </th>
                        <th className="p-4 cursor-pointer hover:bg-slate-100 transition duration-150" onClick={() => handleLedgerSort('hours')}>
                          <div className="flex items-center space-x-1">
                            <span>{currentLang === 'zh' ? '通过核实小时' : 'Verified Hours'}</span>
                            <span className="text-slate-400 font-sans">{ledgerSortField === 'hours' ? (ledgerSortOrder === 'asc' ? '▲' : '▼') : '↕'}</span>
                          </div>
                        </th>
                        <th className="p-4 cursor-pointer hover:bg-slate-100 transition duration-150" onClick={() => handleLedgerSort('points')}>
                          <div className="flex items-center space-x-1">
                            <span>{currentLang === 'zh' ? '获得总积分' : 'Verified Points'}</span>
                            <span className="text-slate-400 font-sans">{ledgerSortField === 'points' ? (ledgerSortOrder === 'asc' ? '▲' : '▼') : '↕'}</span>
                          </div>
                        </th>
                        <th className="p-4 cursor-pointer hover:bg-slate-100 transition duration-150" onClick={() => handleLedgerSort('progress')}>
                          <div className="flex items-center space-x-1">
                            <span>{currentLang === 'zh' ? '考核目标进度' : 'Requirement Compliance'}</span>
                            <span className="text-slate-400 font-sans">{ledgerSortField === 'progress' ? (ledgerSortOrder === 'asc' ? '▲' : '▼') : '↕'}</span>
                          </div>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      {sortedAndFilteredStaffUsers.map((usr) => {
                        const stats = calculateStaffStats(usr.email);
                        return (
                      <tr key={usr.id} className="hover:bg-slate-50/50 transition duration-100">
                        <td className="p-4">
                          <div className="font-bold text-slate-800 flex items-center gap-1.5 flex-wrap">
                            <span>{getUserDisplayName(usr, currentLang)}</span>
                            {usr.staffNo && (
                              <span className="font-mono bg-blue-50 text-blue-700 text-[10px] px-1.5 py-0.2 rounded border border-blue-150 font-bold">
                                {usr.staffNo}
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-mono text-slate-400">{usr.email}</div>
                        </td>
                        <td className="p-4 text-xs font-medium text-slate-600">
                          {usr.department}
                        </td>
                        <td className="p-4 whitespace-nowrap font-mono font-bold text-sky-850 text-xs">
                          {stats.hours} hours
                        </td>
                        <td className="p-4 whitespace-wrap font-mono">
                          <span className="bg-blue-50 text-blue-700 font-extrabold text-sm px-2.5 py-0.5 rounded-lg border border-blue-100">
                            {stats.points} / {pointRule.maxPointsPerYear} PTS
                          </span>
                        </td>
                        <td className="p-4 whitespace-nowrap">
                          {stats.reached ? (
                            <span className="bg-blue-50 border border-blue-200 text-blue-800 font-extrabold text-xs px-2.5 py-1 rounded-full inline-flex items-center space-x-1 animate-pulse">
                              <span>✓ {currentLang === 'zh' ? '达标 10 分' : 'COMPLETED'}</span>
                            </span>
                          ) : (
                            <div className="w-40">
                              <div className="flex justify-between items-center text-[10px] text-slate-500 mb-1">
                                <span>{currentLang === 'zh' ? '还差 ' : 'Need '}{(pointRule.maxPointsPerYear - stats.points).toFixed(1)}分</span>
                                <span>{Math.round((stats.points / pointRule.maxPointsPerYear) * 100)}%</span>
                              </div>
                              <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                                <div 
                                  className="bg-amber-500 h-1.5 rounded-full"
                                  style={{ width: `${(stats.points / pointRule.maxPointsPerYear) * 100}%` }}
                                ></div>
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Stack Cards Presentation */}
            <div className="block md:hidden space-y-4">
              {sortedAndFilteredStaffUsers.map((usr) => {
                const stats = calculateStaffStats(usr.email);
                return (
                  <div 
                    key={usr.id} 
                    className="p-4 bg-slate-50/50 rounded-2xl border border-slate-200 space-y-3.5 shadow-xs transition hover:bg-slate-50"
                  >
                    <div className="flex justify-between items-start gap-2.5">
                      <div className="space-y-0.5 min-w-0">
                        <h4 className="font-extrabold text-slate-800 text-sm truncate flex items-center gap-1.5">
                          <span>{getUserDisplayName(usr, currentLang)}</span>
                        </h4>
                        <div className="text-[10px] font-mono text-slate-400 truncate">{usr.email}</div>
                      </div>
                      
                      {usr.staffNo ? (
                        <span className="font-mono bg-blue-50 text-blue-700 text-[9px] px-1.5 py-0.5 rounded border border-blue-150 font-bold shrink-0">
                          {usr.staffNo}
                        </span>
                      ) : null}
                    </div>

                    <div className="grid grid-cols-2 gap-3 bg-white p-3 rounded-xl border border-slate-100 text-xs font-semibold">
                      <div>
                        <span className="text-slate-400 text-[10px] uppercase font-bold tracking-wider block mb-0.5">
                          {currentLang === 'zh' ? '所属部门' : 'Department'}
                        </span>
                        <span className="text-slate-700 truncate block max-w-full font-medium">{usr.department}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 text-[10px] uppercase font-bold tracking-wider block mb-0.5">
                          {currentLang === 'zh' ? '核实总学时' : 'Verified Hours'}
                        </span>
                        <span className="font-mono text-sky-850 font-bold bg-sky-50/50 px-1.5 py-0.2 rounded border border-sky-100">{stats.hours} hrs</span>
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-slate-100">
                      <div className="flex justify-between items-center mb-1.5">
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{currentLang === 'zh' ? '年度考核积分' : 'Goal Meter'}</span>
                        <span className="bg-slate-100 font-mono text-slate-800 text-[10px] font-black px-1.5 py-0.5 rounded">
                          {stats.points} / {pointRule.maxPointsPerYear} PTS
                        </span>
                      </div>

                      {stats.reached ? (
                        <div className="bg-emerald-50/70 border border-emerald-150 text-emerald-800 font-extrabold text-[11px] px-3 py-1.5 rounded-lg flex items-center justify-center space-x-1">
                          <span>✓ {currentLang === 'zh' ? '考核已达标 10 分 (通过)' : 'CPD GOAL COMPLETED'}</span>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <div className="flex justify-between text-[10px] font-bold text-slate-500">
                            <span>{currentLang === 'zh' ? '还差 ' : 'Short '}{(pointRule.maxPointsPerYear - stats.points).toFixed(1)} PTS</span>
                            <span>{Math.round((stats.points / pointRule.maxPointsPerYear) * 100)}%</span>
                          </div>
                          <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                            <div 
                              className="bg-amber-500 h-1.5 rounded-full"
                              style={{ width: `${(stats.points / pointRule.maxPointsPerYear) * 100}%` }}
                            ></div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          )})()}
        </div>
      )}

      {/* VIEW: ADJUST DYNAMIC SCALE RULES (POINT RULES) */}
      {adminTab === 'rules' && (
        <>
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm max-w-2xl mx-auto space-y-6">
          <div className="border-b pb-4">
            <h2 className="text-lg font-bold text-slate-800 flex items-center space-x-2">
              <Settings className="text-amber-500 w-5 h-5" />
              <span>{currentLang === 'zh' ? '积分与标准制定' : 'Points & Standards Settings'}</span>
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              {currentLang === 'zh' ? '修改规则设定将即时引发全员已审核培训小时的重新换算！无需清理旧记录即可响应新制度。' : 'Altering constants here recalculates the global credentials schema ledger instantaneously.'}
            </p>
          </div>

          <form onSubmit={handleRuleUpdate} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Hours per Point */}
              <div className="space-y-2">
                <label className="block text-xs font-bold uppercase text-slate-600 tracking-wider">
                  {currentLang === 'zh' ? '1个成长积分等同于多少学时 (Training Hours Per Point)' : 'Training Hours Per Point'}
                </label>
                <input
                  type="number"
                  min="0.5"
                  step="0.5"
                  value={hoursPerPoint}
                  onChange={(e) => setHoursPerPoint(Math.max(0.5, Number(e.target.value)))}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-mono"
                />
                <p className="text-[11px] text-slate-400 italic">
                  {currentLang === 'zh' ? '当前默认: 2小时换算1积分。' : 'Default constant: 2.0 hours. Set to 1.0 to map hours straight into points.'}
                </p>
              </div>

              {/* Annual CAP Points */}
              <div className="space-y-2">
                <label className="block text-xs font-bold uppercase text-slate-600 tracking-wider">
                  {currentLang === 'zh' ? '每年最高可兑换/计入的积分上限 (Maximum Claim Cap)' : 'Maximum Annual Point Cap'}
                </label>
                <input
                  type="number"
                  min="1"
                  max="50"
                  value={maxPointsPerYear}
                  onChange={(e) => setMaxPointsPerYear(Math.max(1, Number(e.target.value)))}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-mono"
                />
                <p className="text-[11px] text-slate-400 italic">
                  {currentLang === 'zh' ? '当前默认: 10个积分（达到 20 小时）。多出时数仍记录但停止计入达标进度。' : 'Default constant: 10 points. Maximum allowed accumulation limit.'}
                </p>
              </div>
            </div>

            {/* Simulated Live preview info */}
            <div className="bg-slate-50 border p-4 rounded-xl text-xs space-y-2">
              <span className="font-bold text-slate-700 block text-xs border-b pb-1">
                ⚙️ {currentLang === 'zh' ? '新换算标准推算器预览' : 'Calculation Mechanics Simulation Sandbox'}
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-slate-600">
                <div className="bg-white p-2 border rounded text-center">
                  <span className="text-[10px] uppercase text-slate-400 block">{currentLang === 'zh' ? '申报 4 小时' : '4 hours claim'}</span>
                  <span className="font-bold text-slate-800">{(4 / hoursPerPoint).toFixed(2)} {t.pointsShort}</span>
                </div>
                <div className="bg-white p-2 border rounded text-center">
                  <span className="text-[10px] uppercase text-slate-400 block">{currentLang === 'zh' ? '申报 16 小时' : '16 hours claim'}</span>
                  <span className="font-bold text-slate-800">{Math.min(16 / hoursPerPoint, maxPointsPerYear).toFixed(2)} {t.pointsShort}</span>
                </div>
                <div className="bg-white p-2 border rounded text-center">
                  <span className="text-[10px] uppercase text-slate-400 block">{currentLang === 'zh' ? '申报 30 小时 (限额)' : '30 hours (cap)'}</span>
                  <span className="font-bold text-blue-700">{Math.min(30 / hoursPerPoint, maxPointsPerYear)} {t.pointsShort} ({currentLang === 'zh' ? '封顶' : 'cap'})</span>
                </div>
              </div>
            </div>

            {showConfigSuccess && (
              <div className="bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs px-4 py-3 rounded-xl font-medium animate-fade-in flex items-center space-x-2">
                <span>⚡</span>
                <span>{currentLang === 'zh' ? '【董总TMS系统提示】：换算比例调整完成！全员积分进度已实时重算。' : 'Success: Point formulas reassessed! Staff metrics recalculated on current schema.'}</span>
              </div>
            )}

            <div className="border-t pt-4 flex justify-end">
              <button
                type="submit"
                className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-6 py-2.5 rounded-xl text-sm transition shadow-sm"
              >
                {currentLang === 'zh' ? '应用新公式重算全员积分' : 'Apply Formula Parameters'}
              </button>
            </div>
          </form>
        </div>

        {/* COURSE CATEGORIES MANAGEMENT FOR HR ADMINS */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm max-w-2xl mx-auto space-y-6 mt-6">
          <div className="border-b pb-4 flex justify-between items-start gap-4">
            <div>
              <h2 className="text-lg font-bold text-slate-800 flex items-center space-x-2">
                <Layers className="text-amber-500 w-5 h-5" />
                <span>{currentLang === 'zh' ? '常态化培训类别与科目设置' : 'CPD Training Category Classifications'}</span>
              </h2>
              <p className="text-xs text-slate-400 mt-1 font-medium">
                {currentLang === 'zh' ? '管理董总教职员申报时可选择的常态化培训小类，亦可更名或自定义拓展。' : 'Administer classifications selectable by staff characters when adding credential hours.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleResetCategoriesToDefault}
              className="bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-bold px-2 py-1 rounded-md border border-slate-200 transition cursor-pointer"
              title={currentLang === 'zh' ? '恢复至默认 6 类' : 'Restore 6 Original Defaults'}
            >
              🔄 {currentLang === 'zh' ? '恢复默认' : 'Reset Defaults'}
            </button>
          </div>

          {/* LIST OF CATEGORIES */}
          <div className="space-y-3">
            <span className="text-xs font-bold text-slate-600 uppercase tracking-wider block">
              {currentLang === 'zh' ? '当前生效类别' : 'Current Categories'}
            </span>
            <div className="border rounded-xl divide-y divide-slate-150 overflow-hidden bg-slate-50/50">
              {categories.map((cat) => (
                <div key={cat.id} className="flex justify-between items-center p-3.5 hover:bg-slate-50 transition">
                  <div className="space-y-0.5">
                    <span className="font-mono text-[10px] bg-sky-50 text-sky-800 border border-sky-100 px-1.5 py-0.2 rounded font-bold uppercase mr-2 tracking-wide">
                      {cat.id}
                    </span>
                    <span className="text-sm font-bold text-slate-800 font-sans">{cat.nameZh}</span>
                    <span className="text-slate-400 text-xs font-medium ml-2">/ {cat.nameEn}</span>
                  </div>
                  <div className="flex items-center space-x-1.5">
                    <button
                      type="button"
                      onClick={() => startEditCategory(cat)}
                      className="p-1 px-2 border text-xs font-bold bg-white text-blue-600 rounded-lg shadow-sm hover:bg-slate-50 transition cursor-pointer"
                    >
                      {currentLang === 'zh' ? '编辑' : 'Edit'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCategory(cat.id)}
                      className="p-1 px-2 border border-rose-200 text-xs font-bold bg-rose-50 text-rose-600 rounded-lg hover:bg-rose-100 transition cursor-pointer"
                      title={currentLang === 'zh' ? '删除类别' : 'Delete category'}
                    >
                      {currentLang === 'zh' ? '删除' : 'Delete'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* ADD / EDIT CATEGORY SUB-FORM */}
          <form onSubmit={handleCategoryCreateOrUpdate} className="bg-slate-50/50 border border-slate-200 p-4 rounded-2xl space-y-4">
            <span className="text-xs font-extrabold text-slate-705 uppercase tracking-wider block border-b pb-1.5">
              {editingCategoryId 
                ? (currentLang === 'zh' ? `✏️ 修改类别资料 - ${editingCategoryId}` : `✏️ Modify Category Details - ${editingCategoryId}`)
                : (currentLang === 'zh' ? '➕ 添加全新的培训类别' : '➕ Set Up New Category')}
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              {/* ID Input */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-slate-600 opacity-80 uppercase tracking-wide">
                  {currentLang === 'zh' ? '标识代码 (ID) *' : 'Unique key (ID) *'}
                </label>
                <input
                  type="text"
                  required
                  disabled={!!editingCategoryId}
                  placeholder="e.g. general"
                  value={newCategoryId}
                  onChange={(e) => setNewCategoryId(e.target.value)}
                  className="w-full bg-white border border-slate-200 text-slate-800 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-mono"
                />
                {!editingCategoryId && (
                  <span className="text-[9px] text-slate-400 block leading-tight">
                    {currentLang === 'zh' ? '只能是字母/数字/下划线' : 'Alphanumeric letters only'}
                  </span>
                )}
              </div>

              {/* Chinese Name Input */}
              <div className="space-y-1.5 font-sans">
                <label className="block text-[11px] font-bold text-slate-600 opacity-80 uppercase tracking-wide">
                  {currentLang === 'zh' ? '中文标准名称 *' : 'Chinese standard name *'}
                </label>
                <input
                  type="text"
                  required
                  placeholder={currentLang === 'zh' ? '请输入中文全称' : 'e.g. 师资研习班'}
                  value={categoryNameZh}
                  onChange={(e) => setCategoryNameZh(e.target.value)}
                  className="w-full bg-white border border-slate-200 text-slate-800 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-sans"
                />
              </div>

              {/* English Name Input */}
              <div className="space-y-1.5 font-sans">
                <label className="block text-[11px] font-bold text-slate-600 opacity-80 uppercase tracking-wide">
                  {currentLang === 'zh' ? '英文官方名称 *' : 'English official name *'}
                </label>
                <input
                  type="text"
                  required
                  placeholder={currentLang === 'zh' ? '请输入英文全称' : 'e.g. Teacher Academy'}
                  value={categoryNameEn}
                  onChange={(e) => setCategoryNameEn(e.target.value)}
                  className="w-full bg-white border border-slate-200 text-slate-800 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-sans"
                />
              </div>
            </div>

            {categoryError && (
              <div className="bg-rose-50 border border-rose-250 text-rose-700 text-[11px] px-3 py-2 rounded-xl font-medium">
                {categoryError}
              </div>
            )}

            {categorySuccess && (
              <div className="bg-emerald-55 border border-emerald-250 text-emerald-800 text-[11px] px-3 py-2 rounded-xl font-medium">
                {categorySuccess}
              </div>
            )}

            <div className="flex justify-end gap-2 text-xs pt-1 border-t border-slate-200/60">
              {editingCategoryId && (
                <button
                  type="button"
                  onClick={cancelEditCategory}
                  className="px-4 py-2 border bg-white hover:bg-slate-100 text-slate-600 font-bold rounded-xl transition cursor-pointer"
                >
                  {currentLang === 'zh' ? '取消' : 'Cancel'}
                </button>
              )}
              <button
                type="submit"
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-extrabold rounded-xl transition cursor-pointer shadow-sm animate-pulse-once"
              >
                {editingCategoryId 
                  ? (currentLang === 'zh' ? '💽 应用保存修改' : '💽 Apply Adjustments') 
                  : (currentLang === 'zh' ? '🚀 添加这个新类别' : '🚀 Publish Category')}
              </button>
            </div>
          </form>
        </div>

        {/* AREA / SKILL MANAGEMENT FOR HR ADMINS */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm max-w-2xl mx-auto space-y-6 mt-6">
          <div className="border-b pb-4 flex justify-between items-start gap-4">
            <div>
              <h2 className="text-lg font-bold text-slate-800 flex items-center space-x-2">
                <Award className="text-indigo-500 w-5 h-5" />
                <span>{currentLang === 'zh' ? 'Area / Skill 技能领域设置' : 'Area / Skill Settings'}</span>
              </h2>
              <p className="text-xs text-slate-400 mt-1 font-medium">
                {currentLang === 'zh' ? '管理课程与职员培训记录可标记的技能领域，例如沟通、领导力、管理等。' : 'Manage skill areas used by training announcements and staff training records, such as communication, leadership, and management.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleResetSkillAreasToDefault}
              className="bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-bold px-2 py-1 rounded-md border border-slate-200 transition cursor-pointer"
            >
              🔄 {currentLang === 'zh' ? '恢复默认' : 'Reset Defaults'}
            </button>
          </div>

          <div className="space-y-3">
            <span className="text-xs font-bold text-slate-600 uppercase tracking-wider block">
              {currentLang === 'zh' ? '当前生效技能领域' : 'Current Skill Areas'}
            </span>
            <div className="border rounded-xl divide-y divide-slate-150 overflow-hidden bg-slate-50/50">
              {skillAreas.map((area) => (
                <div key={area.id} className="flex justify-between items-center p-3.5 hover:bg-slate-50 transition">
                  <div className="space-y-0.5">
                    <span className="font-mono text-[10px] bg-indigo-50 text-indigo-800 border border-indigo-100 px-1.5 py-0.2 rounded font-bold uppercase mr-2 tracking-wide">
                      {area.id}
                    </span>
                    <span className="text-sm font-bold text-slate-800 font-sans">{area.nameZh}</span>
                    <span className="text-slate-400 text-xs font-medium ml-2">/ {area.nameEn}</span>
                  </div>
                  <div className="flex items-center space-x-1.5">
                    <button
                      type="button"
                      onClick={() => startEditSkillArea(area)}
                      className="p-1 px-2 border text-xs font-bold bg-white text-blue-600 rounded-lg shadow-sm hover:bg-slate-50 transition cursor-pointer"
                    >
                      {currentLang === 'zh' ? '编辑' : 'Edit'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSkillArea(area.id)}
                      className="p-1 px-2 border border-rose-200 text-xs font-bold bg-rose-50 text-rose-600 rounded-lg hover:bg-rose-100 transition cursor-pointer"
                    >
                      {currentLang === 'zh' ? '删除' : 'Delete'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <form onSubmit={handleSkillAreaCreateOrUpdate} className="bg-slate-50/50 border border-slate-200 p-4 rounded-2xl space-y-4">
            <span className="text-xs font-extrabold text-slate-705 uppercase tracking-wider block border-b pb-1.5">
              {editingSkillAreaId
                ? (currentLang === 'zh' ? `✏️ 修改技能领域 - ${editingSkillAreaId}` : `✏️ Modify Skill Area - ${editingSkillAreaId}`)
                : (currentLang === 'zh' ? '➕ 添加新的技能领域' : '➕ Add New Skill Area')}
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-slate-600 opacity-80 uppercase tracking-wide">
                  {currentLang === 'zh' ? '标识代码 (ID) *' : 'Unique key (ID) *'}
                </label>
                <input
                  type="text"
                  required
                  disabled={!!editingSkillAreaId}
                  placeholder="e.g. coaching"
                  value={newSkillAreaId}
                  onChange={(e) => setNewSkillAreaId(e.target.value)}
                  className="w-full bg-white border border-slate-200 text-slate-800 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-mono"
                />
              </div>
              <div className="space-y-1.5 font-sans">
                <label className="block text-[11px] font-bold text-slate-600 opacity-80 uppercase tracking-wide">
                  {currentLang === 'zh' ? '中文名称 *' : 'Chinese name *'}
                </label>
                <input
                  type="text"
                  required
                  placeholder={currentLang === 'zh' ? '例如：辅导技巧' : '例如：辅导技巧'}
                  value={skillAreaNameZh}
                  onChange={(e) => setSkillAreaNameZh(e.target.value)}
                  className="w-full bg-white border border-slate-200 text-slate-800 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                />
              </div>
              <div className="space-y-1.5 font-sans">
                <label className="block text-[11px] font-bold text-slate-600 opacity-80 uppercase tracking-wide">
                  {currentLang === 'zh' ? '英文名称 *' : 'English name *'}
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Coaching"
                  value={skillAreaNameEn}
                  onChange={(e) => setSkillAreaNameEn(e.target.value)}
                  className="w-full bg-white border border-slate-200 text-slate-800 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                />
              </div>
            </div>

            {skillAreaError && (
              <div className="bg-rose-50 border border-rose-250 text-rose-700 text-[11px] px-3 py-2 rounded-xl font-medium">
                {skillAreaError}
              </div>
            )}
            {skillAreaSuccess && (
              <div className="bg-emerald-55 border border-emerald-250 text-emerald-800 text-[11px] px-3 py-2 rounded-xl font-medium">
                {skillAreaSuccess}
              </div>
            )}

            <div className="flex justify-end gap-2 text-xs pt-1 border-t border-slate-200/60">
              {editingSkillAreaId && (
                <button
                  type="button"
                  onClick={cancelEditSkillArea}
                  className="px-4 py-2 border bg-white hover:bg-slate-100 text-slate-600 font-bold rounded-xl transition cursor-pointer"
                >
                  {currentLang === 'zh' ? '取消' : 'Cancel'}
                </button>
              )}
              <button
                type="submit"
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-extrabold rounded-xl transition cursor-pointer shadow-sm"
              >
                {editingSkillAreaId
                  ? (currentLang === 'zh' ? '💽 保存技能领域' : '💽 Save Skill Area')
                  : (currentLang === 'zh' ? '🚀 添加技能领域' : '🚀 Publish Skill Area')}
              </button>
            </div>
          </form>
        </div>
        </>
      )}

      {/* VIEW: PASSWORD SETTINGS */}
      {adminTab === 'password' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm max-w-2xl mx-auto space-y-6">
          <div className="border-b pb-4">
            <h2 className="text-lg font-bold text-slate-800 flex items-center space-x-2">
              <Lock className="text-blue-650 w-5 h-5 animate-pulse" />
              <span>{currentLang === 'zh' ? '管理员审核控制密码设置' : 'HR Admin Access Password Settings'}</span>
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              {currentLang === 'zh' ? '安全密钥设置：此密码保护进入具有审核及配置权能的人事处（HR）页面，规避无关人员访问。' : 'Security Access Gate: This password is required to switch session-identity to HR Administrator roles.'}
            </p>
          </div>

          <form onSubmit={handlePasswordChange} className="space-y-6">
            <div className="space-y-4">
              {/* CURRENT PASSWORD */}
              <div className="space-y-2">
                <label className="block text-xs font-bold uppercase text-slate-600 tracking-wider flex justify-between">
                  <span>{currentLang === 'zh' ? '当前管理员密码 (Current Password)' : 'Current Admin Password'}</span>
                  <span className="text-[10px] text-slate-400 font-mono lowercase">required to authorize changes</span>
                </label>
                <input
                  type="password"
                  required
                  value={currentPasswordConfirm}
                  onChange={(e) => setCurrentPasswordConfirm(e.target.value)}
                  placeholder={currentLang === 'zh' ? '请输入当前密码以授权修改' : 'Enter your current password'}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-mono"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* NEW PASSWORD */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold uppercase text-slate-600 tracking-wider">
                    {currentLang === 'zh' ? '设定新密码 (New Password)' : 'New Access Password'}
                  </label>
                  <input
                    type="password"
                    required
                    value={newAdminPassword}
                    onChange={(e) => setNewAdminPassword(e.target.value)}
                    placeholder={currentLang === 'zh' ? '设定新访问密码' : 'Enter new password'}
                    className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-mono"
                  />
                  <span className="text-[10px] text-slate-400 block">
                    {currentLang === 'zh' ? '※ 新密码请妥善保存' : 'Keep new secrets noted.'}
                  </span>
                </div>

                {/* CONFIRM NEW PASSWORD */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold uppercase text-slate-600 tracking-wider">
                    {currentLang === 'zh' ? '确认新密码 (Confirm New Password)' : 'Confirm New Password'}
                  </label>
                  <input
                    type="password"
                    required
                    value={confirmAdminPassword}
                    onChange={(e) => setConfirmAdminPassword(e.target.value)}
                    placeholder={currentLang === 'zh' ? '再次输入新密码' : 'Confirm new password'}
                    className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-mono"
                  />
                  {newAdminPassword && confirmAdminPassword && (
                    <span className={`text-[10px] font-bold block ${newAdminPassword === confirmAdminPassword ? 'text-emerald-600' : 'text-rose-605'}`}>
                      {newAdminPassword === confirmAdminPassword 
                        ? (currentLang === 'zh' ? '✓ 密码一致' : '✓ Passwords match')
                        : (currentLang === 'zh' ? '✗ 密码不匹配' : '✗ Passwords do not match')
                      }
                    </span>
                  )}
                </div>
              </div>
            </div>

            {passwordChangeError && (
              <div className="bg-rose-50 border border-rose-250 text-rose-800 text-xs px-4 py-3 rounded-xl font-medium animate-shake">
                {passwordChangeError}
              </div>
            )}

            {passwordChangeSuccess && (
              <div className="bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs px-4 py-3 rounded-xl font-medium animate-fade-in flex items-center space-x-2">
                <span>🛡️</span>
                <span>{currentLang === 'zh' ? '人事密码已成功修改并持久安全同步！今后需要输入此新密码。' : 'Success: HR Security gateway passcode changed and securely persisted.'}</span>
              </div>
            )}

            <div className="border-t border-slate-100 pt-4 flex justify-between items-center">
              <span className="text-[11px] text-slate-400 italic">
                {currentLang === 'zh' ? '密码由服务器验证，不会显示已保存的密码。' : 'Passwords are checked on the server. Saved passwords are never displayed.'}
              </span>
              <button
                type="submit"
                className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-6 py-2.5 rounded-xl text-sm transition shadow-sm active:scale-95"
              >
                {currentLang === 'zh' ? '更新管理员安全密码' : 'Update Access Password'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* VIEW: STAFF ACCOUNT CREATION STATION */}
      {adminTab === 'staff-creation' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          
          {/* LEFT PANEL: ACCOUNT REGISTER CREATION/AMENDMENT FORM */}
          <div className="lg:col-span-12 xl:col-span-5 bg-white rounded-3xl border border-slate-200 p-6 shadow-xs h-fit space-y-6">
            <div className="border-b pb-4">
              <span className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-blue-50 text-blue-700 text-xs font-bold leading-none">
                <span>{editingStaffId ? '✏️' : '➕'}</span>
                <span>{editingStaffId ? (currentLang === 'zh' ? '更正职员信息' : 'Modify Credentials') : (currentLang === 'zh' ? '职员账号登记' : 'Staff Registration') }</span>
              </span>
              <h2 className="text-lg font-bold text-slate-800 mt-2">
                {editingStaffId 
                  ? (currentLang === 'zh' ? '更正职员账号详情' : 'Edit Staff Credentials') 
                  : (currentLang === 'zh' ? '新进教职员账号登记中心' : 'Staff Register Station')
                }
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                {editingStaffId 
                  ? (currentLang === 'zh' ? '修改教职员账号。被修改的职员可立即通过新设定的邮箱或密码登录系统进行学时登记。' : 'Updating are applied bilingually, and credentials will instantly refresh.')
                  : (currentLang === 'zh' ? '创建独立的或批量导入教职员账号，以便他们登录系统核实与申报培训学时积分。' : 'Register accounts individually or in groups so employees can authenticate.')
                }
              </p>
            </div>

            {/* Bimodal Sub-Tabs for Single Accounts or Bulk Imports */}
            {!editingStaffId && (
              <div className="flex border-b border-slate-100">
                <button
                  type="button"
                  onClick={() => setCreationSubMode('single')}
                  className={`flex-1 pb-3 text-xs font-bold border-b-2 text-center transition ${
                    creationSubMode === 'single'
                      ? 'border-blue-600 text-blue-700'
                      : 'border-transparent text-slate-400 hover:text-slate-600'
                  }`}
                >
                  {currentLang === 'zh' ? '➕ 单个账号创建' : 'Add Single Account'}
                </button>
                <button
                  type="button"
                  onClick={() => setCreationSubMode('bulk')}
                  className={`flex-1 pb-3 text-xs font-bold border-b-2 text-center transition ${
                    creationSubMode === 'bulk'
                      ? 'border-blue-600 text-blue-700'
                      : 'border-transparent text-slate-400 hover:text-slate-600'
                  }`}
                >
                  {currentLang === 'zh' ? '⚡ 批量群组导入' : 'Bulk Group Import'}
                </button>
              </div>
            )}

            {creationSubMode === 'single' || editingStaffId ? (
              <form onSubmit={handleCreateStaffUser} className="space-y-4">
                {/* STAFF NO */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {currentLang === 'zh' ? '职员号 (Staff No.)' : 'Staff No.'}
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. DZ-2026-001"
                    value={createStaffNo}
                    onChange={(e) => setCreateStaffNo(e.target.value)}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-mono"
                  />
                </div>

                {/* ENGLISH NAME */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {currentLang === 'zh' ? '英文姓名 (Full Name in English)' : 'English Full Name'} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Wong Ken Ming"
                    value={createEngName}
                    onChange={(e) => setCreateEngName(e.target.value)}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                  />
                </div>

                {/* CHINESE NAME */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {currentLang === 'zh' ? '中文姓名 (Chinese Name)' : 'Chinese Name'} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 黄建明"
                    value={createChiName}
                    onChange={(e) => setCreateChiName(e.target.value)}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                  />
                </div>

                {/* EMAIL */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {currentLang === 'zh' ? '电子邮箱 (Email Address)' : 'Email Address'} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="e.g. kmwong@dongzong.my"
                    value={createEmail}
                    onChange={(e) => setCreateEmail(e.target.value)}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-mono"
                  />
                </div>

                {/* INITIAL PASSWORD */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {editingStaffId ? (currentLang === 'zh' ? '修改登录密码 (Login Password)' : 'Update Password') : (currentLang === 'zh' ? '设定初始登录密码 (Login Password)' : 'Login Password Assignment')} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="password"
                    required={!editingStaffId}
                    autoComplete="new-password"
                    placeholder={editingStaffId ? (currentLang === 'zh' ? '留空保留原密码' : 'Leave blank to keep the password') : (currentLang === 'zh' ? '输入初始密码' : 'Enter an initial password')}
                    value={createPassword}
                    onChange={(e) => setCreatePassword(e.target.value)}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-mono"
                  />
                  <span className="text-[10px] text-slate-400 block">
                    {currentLang === 'zh' ? '修改资料时留空即可保留原密码。' : 'Leave blank when editing to keep the existing password.'}
                  </span>
                </div>

                {createRole === 'staff' && (
                  <>
                    {/* DEPARTMENT SELECTOR */}
                    <div className="space-y-1.5 animate-fade-in">
                      <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                        {currentLang === 'zh' ? '归属行政处/部门委派 (Department Assignment)' : 'Department Unit Location'} <span className="text-rose-500">*</span>
                      </label>
                      <select
                        value={createDept}
                        onChange={(e) => setCreateDept(e.target.value)}
                        className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                      >
                        {departments.map((dept) => (
                          <option key={dept} value={dept}>{dept}</option>
                        ))}
                      </select>
                    </div>

                    {/* ANNUAL TARGET POINTS */}
                    <div className="space-y-1.5 block animate-fade-in">
                      <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                        {currentLang === 'zh' ? '年度考核积分目标 (Annual Target Points)' : 'Annual Points Target'}
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="100"
                        required
                        value={createPoints}
                        onChange={(e) => setCreatePoints(Math.max(1, Number(e.target.value)))}
                        className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-mono"
                      />
                    </div>
                  </>
                )}

                {/* ROLE SELECTOR (Super Admin Only) */}
                {currentUser.role === 'hr_admin' && (
                  <div className="space-y-1.5 font-sans">
                    <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                      {currentLang === 'zh' ? '系统角色授权 (System Role Authorization)' : 'Account Role Level'} <span className="text-rose-500">*</span>
                    </label>
                    <select
                      value={createRole}
                      onChange={(e) => setCreateRole(e.target.value as any)}
                      className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-bold text-slate-700"
                    >
                      <option value="staff">{currentLang === 'zh' ? 'STAFF (普通教职员)' : 'STAFF (Ordinary User)'}</option>
                      <option value="hr_agent">{currentLang === 'zh' ? 'HR AGENT (人事验证专员)' : 'HR AGENT (Verifier/Manager)'}</option>
                      <option value="hr_admin">{currentLang === 'zh' ? 'HR ADMIN (系统超级管理员)' : 'HR ADMIN (Super Admin)'}</option>
                    </select>
                  </div>
                )}

                <label className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={createInactive}
                    onChange={(event) => setCreateInactive(event.target.checked)}
                    disabled={editingStaffId === currentUser.id}
                    className="mt-0.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500 disabled:cursor-not-allowed disabled:opacity-40"
                  />
                  <span>
                    <span className="block font-extrabold text-slate-800">
                      {currentLang === 'zh' ? '设为停用账号' : 'Set account as inactive'}
                    </span>
                    <span className="mt-0.5 block leading-relaxed">
                      {currentLang === 'zh'
                        ? '停用后无法登录，并会从培训积分统计、部门分析和指派名单中排除；历史记录仍保留。'
                        : 'Inactive accounts cannot sign in and are excluded from statistics, department analysis, and assignment lists. Historical records remain stored.'}
                    </span>
                  </span>
                </label>

                {creationError && (
                  <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs px-4 py-3 rounded-xl font-medium animate-shake">
                    {creationError}
                  </div>
                )}

                {creationSuccess && (
                  <div className="bg-emerald-50 border border-emerald-250 text-emerald-800 text-xs px-4 py-3 rounded-xl font-medium animate-fade-in">
                    {currentLang === 'zh' ? '✓ 操作成功完成！董总教职员名册信息已实时更新保存。' : 'Success: Staff ledger modifications completely synchronized and saved.'}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-2">
                  {editingStaffId && (
                    <button
                      type="button"
                      onClick={cancelEditStaff}
                      className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold py-3.5 rounded-xl text-xs transition active:scale-95 text-center border"
                    >
                      {currentLang === 'zh' ? '取消编辑' : 'Cancel'}
                    </button>
                  )}
                  <button
                    type="submit"
                    className={`py-3.5 rounded-xl text-xs font-bold transition shadow-md flex items-center justify-center space-x-1 px-4 active:scale-95 ${editingStaffId ? 'flex-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-extrabold' : 'w-full bg-blue-600 hover:bg-blue-700 text-white font-extrabold'}`}
                  >
                    <span>{editingStaffId ? '💾' : '🚀'}</span>
                    <span>
                      {editingStaffId 
                        ? (currentLang === 'zh' ? '保存核心修改' : 'Save Changes') 
                        : (currentLang === 'zh' ? '创建并激活该教职员账号' : 'Register and Activate Employee')
                      }
                    </span>
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-5 animate-fade-in">
                {/* BULK SELECTION DETAILS INSTRUCTION */}
                <div className="bg-slate-50 border p-4 rounded-2xl space-y-2.5 text-[11px] text-slate-650 leading-relaxed">
                  <div className="font-extrabold text-xs text-slate-800 flex items-center space-x-1.5">
                    <span>💡</span>
                    <span>{currentLang === 'zh' ? '全自动批量导入指引 (Bulk Upload Guide)' : 'Bulk Upload Guidelines'}</span>
                  </div>
                  <p>
                    {currentLang === 'zh' 
                      ? '您可以直接拖曳或选择一个 .csv 文件进行批量录入；或从 Excel / Sheets 表格中选择核心列直接复制，并在下方框贴。'
                      : 'You can drag & drop a .csv file directly, or copy spreadsheet cells (from Excel/Google Sheets) and paste them in the text area below.'
                    }
                  </p>
                  <div>
                    <span className="font-semibold block text-slate-700 mb-1">
                      {currentLang === 'zh' ? '表格列格式规范 / CSV Columns:' : 'Columns format spec (order is strictly kept):'}
                    </span>
                    <code className="block bg-slate-100 text-[10px] p-2 rounded-lg border font-mono">
                      Staff No. (required), English Name, Chinese Name, Email, Password, Department, Target Points
                    </code>
                  </div>
                  <div className="text-right">
                    <button
                      type="button"
                      onClick={downloadBulkTemplate}
                      className="text-blue-600 hover:text-blue-700 font-extrabold hover:underline inline-flex items-center space-x-1.5 transition"
                    >
                      <span>📥</span>
                      <span>{currentLang === 'zh' ? '下载样板测试 .CSV 文件' : 'Download Sample CSV'}</span>
                    </button>
                  </div>
                </div>

                {/* BULK DRAG & DROP / FILE SELECTION */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-650 uppercase tracking-wide">
                    {currentLang === 'zh' ? '方法 A: 拖拽或选择表格文件导入' : 'Method A: Drag & Drop or Choose CSV File'}
                  </label>
                  <div className="relative border-2 border-dashed border-slate-200 hover:border-blue-500 hover:bg-blue-50/10 transition-all rounded-2xl p-5 text-center cursor-pointer group flex flex-col items-center justify-center space-y-1 bg-white">
                    <input
                      type="file"
                      accept=".csv,.txt"
                      onChange={handleBulkFileChange}
                      className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                    />
                    <div className="text-2xl mb-1 filter drop-shadow-sm group-hover:scale-115 transition duration-150">📁</div>
                    <p className="text-xs font-bold text-slate-700 group-hover:text-blue-600">
                      {currentLang === 'zh' ? '拖拽 CSV 文件至此或点击浏览文件' : 'Drag CSV here or click to browse'}
                    </p>
                    <p className="text-[10px] text-slate-400">
                      {currentLang === 'zh' ? '支持 UTF-8 编码的 .csv 文件' : 'Accepts UTF-8 encoded .csv spreadsheets'}
                    </p>
                  </div>
                </div>

                {/* PASTING INPUT */}
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <label className="block text-xs font-bold text-slate-650 uppercase tracking-wide">
                      {currentLang === 'zh' ? '方法 B: 直接黏贴单元格数据进行解析' : 'Method B: Paste Raw Clipboard Cells'}
                    </label>
                    {bulkImportText && (
                      <button
                        type="button"
                        onClick={() => parseBulkImportText('')}
                        className="text-[10px] text-rose-600 font-extrabold hover:underline"
                      >
                        {currentLang === 'zh' ? '清空文本' : 'Clear Text'}
                      </button>
                    )}
                  </div>
                  <textarea
                    rows={4}
                    value={bulkImportText}
                    onChange={(e) => parseBulkImportText(e.target.value)}
                    placeholder={
                      currentLang === 'zh'
                        ? "000431\tWong Ken Ming\t黄建明\tkmwong@dongzong.my\t(临时密码8+字符，可留空)\tInformation Technology Department (资讯处)\t10\n000432\tTan Mei Ling\t陈美玲\tmltan@dongzong.my\t\tInformation Technology Department (资讯处)\t12"
                        : '000431,"Wong Ken Ming","Chinese Name",kmwong@dongzong.my,(temporary password 8+ chars, or blank),"Information Technology Department",10'
                    }
                    className="w-full bg-slate-50 text-slate-805 border border-slate-200 rounded-2xl px-3 py-2 text-xs focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-mono"
                  />
                </div>

                {/* STATUSES & WARNING MESSAGES IN INNER COLUMN */}
                {bulkImportError && (
                  <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs px-4 py-3 rounded-xl font-medium animate-shake">
                    {bulkImportError}
                  </div>
                )}

                {bulkImportSuccessMsg && (
                  <div className="bg-emerald-50 border border-emerald-250 text-emerald-800 text-xs px-4 py-3 rounded-xl font-medium animate-fade-in">
                    {bulkImportSuccessMsg}
                  </div>
                )}

                {/* PARSED PREVIEW PANEL */}
                {bulkPreviewUsers.length > 0 && (
                  <div className="border border-slate-200 bg-white rounded-2xl p-4.5 space-y-3.5 shadow-xs">
                    <div className="flex justify-between items-center text-xs">
                      <span className="font-extrabold text-slate-800">
                        {currentLang === 'zh' ? `📋 数据预览验证 (${bulkPreviewUsers.length} 行对齐)` : `📋 Columns Verification (${bulkPreviewUsers.length} rows)`}
                      </span>
                      <span className="bg-indigo-50 border border-indigo-155 text-indigo-700 font-mono font-bold text-[9px] px-2 py-0.5 rounded-full">
                        {currentLang === 'zh' ? '已通过初判' : 'Parsed'}
                      </span>
                    </div>

                    <div className="max-h-[170px] overflow-y-auto rounded-xl border border-slate-100 text-[11px] divide-y divide-slate-100 bg-slate-50/20">
                      {bulkPreviewUsers.map((item, idx) => {
                        const isConflict = users.some(u => u.email.trim().toLowerCase() === item.email.trim().toLowerCase());
                        return (
                          <div key={idx} className={`p-2.5 flex justify-between items-center gap-2 ${isConflict ? 'bg-amber-50/40' : 'hover:bg-slate-50'}`}>
                            <div>
                              <div className="font-extrabold text-slate-850 flex items-center gap-1.5 flex-wrap">
                                <span>{getUserDisplayName(item, currentLang) || 'N/A'}</span>
                                {item.staffNo && (
                                  <span className="font-mono bg-blue-50 text-blue-700 text-[9px] px-1 py-0.2 rounded border border-blue-155">
                                    {item.staffNo}
                                  </span>
                                )}
                                <span className="font-mono text-[9px] text-slate-400 bg-slate-100 border px-1 rounded uppercase">
                                  {item.targetPoints || 10} pts
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-500 font-mono mt-0.5">{item.email}</div>
                              <div className="text-[10px] text-slate-400 font-medium truncate max-w-[195px]" title={item.department}>
                                🏢 {item.department.split(' (')[0]}
                              </div>
                            </div>
                            <div className="shrink-0">
                              {isConflict ? (
                                <span className="text-[9px] font-extrabold bg-amber-100 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full">
                                  {currentLang === 'zh' ? '重复 (跳过)' : 'Skip'}
                                </span>
                              ) : (
                                <span className="text-[9px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full">
                                  {currentLang === 'zh' ? '可导入' : 'Ready'}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* CONFIRMATION IMPORT BUTTON */}
                    <button
                      type="button"
                      onClick={handleConfirmBulkImport}
                      className="w-full bg-blue-600 hover:bg-blue-700 text-white font-extrabold py-3.5 rounded-xl text-xs transition shadow-md active:scale-95 flex items-center justify-center space-x-1.5 cursor-pointer"
                    >
                      <span>🚀</span>
                      <span>{currentLang === 'zh' ? '一键确认整批导入在册人员' : 'Confirm and Execute Bulk Import'}</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* RIGHT PANEL: DIRECTORY OF REGISTERED PERSONNEL */}
          <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-6 shadow-xs flex flex-col justify-between">
            <div className="space-y-4">
              <div className="border-b pb-4 flex justify-between items-center">
                <div>
                  <h2 className="text-lg font-bold text-slate-800">
                    {currentLang === 'zh' ? '董总已人员名册' : 'Authorized Registry'}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {currentLang === 'zh' ? '包含系统所有在册的管理员(HR)与普通教职员(Staff)账号。包含编辑与销户操作。' : 'Comprehensive ledger of all registered personnel. Includes edit and delete tools.'}
                  </p>
                </div>
                <span className="bg-slate-100 text-slate-700 px-3 py-1 text-xs font-mono font-bold rounded-lg border">
                  Total: {users.filter(profile => currentUser.role === 'hr_admin' || profile.role === 'staff').length}
                </span>
              </div>

              {/* LIST / TABLE CARD DETAILS */}
              <div>
                {/* Desktop view */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 text-slate-400 font-bold">
                        <th className="py-2.5 px-2">{currentLang === 'zh' ? '人员姓名/处室' : 'Staff Profile'}</th>
                        <th className="py-2.5 px-2">{currentLang === 'zh' ? '安全账号(Email)' : 'Registered Email'}</th>
                        <th className="py-2.5 px-2">{currentLang === 'zh' ? '考核目标' : 'Target'}</th>
                        <th className="py-2.5 px-2">{currentLang === 'zh' ? '角色' : 'Role'}</th>
                        <th className="py-2.5 px-2">{currentLang === 'zh' ? '状态' : 'Status'}</th>
                        <th className="py-2.5 px-2 text-right">{currentLang === 'zh' ? '操作' : 'Actions'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {users.filter(profile => currentUser.role === 'hr_admin' || profile.role === 'staff').map((profile) => (
                        <tr key={profile.id} className={`hover:bg-slate-50/50 transition duration-100 ${editingStaffId === profile.id ? 'bg-amber-50 pb-2' : ''} ${isUserInactive(profile) ? 'opacity-60 bg-slate-50/70' : ''}`}>
                          <td className="py-3 px-2">
                            <div className="font-extrabold text-slate-800 flex items-center gap-1.5 flex-wrap">
                              <span>{getUserDisplayName(profile, currentLang)}</span>
                              {profile.staffNo && (
                                <span className="font-mono bg-blue-50 text-blue-700 text-[9px] px-1.5 py-0.2 rounded border border-blue-150 font-bold">
                                  {profile.staffNo}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-450 truncate max-w-[200px]" title={profile.department}>
                              {(profile.role === 'hr_admin' || profile.role === 'hr_agent') ? '—' : (profile.department ? profile.department.split(' (')[0] : 'N/A')}
                            </div>
                          </td>
                          <td className="py-3 px-2 font-mono text-slate-600 text-[11px] truncate max-w-[130px]" title={profile.email}>
                            {profile.email}
                          </td>
                          <td className="py-3 px-2 font-mono text-slate-800 font-semibold">
                            {(profile.role === 'hr_admin' || profile.role === 'hr_agent') ? '—' : `${profile.targetPoints ?? 10} pts`}
                          </td>
                          <td className="py-3 px-2">
                            <span className={`inline-block px-2 py-0.5 rounded-md font-bold text-[9px] ${
                              profile.role === 'hr_admin' ? 'bg-amber-150 text-amber-900 border border-amber-250' : profile.role === 'hr_agent' ? 'bg-indigo-105 text-indigo-900 border border-indigo-250' : 'bg-blue-100 text-blue-800'
                            }`}>
                              {profile.role === 'hr_admin' ? 'HR ADMIN' : profile.role === 'hr_agent' ? 'HR AGENT' : 'STAFF'}
                            </span>
                          </td>
                          <td className="py-3 px-2">
                            <label className="inline-flex items-center gap-1.5 text-[10px] font-bold text-slate-600">
                              <input
                                type="checkbox"
                                checked={isUserInactive(profile)}
                                onChange={(event) => handleToggleStaffInactive(profile, event.target.checked)}
                                disabled={profile.id === currentUser.id || savingAccountIds.includes(profile.id)}
                                aria-label={'Inactive: ' + profile.email}
                                className="rounded border-slate-300 text-rose-600 focus:ring-rose-500 disabled:cursor-not-allowed disabled:opacity-40"
                              />
                              <span className={`rounded-full px-2 py-0.5 ${isUserInactive(profile) ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}`}>
                                {isUserInactive(profile)
                                  ? (currentLang === 'zh' ? '停用' : 'Inactive')
                                  : (currentLang === 'zh' ? '启用' : 'Active')}
                              </span>
                            </label>
                          </td>
                          <td className="py-3 px-2 text-right">
                            <div className="flex items-center justify-end space-x-1">
                              <button
                                onClick={() => startEditStaff(profile)}
                                title={currentLang === 'zh' ? '编辑变动信息 (Edit)' : 'Edit Profile'}
                                className="p-1 px-1.5 bg-slate-50 hover:bg-slate-100 border text-blue-600 rounded-md transition cursor-pointer"
                              >
                                <FileEdit className="w-3.5 h-3.5" />
                              </button>
                              {currentUser.role === 'hr_admin' ? (
                                <button
                                  onClick={() => handleStaffDelete(profile)}
                                  title={currentLang === 'zh' ? '安全销户注销 (Cancel/Delete)' : 'Delete User'}
                                  className={`p-1 px-1.5 border bg-rose-50 border-rose-100 text-rose-600 rounded-md transition cursor-pointer ${profile.id === currentUser.id ? 'opacity-30 cursor-not-allowed' : 'hover:bg-rose-100'}`}
                                  disabled={profile.id === currentUser.id}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ) : (
                                <button
                                  disabled
                                  title={currentLang === 'zh' ? '安全限制：群组专员无权注销账号' : 'Security restriction: Deletion reserved for Super Admins only'}
                                  className="p-1 px-1.5 border bg-slate-105 border-slate-205 text-slate-400 rounded-md cursor-not-allowed opacity-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Grid Card view */}
                <div className="block md:hidden space-y-3.5">
                  {users.filter(profile => currentUser.role === 'hr_admin' || profile.role === 'staff').map((profile) => (
                    <div 
                      key={profile.id} 
                      className={`p-4 rounded-2xl border transition text-slate-700 flex flex-col space-y-3 ${
                        editingStaffId === profile.id ? 'bg-amber-50/50 border-amber-300' : 'bg-slate-50/40 border-slate-200 hover:bg-slate-50'
                      } ${isUserInactive(profile) ? 'opacity-60' : ''
                      }`}
                    >
                      <div className="flex justify-between items-start gap-2">
                        <div className="space-y-0.5">
                          <h4 className="font-extrabold text-slate-800 text-sm flex items-center gap-1.5">
                            <span>{getUserDisplayName(profile, currentLang)}</span>
                          </h4>
                          <span className={`inline-block px-2 py-0.5 rounded-md font-extrabold text-[9px] ${
                            profile.role === 'hr_admin' ? 'bg-amber-50 text-amber-900 border border-amber-200' : profile.role === 'hr_agent' ? 'bg-indigo-50 text-indigo-900 border border-indigo-200' : 'bg-blue-50 text-blue-800 border border-blue-150'
                          }`}>
                            {profile.role === 'hr_admin' ? 'HR ADMIN' : profile.role === 'hr_agent' ? 'HR AGENT' : 'STAFF'}
                          </span>
                          <label className="mt-1 inline-flex items-center gap-1.5 text-[10px] font-bold text-slate-600">
                            <input
                              type="checkbox"
                              checked={isUserInactive(profile)}
                              onChange={(event) => handleToggleStaffInactive(profile, event.target.checked)}
                              disabled={profile.id === currentUser.id || savingAccountIds.includes(profile.id)}
                              aria-label={'Inactive: ' + profile.email}
                              className="rounded border-slate-300 text-rose-600 focus:ring-rose-500 disabled:cursor-not-allowed disabled:opacity-40"
                            />
                            <span className={`rounded-full px-2 py-0.5 ${isUserInactive(profile) ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}`}>
                              {isUserInactive(profile)
                                ? (currentLang === 'zh' ? '停用' : 'Inactive')
                                : (currentLang === 'zh' ? '启用' : 'Active')}
                            </span>
                          </label>
                        </div>

                        {profile.staffNo ? (
                          <span className="font-mono bg-blue-55 text-blue-800 text-[9px] px-1.5 py-0.5 rounded border border-blue-150 font-bold shrink-0">
                            {profile.staffNo}
                          </span>
                        ) : null}
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px] font-medium text-slate-500 bg-white p-2.5 rounded-xl border border-slate-100">
                        <div className="col-span-2">
                          <span className="text-slate-400 text-[9px] uppercase font-bold block mb-0.5">{currentLang === 'zh' ? '在册邮箱' : 'Security Account'}</span>
                          <span className="text-slate-700 font-mono text-[11px] select-all break-all block">{profile.email}</span>
                        </div>
                        <div className="col-span-2">
                          <span className="text-slate-400 text-[9px] uppercase font-bold block mb-0.5">{currentLang === 'zh' ? '考核目标' : 'Goal Line'}</span>
                          <span className="text-slate-800 font-black">
                            {(profile.role === 'hr_admin' || profile.role === 'hr_agent') ? '—' : `${profile.targetPoints ?? 10} PTS`}
                          </span>
                        </div>
                        <div className="col-span-2 border-t pt-1.5 mt-1 border-slate-50">
                          <span className="text-slate-400 text-[9px] uppercase font-bold block mb-0.5">{currentLang === 'zh' ? '所属处室/部门' : 'Assigned Division'}</span>
                          <span className="text-slate-600 block line-clamp-1">
                            {(profile.role === 'hr_admin' || profile.role === 'hr_agent') ? '—' : (profile.department || 'N/A')}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-100">
                        <button
                          onClick={() => startEditStaff(profile)}
                          className="px-3.5 py-2 hover:bg-slate-100 border text-blue-600 rounded-xl transition flex items-center space-x-1 text-xs font-bold bg-white cursor-pointer"
                        >
                          <FileEdit className="w-3.5 h-3.5" />
                          <span>{currentLang === 'zh' ? '改动' : 'Edit'}</span>
                        </button>
                        {currentUser.role === 'hr_admin' ? (
                          <button
                            onClick={() => handleStaffDelete(profile)}
                            className={`px-3.5 py-2 border rounded-xl transition flex items-center space-x-1 text-xs font-bold cursor-pointer ${
                              profile.id === currentUser.id 
                                ? 'bg-slate-50 border-slate-200 text-slate-350 cursor-not-allowed opacity-50' 
                                : 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'
                            }`}
                            disabled={profile.id === currentUser.id}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{currentLang === 'zh' ? '销户' : 'Delete'}</span>
                          </button>
                        ) : (
                          <button
                            disabled
                            className="px-3 py-2 border bg-slate-50 border-slate-200 text-slate-400 rounded-xl cursor-not-allowed opacity-50 flex items-center space-x-1 text-xs"
                            title={currentLang === 'zh' ? '安全限制：无权删除' : 'Deletion restricted'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{currentLang === 'zh' ? '限制' : 'Locked'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="bg-slate-50 border p-4 rounded-xl text-slate-450 text-[11px] mt-6 flex items-start space-x-2">
              <span className="text-xs">⚠️</span>
              <p className="leading-relaxed">
                {currentLang === 'zh' ? 
                  '职员安全销户策略：注销账号将永久切断该邮箱在此管理系统的验证登录特权。为了对历史申报痕迹进行合规留存审计，该职员以往已被录入并审核通过的历史学时依然予以只读保留。' : 
                  'Employee withdrawal rule: Retract/delete user privileges blocks active logins. Authenticated training records will persist for retroactive compliance audit inspections.'
                }
              </p>
            </div>
          </div>

        </div>
      )}

      {/* VIEW: DEPARTMENT SETTINGS PANEL */}
      {adminTab === 'department-settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-fade-in">
          
          {/* LEFT PANEL: DEPARTMENT ADD/AMEND FORM */}
          <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 p-6 shadow-xs h-fit space-y-6">
            <div className="border-b pb-4">
              <span className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-blue-50 text-blue-700 text-xs font-bold leading-none">
                <span>🏢</span>
                <span>{editingDeptName ? (currentLang === 'zh' ? '变更为新名称' : 'Amend Name') : (currentLang === 'zh' ? '录入新部门' : 'Create Department')}</span>
              </span>
              <h2 className="text-lg font-bold text-slate-800 mt-2">
                {editingDeptName 
                  ? (currentLang === 'zh' ? '更正部门/处室名称' : 'Amend Department Title') 
                  : (currentLang === 'zh' ? '新增行政处或部门' : 'Add New Department')
                }
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                {currentLang === 'zh' 
                  ? '修改的部门名称将会立即、全量、无损地同步到当前所属教职员详情以及所有已通过的历史申报积分统计中，避免产生数据丢失。' 
                  : 'Modifying a department name will dynamically cascade to update all associated employee accounts and past credits.'
                }
              </p>
            </div>

            <form onSubmit={handleDeptSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                  {currentLang === 'zh' ? '行政处/部门名称 (Bilingual Name)' : 'Department Title'} <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Student Affairs Department (学务处)"
                  value={deptFormName}
                  onChange={(e) => setDeptFormName(e.target.value)}
                  className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                />
                <span className="text-[10px] text-slate-400 block leading-normal pt-1 bg-white">
                  {currentLang === 'zh' 
                    ? '※ 建议采用董总的规范中英文标示，例如：Publication & Public Relations Unit (出版与公关处)' 
                    : 'Format standard: English Name (Chinese Name)'
                  }
                </span>
              </div>

              {deptError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs px-4 py-3 rounded-xl font-medium animate-shake">
                  {deptError}
                </div>
              )}

              {deptSuccess && (
                <div className="bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs px-4 py-3 rounded-xl font-medium animate-fade-in flex items-center space-x-2">
                  <span>✓</span>
                  <span>{deptSuccess}</span>
                </div>
              )}

              <div className="border-t border-slate-100 pt-4 flex items-center justify-end space-x-2">
                {editingDeptName && (
                  <button
                    type="button"
                    onClick={cancelEditDept}
                    className="bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold px-4 py-2.5 rounded-xl text-xs transition active:scale-95"
                  >
                    {currentLang === 'zh' ? '取消编辑' : 'Cancel'}
                  </button>
                )}
                <button
                  type="submit"
                  className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-6 py-2.5 rounded-xl text-xs transition shadow-sm active:scale-95"
                >
                  {editingDeptName 
                    ? (currentLang === 'zh' ? '保存修改 (Update)' : 'Save Changes') 
                    : (currentLang === 'zh' ? '添加录入 (Create)' : 'Add Unit')
                  }
                </button>
              </div>
            </form>
          </div>

          {/* RIGHT PANEL: DEPARTMENTS LIST/CARD DIRECTORY */}
          <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-6 shadow-xs flex flex-col justify-between">
            <div className="space-y-4">
              <div className="border-b pb-4 flex justify-between items-center">
                <div>
                  <h2 className="text-lg font-bold text-slate-800">
                    {currentLang === 'zh' ? '激活行政处/部门名录簿' : 'Configured Department Registry'}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {currentLang === 'zh' ? '查看、改名或清理当前系统中的处室分布。包含在册绑定的员工头部计数统计。' : 'Review, amend, or remove departments. Includes live staff occupancy count.'}
                  </p>
                </div>
                <span className="bg-slate-100 text-slate-700 px-3 py-1 text-xs font-mono font-bold rounded-lg border">
                  Total: {departments.length}
                </span>
              </div>

              <div className="divide-y divide-slate-100 max-h-[500px] overflow-y-auto pr-2">
                {departments.map((dept) => {
                  const staffInDept = staffUsers.filter(u => u.department === dept);
                  const staffCount = staffInDept.length;
                  return (
                    <div key={dept} className="py-3 flex items-center justify-between hover:bg-slate-50/50 transition duration-150 rounded-lg px-2">
                      <div className="space-y-1">
                        <div className="font-bold text-slate-800 text-xs">
                          {dept}
                        </div>
                        <div className="flex items-center space-x-2">
                          {staffCount > 0 ? (
                            <span className="bg-blue-50 text-blue-700 border border-blue-100 px-2 py-0.5 rounded text-[10px] font-bold">
                              {staffCount} {currentLang === 'zh' ? '名在册员工' : 'active staff'}
                            </span>
                          ) : (
                            <span className="bg-amber-50 text-amber-700 border border-amber-100 px-2 py-0.5 rounded text-[10px] font-bold">
                              {currentLang === 'zh' ? '暂无绑定员工' : '0 active staff'}
                            </span>
                          )}
                        </div>
                      </div>

                      {confirmDeleteDept === dept ? (
                        <div className="flex items-center space-x-1.5 animate-fade-in">
                          <span className="text-[10px] text-rose-600 font-bold hidden sm:inline">
                            {currentLang === 'zh' ? '确定删除?' : 'Confirm?'}
                          </span>
                          <button
                            onClick={async () => {
                              if (!await confirmSave(() => onDeleteDepartment(dept))) return;
                              setDeptSuccess(
                                currentLang === 'zh'
                                  ? `✓ 已完全清退部门 "${dept}"`
                                  : `Successfully deleted department "${dept}"`
                              );
                              setConfirmDeleteDept(null);
                              setTimeout(() => {
                                setDeptSuccess(null);
                              }, 4000);
                            }}
                            className="p-1 px-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold transition duration-200"
                          >
                            {currentLang === 'zh' ? '确定' : 'Confirm'}
                          </button>
                          <button
                            onClick={() => setConfirmDeleteDept(null)}
                            className="p-1 px-2.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg text-xs font-bold transition duration-200"
                          >
                            {currentLang === 'zh' ? '取消' : 'Cancel'}
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center space-x-1">
                          <button
                            onClick={() => startEditDept(dept)}
                            title={currentLang === 'zh' ? '改名 (Rename)' : 'Rename'}
                            className="p-1 px-2.5 bg-slate-50 hover:bg-slate-100 border text-slate-600 rounded-lg text-xs font-bold transition flex items-center space-x-1"
                          >
                            <FileEdit className="w-3.5 h-3.5 text-blue-600" />
                            <span className="hidden sm:inline">{currentLang === 'zh' ? '改名' : 'Rename'}</span>
                          </button>
                          <button
                            onClick={() => handleDeptDelete(dept)}
                            title={currentLang === 'zh' ? '删除部门 (Delete)' : 'Delete'}
                            className="p-1 px-2.5 bg-rose-50 hover:bg-rose-105 border border-rose-100 text-rose-600 rounded-lg text-xs font-bold transition flex items-center space-x-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">{currentLang === 'zh' ? '删除' : 'Delete'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-slate-50 border p-4 rounded-xl text-slate-400 text-[11px] mt-6 flex items-start space-x-2">
              <span className="text-xs">💡</span>
              <p className="leading-relaxed">
                {currentLang === 'zh' ? 
                  '💡 部门删除防呆：系统严格遵守底层一致性审计标准，如果某个部门当前依然归属于任何在职教职员（即在册员工数大于0），则系统全面禁止直接删除该部门。必须首先将这些职员的所属部门移至其他位置方可操作，以守护信息完备度。' : 
                  '💡 Safeguard constraint: The system strictly prohibits deleting any departments currently mapped to one or more active staff members. Rename them or reassign staff roles before performing removals.'
                }
              </p>
            </div>
          </div>
        </div>
      )}

      {/* VIEW: DIRECT & BULK ENTRY CENTER */}
      {adminTab === 'direct-bulk-entry' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* LEFT COLUMN: Record Specifications Form */}
          <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-6">
            <div className="border-b pb-4">
              <h2 className="text-lg font-extrabold text-slate-800 flex items-center gap-2">
                <span className="p-1.5 bg-amber-50 rounded-lg text-amber-600">🎖️</span>
                <span>{currentLang === 'zh' ? '研习培训项目信息录入' : 'Training Activity Specifications'}</span>
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                {currentLang === 'zh' 
                  ? '请在此录入想要发放给教职员的培训课时课程详情。支持管理员直接代录入账，免除教职员再次提报审核的流程。'
                  : 'Specify details of the training program. Directly bypass standard employee steps by assigning pre-verified items.'}
              </p>
            </div>

            <form onSubmit={handleDirectBulkSubmit} className="space-y-4 font-sans">
              
              {/* Form entries */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5 sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {currentLang === 'zh' ? '培训项目课时名称 *' : 'Training Project Title *'}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={currentLang === 'zh' ? '例如：董总华文教育骨干教师专业成长营' : 'e.g. Senior Professional Educator Growth Camp'}
                    value={entryTitle}
                    onChange={(e) => setEntryTitle(e.target.value)}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {currentLang === 'zh' ? '主办/协办机构名称 *' : 'Organizer Agency *'}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={currentLang === 'zh' ? '校本自办 或 外界主导机构' : 'e.g. Dong Zong Education Dept'}
                    value={entryOrganiser}
                    onChange={(e) => setEntryOrganiser(e.target.value)}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {currentLang === 'zh' ? '常态化培训类别 *' : 'Training Standard Category *'}
                  </label>
                  <select
                    value={entryType}
                    onChange={(e) => setEntryType(e.target.value as TrainingType)}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                  >
                    {categories.map(cat => (
                      <option key={cat.id} value={cat.id}>
                        {currentLang === 'zh' ? `${cat.nameZh} (${cat.id.toUpperCase()})` : cat.nameEn}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {currentLang === 'zh' ? 'Area / Skill 技能领域 *' : 'Area / Skill *'}
                  </label>
                  <select
                    value={entrySkillArea}
                    onChange={(e) => setEntrySkillArea(e.target.value)}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                  >
                    {skillAreas.map(area => (
                      <option key={area.id} value={area.id}>
                        {currentLang === 'zh' ? `${area.nameZh} (${area.nameEn})` : area.nameEn}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5 grayscale-0">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {currentLang === 'zh' ? '授课/培训开始日期 *' : 'Training Event Start Date *'}
                  </label>
                  <input
                    type="date"
                    required
                    value={entryDate}
                    onChange={(e) => {
                      setEntryDate(e.target.value);
                      if (entryEndDate && e.target.value > entryEndDate) {
                        setEntryEndDate('');
                      }
                    }}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide flex justify-between items-center">
                    <span>{currentLang === 'zh' ? '培训结束日期 (多日选填)' : 'Training End Date (Optional)'}</span>
                    {entryEndDate && entryDate && (
                      <span className="text-[9px] bg-indigo-100 text-indigo-800 px-1.5 py-0.5 rounded font-bold">多日</span>
                    )}
                  </label>
                  <input
                    type="date"
                    value={entryEndDate}
                    min={entryDate}
                    onChange={(e) => setEntryEndDate(e.target.value)}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {currentLang === 'zh' ? '授课主讲讲师 (选填)' : 'Lecturer / Speaker (Optional)'}
                  </label>
                  <input
                    type="text"
                    placeholder={currentLang === 'zh' ? '例如：王教授、Dr. Chan' : 'e.g. Prof. Wong'}
                    value={entryLecturer}
                    onChange={(e) => setEntryLecturer(e.target.value)}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {currentLang === 'zh' ? '具体每日授课时段 (选填)' : 'Daily Session Time (Optional)'}
                  </label>
                  <input
                    type="text"
                    placeholder={currentLang === 'zh' ? '例如：09:00 - 12:00, 14:00 - 16:00' : 'e.g. 09:00 - 16:00'}
                    value={entryTrainingTime}
                    onChange={(e) => setEntryTrainingTime(e.target.value)}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {currentLang === 'zh' ? '授课学时时数 *' : 'Granted Training Hours *'}
                  </label>
                  <input
                    type="number"
                    required
                    min="0.5"
                    step="0.5"
                    value={entryDuration}
                    onChange={(e) => setEntryDuration(Number(e.target.value))}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-650 focus:outline-hidden font-mono"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {currentLang === 'zh' ? '授课物理/线上地点 (选填)' : 'Training Venue (Optional)'}
                  </label>
                  <input
                    type="text"
                    placeholder={currentLang === 'zh' ? '例如：董总行政大楼三楼会议室 或 Google Meet' : 'e.g. Dong Zong Room 302'}
                    value={entryVenue}
                    onChange={(e) => setEntryVenue(e.target.value)}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {currentLang === 'zh' ? '培训大纲/内容详述 (选填)' : 'Syllabus / Detail Remarks (Optional)'}
                  </label>
                  <textarea
                    rows={2}
                    placeholder={currentLang === 'zh' ? '请简单描述本次课程的主旨，让职员更一目了然...' : 'Describe core topics briefly.'}
                    value={entryDescription}
                    onChange={(e) => setEntryDescription(e.target.value)}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:bg-white focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                    {currentLang === 'zh' ? '学时导入状态 *' : 'Automatic Approval State *'}
                  </label>
                  <select
                    value={entryStatus}
                    onChange={(e) => setEntryStatus(e.target.value as 'Verified' | 'Pending Verification')}
                    className="w-full bg-slate-50 text-slate-800 border border-slate-200 rounded-xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-600 focus:outline-hidden text-emerald-800"
                  >
                    <option value="Verified">
                      {currentLang === 'zh' ? '⭐ 已审核入账 - 直接计分' : '⭐ Auto-Verified (Directly Add to Point Totals)'}
                    </option>
                    <option value="Pending Verification">
                      {currentLang === 'zh' ? '⏳ 待人工复核' : '⏳ Pending Verification (Needs Manual Approval Later)'}
                    </option>
                  </select>
                </div>
              </div>

              {entryError && (
                <div className="bg-rose-50 border border-rose-250 text-rose-800 text-xs px-4 py-3 rounded-xl font-bold animate-shake">
                  {entryError}
                </div>
              )}

              {entrySuccess && (
                <div className="bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs px-4 py-3 rounded-xl font-bold animate-fade-in flex items-center space-x-2">
                  <span>✨</span>
                  <span>
                    {currentLang === 'zh' 
                      ? '✓ 学时申报材料提报已完成！系统已直接写入档案并向指定人发出推送消息。' 
                      : 'Success: Training record created and assigned. Desktop notification alerts dispatched.'}
                  </span>
                </div>
              )}

              <div className="border-t border-slate-100 pt-4 flex items-center justify-end">
                <button
                  type="submit"
                  className="bg-blue-600 hover:bg-blue-700 text-white font-extrabold px-8 py-3.5 rounded-2xl text-xs transition shadow-md active:scale-95 flex items-center gap-1 cursor-pointer"
                >
                  <Award className="w-4 h-4 shrink-0 text-amber-300" />
                  <span>
                    {entryMode === 'individual' 
                      ? (currentLang === 'zh' ? '确 认 为 职 员 代 录' : 'ASSIGN VALUE TO SINGLE STAFF')
                      : (currentLang === 'zh' ? '确 认 批 量 发 放 学 时' : 'LAUNCH BULK TRAINING CREDITS')
                    }
                  </span>
                </button>
              </div>
            </form>
          </div>

          {/* RIGHT COLUMN: Recipient Selection Section */}
          <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-205 p-6 shadow-xs flex flex-col space-y-4">
            <div className="border-b pb-3.5">
              <h2 className="text-sm font-extrabold text-slate-800 flex items-center gap-1.5">
                <span>🎯</span>
                <span>{currentLang === 'zh' ? '指定发放对象与教职员名册' : 'Destination Select'}</span>
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                {currentLang === 'zh' ? '请选择该笔研习课时要分派给一位职员，或是向多位职员进行批量群发发放。' : 'Assign to a single chosen staff or deploy bulk records across multiple.'}
              </p>
            </div>

            {/* Mode Switcher */}
            <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1.5 rounded-2xl">
              <button
                type="button"
                onClick={() => {
                  setEntryMode('individual');
                  setBulkSelectedUserIds([]);
                }}
                className={`py-2 px-3 text-xs font-black rounded-xl transition ${
                  entryMode === 'individual' 
                    ? 'bg-white text-blue-700 shadow-sm' 
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {currentLang === 'zh' ? '👤 独个职员代录' : 'Single Recipient'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEntryMode('bulk');
                }}
                className={`py-2 px-3 text-xs font-black rounded-xl transition ${
                  entryMode === 'bulk' 
                    ? 'bg-white text-blue-700 shadow-sm' 
                    : 'text-slate-500 hover:text-slate-580'
                }`}
              >
                {currentLang === 'zh' ? '👥 全员/多选批量发放' : 'Bulk Group'}
              </button>
            </div>

            <div className="flex items-end gap-2">
              <div className="space-y-1 flex-1">
                <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500">
                  {currentLang === 'zh' ? '职员排序' : 'Sort Staff By'}
                </label>
                <select
                  value={recipientSortField}
                  onChange={(e) => setRecipientSortField(e.target.value as 'staffNo' | 'name' | 'department')}
                  className="w-full bg-slate-50 text-slate-700 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                >
                  <option value="staffNo">{currentLang === 'zh' ? '职员编号' : 'Staff No.'}</option>
                  <option value="name">{currentLang === 'zh' ? '职员姓名' : 'Staff Name'}</option>
                  <option value="department">{currentLang === 'zh' ? '所属部门' : 'Department'}</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => setRecipientSortOrder(recipientSortOrder === 'asc' ? 'desc' : 'asc')}
                className="h-[34px] px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 text-xs font-bold flex items-center gap-1 transition"
                title={recipientSortOrder === 'asc'
                  ? (currentLang === 'zh' ? '目前为升序，点击切换为降序' : 'Ascending; click for descending')
                  : (currentLang === 'zh' ? '目前为降序，点击切换为升序' : 'Descending; click for ascending')}
              >
                {recipientSortOrder === 'asc'
                  ? <ChevronUp className="w-3.5 h-3.5" />
                  : <ChevronDown className="w-3.5 h-3.5" />}
                <span>{recipientSortOrder === 'asc'
                  ? (currentLang === 'zh' ? '升序' : 'ASC')
                  : (currentLang === 'zh' ? '降序' : 'DESC')}</span>
              </button>
            </div>

            {/* MODE CONTENT: SINGLE SELECT */}
            {entryMode === 'individual' && (
              <div className="space-y-4 flex-1">
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-650">
                    {currentLang === 'zh' ? '在董总名册中选择职员：' : 'Select Target Employee:'}
                  </label>
                  <select
                    value={directStaffId}
                    onChange={(e) => setDirectStaffId(e.target.value)}
                    className="w-full bg-slate-50 text-slate-805 border border-slate-205 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-blue-600 focus:outline-hidden font-bold"
                  >
                    <option value="">
                      {currentLang === 'zh' ? '-- 请挑选获发学时的职员 --' : '-- Choose Recipient Staff --'}
                    </option>
                    {sortedRecipientStaff.map((u) => (
                      <option key={u.id || u.email} value={u.id || u.email}>
                        {u.staffNo || (currentLang === 'zh' ? '无职员编号' : 'No Staff No.')} - {getUserDisplayName(u, currentLang)} - {u.department?.split(' ')[0] || 'N/A'} - {u.email}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* MODE CONTENT: BULK SELECT */}
            {entryMode === 'bulk' && (
              <div className="space-y-3 flex-1 flex flex-col min-h-[300px]">
                <div className="flex items-center justify-between border-b pb-2">
                  <span className="text-xs font-bold text-slate-600 uppercase">
                    {currentLang === 'zh'
                      ? `已选择: ${bulkSelectedUserIds.length} 人`
                      : `Selected: ${bulkSelectedUserIds.length}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (bulkSelectedUserIds.length === staffUsers.length) {
                        setBulkSelectedUserIds([]);
                      } else {
                        setBulkSelectedUserIds(staffUsers.map((u) => u.id || u.email));
                      }
                    }}
                    className="text-xs font-bold text-blue-600 hover:underline cursor-pointer"
                  >
                    {bulkSelectedUserIds.length === staffUsers.length
                      ? (currentLang === 'zh' ? '取消全选' : 'Deselect All')
                      : (currentLang === 'zh' ? '全选所有在册职员' : 'Select All')}
                  </button>
                </div>

                <div className="space-y-2 overflow-y-auto max-h-[350px] pr-1 flex-1 font-sans">
                  {staffUsers.length === 0 ? (
                    <div className="text-center py-12 text-slate-400 text-xs font-sans">
                      {currentLang === 'zh' ? '暂无在册教职员。' : 'No employees cataloged.'}
                    </div>
                  ) : (
                    sortedRecipientStaff.map((u) => {
                      const uid = u.id || u.email;
                      return (
                        <label
                          key={uid}
                          className="flex items-center space-x-3 p-3 bg-slate-50 hover:bg-slate-100/70 border border-slate-100 rounded-2xl cursor-pointer transition select-none"
                        >
                          <input
                            type="checkbox"
                            checked={bulkSelectedUserIds.includes(uid)}
                            onChange={() => {
                              if (bulkSelectedUserIds.includes(uid)) {
                                setBulkSelectedUserIds(bulkSelectedUserIds.filter(id => id !== uid));
                              } else {
                                setBulkSelectedUserIds([...bulkSelectedUserIds, uid]);
                              }
                            }}
                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 w-4.5 h-4.5 cursor-pointer"
                          />
                          <div className="font-sans leading-tight min-w-0 flex-1">
                            <div className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5 flex-wrap">
                              <span>{getUserDisplayName(u, currentLang)}</span>
                              <span className={`font-mono text-[9px] px-1.5 py-0.5 rounded border ${
                                u.staffNo
                                  ? 'bg-blue-50 text-blue-700 border-blue-150'
                                  : 'bg-slate-100 text-slate-400 border-slate-200'
                              }`}>
                                {currentLang === 'zh' ? '职员号' : 'No.'}: {u.staffNo || 'N/A'}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-450 truncate" title={u.department}>
                              {u.department?.split(' ')[0] || 'N/A'} • {u.email}
                            </div>
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
        )}

        {/* VIEW: EVALUATION TEMPLATE SETTINGS */}
        {adminTab === 'evaluation-settings' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-4">
              <div className="border-b pb-4">
                <h2 className="text-lg font-bold text-slate-800">
                  {currentLang === 'zh' ? '培训评价模板设置' : 'Evaluation Template Settings'}
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  {currentLang === 'zh' ? '设定课程完成后要推送给职员填写的评价问卷。' : 'Create feedback templates to send after a course is completed.'}
                </p>
              </div>

              <form onSubmit={saveEvaluationTemplate} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 uppercase">
                    {currentLang === 'zh' ? '模板名称' : 'Template Title'}
                  </label>
                  <input
                    type="text"
                    value={evaluationTemplateTitle}
                    onChange={(e) => setEvaluationTemplateTitle(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                    placeholder={currentLang === 'zh' ? '例如：标准课程评价表' : 'e.g. Standard Course Evaluation'}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-600 uppercase">
                    {currentLang === 'zh' ? '说明' : 'Description'}
                  </label>
                  <textarea
                    rows={2}
                    value={evaluationTemplateDesc}
                    onChange={(e) => setEvaluationTemplateDesc(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                  />
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_120px] gap-2">
                    <input
                      type="text"
                      value={evaluationQuestionDraft}
                      onChange={(e) => setEvaluationQuestionDraft(e.target.value)}
                      className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                      placeholder={currentLang === 'zh' ? '输入评价问题' : 'Enter evaluation question'}
                    />
                    <select
                      value={evaluationQuestionType}
                      onChange={(e) => setEvaluationQuestionType(e.target.value as 'rating' | 'text')}
                      className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs"
                    >
                      <option value="rating">{currentLang === 'zh' ? '评分 1-5' : 'Rating 1-5'}</option>
                      <option value="text">{currentLang === 'zh' ? '文字反馈' : 'Text'}</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={addEvaluationQuestionToDraft}
                    className="w-full bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl py-2 text-xs font-bold"
                  >
                    {currentLang === 'zh' ? '添加问题' : 'Add Question'}
                  </button>

                  <div className="space-y-2">
                    {evaluationDraftQuestions.map((question, index) => (
                      <div key={question.id} className="bg-white border border-slate-200 rounded-xl p-2 text-xs flex justify-between gap-2">
                        <span><strong>{index + 1}.</strong> {question.prompt} <em className="text-slate-400">({question.type})</em></span>
                        <button
                          type="button"
                          onClick={() => setEvaluationDraftQuestions(evaluationDraftQuestions.filter(item => item.id !== question.id))}
                          className="text-rose-600 font-bold"
                        >
                          {currentLang === 'zh' ? '删除' : 'Remove'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex gap-2">
                  {editingEvaluationTemplateId && (
                    <button
                      type="button"
                      onClick={resetEvaluationTemplateForm}
                      className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl py-3 text-xs font-bold"
                    >
                      {currentLang === 'zh' ? '取消编辑' : 'Cancel'}
                    </button>
                  )}
                  <button
                    type="submit"
                    className="flex-1 bg-blue-600 hover:bg-blue-700 text-white rounded-xl py-3 text-xs font-bold"
                  >
                    {editingEvaluationTemplateId ? (currentLang === 'zh' ? '保存模板' : 'Save Template') : (currentLang === 'zh' ? '新增模板' : 'Create Template')}
                  </button>
                </div>
              </form>
            </div>

            <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-4">
              <h3 className="text-sm font-extrabold text-slate-800">
                {currentLang === 'zh' ? '现有评价模板' : 'Current Evaluation Templates'}
              </h3>
              <div className="space-y-3">
                {evaluationTemplates.map((template) => (
                  <div key={template.id} className="border border-slate-200 rounded-2xl p-4 bg-slate-50/40">
                    <div className="flex justify-between gap-3">
                      <div>
                        <div className="font-extrabold text-slate-800">{template.title}</div>
                        <div className="text-xs text-slate-400">{template.description || (currentLang === 'zh' ? '无说明' : 'No description')}</div>
                        <div className="text-[10px] text-slate-500 mt-1">{template.questions.length} {currentLang === 'zh' ? '题' : 'questions'}</div>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEditEvaluationTemplate(template)}
                          className="bg-white border border-slate-200 text-blue-700 px-3 py-1.5 rounded-lg text-xs font-bold"
                        >
                          {currentLang === 'zh' ? '编辑' : 'Edit'}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteEvaluationTemplate(template.id)}
                          className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-1.5 rounded-lg text-xs font-bold"
                        >
                          {currentLang === 'zh' ? '删除' : 'Delete'}
                        </button>
                      </div>
                    </div>
                    <ol className="mt-3 space-y-1 text-xs text-slate-600 list-decimal list-inside">
                      {template.questions.map((question) => (
                        <li key={question.id}>{question.prompt} <span className="text-slate-400">({question.type})</span></li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* VIEW: AUDIT LOGS HISTORY */}
        {adminTab === 'audit' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
          <div className="border-b pb-4 flex flex-col md:flex-row md:items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-800 leading-tight">
                {currentLang === 'zh' ? '系统核实与活动日志簿' : 'System Verification & Activity History'}
              </h2>
              <p className="text-xs text-slate-400">
                {currentLang === 'zh' ? '记录 HR Admin、HR Agent 与 Staff 的审核、申报、课程、评价及管理操作，符合内部审计追溯程序。' : 'Tracks HR Admin, HR Agent, and Staff review, submission, course, evaluation, and management activity for audit tracing.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 self-start">
              <button
                onClick={handleExportAuditLogs}
                disabled={filteredAuditLogs.length === 0}
                className="bg-amber-500 hover:bg-amber-400 disabled:bg-slate-200 disabled:text-slate-400 text-slate-900 border border-amber-400 disabled:border-slate-200 text-xs font-bold px-4 py-2.5 rounded-xl transition shadow-xs flex items-center space-x-1.5"
              >
                <Download className="w-4 h-4" />
                <span>{currentLang === 'zh' ? '导出日志 CSV' : 'Export Logbook CSV'}</span>
              </button>
              {currentUser.role === 'hr_admin' && (
                <button
                  onClick={handleExportSystemBackup}
                  className="bg-slate-900 hover:bg-slate-800 text-white border border-slate-900 text-xs font-bold px-4 py-2.5 rounded-xl transition shadow-xs flex items-center space-x-1.5"
                >
                  <Download className="w-4 h-4" />
                  <span>{currentLang === 'zh' ? '导出系统备份 JSON' : 'Export System Backup JSON'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-4">
            <div>
              <label className="block text-[10px] font-black text-slate-400 uppercase mb-1">{currentLang === 'zh' ? '开始日期' : 'Date From'}</label>
              <input
                type="date"
                value={auditDateFrom}
                onChange={(event) => setAuditDateFrom(event.target.value)}
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700"
              />
            </div>
            <div>
              <label className="block text-[10px] font-black text-slate-400 uppercase mb-1">{currentLang === 'zh' ? '结束日期' : 'Date To'}</label>
              <input
                type="date"
                value={auditDateTo}
                onChange={(event) => setAuditDateTo(event.target.value)}
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700"
              />
            </div>
            <div>
              <label className="block text-[10px] font-black text-slate-400 uppercase mb-1">{currentLang === 'zh' ? '账号角色' : 'Actor Role'}</label>
              <select
                value={auditActorRoleFilter}
                onChange={(event) => setAuditActorRoleFilter(event.target.value as typeof auditActorRoleFilter)}
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700"
              >
                <option value="all">{currentLang === 'zh' ? '全部角色' : 'All Roles'}</option>
                <option value="hr_admin">HR Admin</option>
                <option value="hr_agent">HR Agent</option>
                <option value="staff">Staff</option>
                <option value="system">System</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-black text-slate-400 uppercase mb-1">{currentLang === 'zh' ? '活动类型' : 'Action Type'}</label>
              <select
                value={auditActionFilter}
                onChange={(event) => setAuditActionFilter(event.target.value)}
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700"
              >
                <option value="all">{currentLang === 'zh' ? '全部活动' : 'All Actions'}</option>
                {auditActionOptions.map((action) => (
                  <option key={action} value={action}>{action}</option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => {
                  setAuditDateFrom('');
                  setAuditDateTo('');
                  setAuditActorRoleFilter('all');
                  setAuditActionFilter('all');
                }}
                className="w-full bg-white hover:bg-slate-100 border border-slate-200 rounded-xl px-3 py-2 text-xs font-black text-slate-600"
              >
                {currentLang === 'zh' ? '重设筛选' : 'Reset Filters'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-blue-50 border border-blue-100 rounded-2xl p-3">
              <div className="text-[10px] font-black text-blue-500 uppercase">{currentLang === 'zh' ? '筛选后日志' : 'Filtered Logs'}</div>
              <div className="text-xl font-black text-blue-800">{filteredAuditLogs.length}</div>
            </div>
            <div className="bg-indigo-50 border border-indigo-100 rounded-2xl p-3">
              <div className="text-[10px] font-black text-indigo-500 uppercase">HR</div>
              <div className="text-xl font-black text-indigo-800">{hrActionCount}</div>
            </div>
            <div className="bg-emerald-50 border border-emerald-100 rounded-2xl p-3">
              <div className="text-[10px] font-black text-emerald-600 uppercase">{currentLang === 'zh' ? '职员活动' : 'Staff Activity'}</div>
              <div className="text-xl font-black text-emerald-800">{staffActionCount}</div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3">
              <div className="text-[10px] font-black text-slate-400 uppercase">{currentLang === 'zh' ? '全部日志' : 'All Logs'}</div>
              <div className="text-xl font-black text-slate-800">{auditLogs.length}</div>
            </div>
          </div>

          <div className="space-y-3.5 max-h-[500px] overflow-y-auto pr-1">
            {filteredAuditLogs.length === 0 ? (
              <div className="text-center py-16 text-slate-400">
                {currentLang === 'zh' ? '暂无任何核实操作历史日志。' : 'No compliance audit logs matching standard histories.'}
              </div>
            ) : (
              filteredAuditLogs.map((log) => (
                <div key={log.id} className="p-4 bg-slate-50 border border-slate-100/80 rounded-2xl text-xs space-y-1">
                  <div className="flex justify-between items-center pb-2 border-b border-dashed mb-1.5 text-slate-500 font-mono">
                    <span>{currentLang === 'zh' ? '核实单号：' : 'REF ID: '}{log.id}</span>
                    <span>{log.timestamp}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 font-medium">
                    <span className="font-bold text-slate-700">
                      {log.actorName}
                      <span className="ml-1 text-[10px] text-slate-400 uppercase">
                        ({getRoleLabel(log.actorRole)})
                      </span>
                    </span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      log.action === 'Verify' || log.action === 'Submit Evaluation' ? 'bg-emerald-100 text-emerald-800' : log.action === 'Reject' || log.action === 'Delete Record' ? 'bg-rose-100 text-rose-800' : log.actorRole === 'staff' ? 'bg-blue-100 text-blue-800' : 'bg-sky-100 text-sky-800'
                    }`}>
                      {log.action.toUpperCase()}
                      {log.source !== 'server' && <span className="ml-2">(Legacy / 旧记录 · 未验证)</span>}
                    </span>
                    <span className="text-slate-500">
                      {currentLang === 'zh' ? '对象：' : 'target: '}
                      <span className="text-slate-700 font-bold">
                        {(() => {
                          const record = records.find((item) => item.id === log.recordId);
                          return record ? displayRecordStaffName(record) : log.staffName;
                        })()}
                      </span>
                    </span>
                    {log.actorEmail && (
                      <span className="text-[10px] text-slate-400 font-mono">{log.actorEmail}</span>
                    )}
                  </div>

                  <p className="font-semibold text-slate-800 bg-white border p-2.5 rounded-lg border-slate-100 mt-1">
                    {currentLang === 'zh' ? '项目 / 活动: ' : 'Item / Activity: '} {log.recordTitle}
                  </p>

                  {log.remarks && (
                    <div className="text-slate-400 text-[11px] mt-1 italic pl-1.5 border-l-2 border-slate-350">
                      {currentLang === 'zh' ? '评估评语: ' : 'Remarks: '} {log.remarks}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* HR VERIFICATION AUDIT WORKFLOW MODAL */}
      {reviewingRecord && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-3xl w-full max-h-[92vh] overflow-hidden shadow-2xl flex flex-col">
            <div className="bg-amber-500 text-slate-950 px-5 py-4 flex justify-between items-center font-bold">
              <span>{currentLang === 'zh' ? '人事处培训证明核实审查' : 'HR Verification Portal'}</span>
              <button 
                type="button" 
                onClick={() => setReviewingRecord(null)} 
                className="p-1 hover:bg-amber-400 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-sm text-slate-800 font-sans text-left overflow-y-auto">
              <div className="bg-slate-50 p-4 rounded-xl space-y-2 border border-slate-150 text-xs text-slate-700">
                <p><strong>{currentLang === 'zh' ? '申报职员：' : 'Staff Applicant: '}</strong> {displayRecordStaffName(reviewingRecord)} ({reviewingRecord.department})</p>
                <p><strong>{currentLang === 'zh' ? '项目标题：' : 'Title: '}</strong> {reviewingRecord.title}</p>
                <p><strong>{currentLang === 'zh' ? '主办机构：' : 'Organizer: '}</strong> {reviewingRecord.organiser}</p>
                <p><strong>{currentLang === 'zh' ? '参训开展日期：' : 'Training Period: '}</strong> {reviewingRecord.date}{reviewingRecord.endDate ? ` ${currentLang === 'zh' ? '至' : 'to'} ${reviewingRecord.endDate}` : ''}</p>
                {reviewingRecord.lecturer && (
                  <p><strong>{currentLang === 'zh' ? '授课专家/讲师：' : 'Lecturer / Speaker: '}</strong> <span className="bg-sky-50 text-sky-800 px-1.5 py-0.5 rounded font-sans">{reviewingRecord.lecturer}</span></p>
                )}
                {reviewingRecord.trainingTime && (
                  <p><strong>{currentLang === 'zh' ? '每日授课时段：' : 'Daily Schedule: '}</strong> <span className="font-mono text-slate-800 font-bold bg-slate-100 border border-slate-200 px-1 py-0.5 rounded">{reviewingRecord.trainingTime}</span></p>
                )}
                <p><strong>{currentLang === 'zh' ? '申报时数：' : 'Stated Hours: '}</strong> {reviewingRecord.duration} {currentLang === 'zh' ? '学时' : 'hrs'}</p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                  {currentLang === 'zh' ? '培训详细内容概要' : 'Detailed Training Summary'}
                </p>
                <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs leading-6 text-slate-700">
                  {reviewingRecord.description?.trim() ||
                    (currentLang === 'zh'
                      ? '该申报记录没有填写培训详细内容概要。'
                      : 'No detailed training summary was provided for this submission.')}
                </p>
              </div>

              <AttachmentLinks record={reviewingRecord} currentLang={currentLang} />
              {(() => {
                const attachmentUrl = reviewAttachment.url;
                if (!attachmentUrl) {
                  return (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-400">
                      {reviewAttachment.error || (reviewAttachment.source ? 'Loading attachment… / 正在加载附件…' : currentLang === 'zh' ? '没有提交培训证明附件。' : 'No training proof attachment was submitted.')}
                    </div>
                  );
                }
                return (
                  <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <Paperclip className="w-4 h-4 text-blue-600 shrink-0" />
                        <span className="text-xs text-slate-700 font-bold truncate">{reviewingRecord.fileName || 'attachment'}</span>
                      </div>
                      <a
                        href={attachmentUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] font-bold text-blue-700 hover:underline shrink-0"
                      >
                        {currentLang === 'zh' ? '打开 / 下载' : 'Open / Download'}
                      </a>
                    </div>
                    <div className="h-[360px] rounded-lg border border-slate-100 bg-slate-50 overflow-hidden flex items-center justify-center">
                      {!reviewAttachment.embeddable ? (
                        <ExternalAttachmentNotice url={attachmentUrl} lang={currentLang} />
                      ) : (reviewingRecord.fileName || '').toLowerCase().endsWith('.pdf') ? (
                        <iframe
                          src={attachmentUrl}
                          title={reviewingRecord.fileName || 'Attachment preview'}
                          className="w-full h-full border-0"
                        />
                      ) : (
                        <img
                          src={attachmentUrl}
                          alt="Training proof attachment"
                          className="max-w-full max-h-full object-contain"
                        />
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Inputs */}
              <div className="space-y-4 pt-1">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700 block">{currentLang === 'zh' ? '核准学时 (小时)' : 'Approved Hours (hrs)'}</label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={reviewHours}
                    onChange={(e) => setReviewHours(Math.max(0, Number(e.target.value)))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs focus:bg-white font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700 block">{currentLang === 'zh' ? '评估及核准意见备注' : 'Audit Opinions / Remarks'}</label>
                  <p className="text-[10px] text-rose-500 font-bold">
                    {currentLang === 'zh' ? '驳回职员申报时必须填写原因。' : 'Required when rejecting a staff submission.'}
                  </p>
                  <textarea
                    rows={3}
                    value={reviewRemarks}
                    onChange={(e) => setReviewRemarks(e.target.value)}
                    placeholder={currentLang === 'zh' ? '请填写核准意见；如驳回，必须说明退回原因。' : 'Type approval remarks; if rejecting, enter the return reason.'}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs focus:bg-white resize-none"
                  />
                </div>
              </div>

              {/* Action buttons */}
              <div className="grid grid-cols-2 gap-3 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => handleReviewSubmission('Rejected')}
                  className="bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 font-bold py-2.5 rounded-xl text-xs transition active:scale-95 cursor-pointer text-center"
                >
                  ❌ {currentLang === 'zh' ? '驳回退回修改' : 'Reject / Correct'}
                </button>
                <button
                  type="button"
                  onClick={() => handleReviewSubmission('Verified')}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 rounded-xl text-xs transition active:scale-95 cursor-pointer flex items-center justify-center space-x-1.5 text-center shadow-md font-sans"
                >
                  <span>✓ {currentLang === 'zh' ? '核准并通过' : 'Verify & Approve'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {previewAttachmentRecord && (() => {
        const attachmentUrl = previewAttachment.url;
        return (
          <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 z-55 animate-fade-in text-left">
            <div className="bg-white border border-slate-200 rounded-3xl max-w-4xl w-full h-[88vh] flex flex-col overflow-hidden shadow-2xl font-sans text-slate-800">
              <div className="bg-slate-50 px-6 py-4 border-b border-slate-200 flex justify-between items-center">
                <div className="flex items-center gap-3 min-w-0">
                  <Paperclip className="w-5 h-5 text-blue-600 shrink-0" />
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-slate-800">
                      {currentLang === 'zh' ? '培训申报附件预览' : 'Training Attachment Preview'}
                    </h3>
                    <p className="text-[11px] text-slate-400 truncate">
                      {previewAttachmentRecord.fileName || 'attachment'} ({previewAttachmentRecord.fileSize || 'unknown size'})
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewAttachmentRecord(null)}
                  className="p-2 hover:bg-slate-100 text-slate-500 hover:text-slate-800 rounded-xl border border-slate-200 transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <AttachmentLinks record={previewAttachmentRecord} currentLang={currentLang} />
              <div className="px-6 py-3 bg-slate-900 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-white">
                  <button type="button" onClick={() => setZoomMultiplier((value) => Math.max(0.6, value - 0.2))} className="px-3 py-1 rounded-lg bg-slate-700 hover:bg-slate-600">-</button>
                  <span className="font-mono w-12 text-center">{Math.round(zoomMultiplier * 100)}%</span>
                  <button type="button" onClick={() => setZoomMultiplier((value) => Math.min(1.8, value + 0.2))} className="px-3 py-1 rounded-lg bg-slate-700 hover:bg-slate-600">+</button>
                  <button type="button" onClick={() => setZoomMultiplier(1)} className="px-3 py-1 rounded-lg bg-slate-700 hover:bg-slate-600">{currentLang === 'zh' ? '重置' : 'Reset'}</button>
                </div>
                {attachmentUrl && (
                  <a href={attachmentUrl} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-lg flex items-center gap-1">
                    <Download className="w-3.5 h-3.5" />
                    {currentLang === 'zh' ? '打开 / 下载' : 'Open / Download'}
                  </a>
                )}
              </div>

              <div className="flex-1 overflow-auto bg-slate-950 p-6 flex items-center justify-center">
                {attachmentUrl ? (
                  <div className="bg-white rounded-xl shadow-2xl overflow-hidden flex items-center justify-center" style={{ width: '720px', minHeight: '520px', transform: `scale(${zoomMultiplier})` }}>
                    {!previewAttachment.embeddable ? (
                      <ExternalAttachmentNotice url={attachmentUrl} lang={currentLang} />
                    ) : (previewAttachmentRecord.fileName || '').toLowerCase().endsWith('.pdf') ? (
                      <iframe src={attachmentUrl} title={previewAttachmentRecord.fileName || 'Attachment preview'} className="w-[720px] h-[520px] border-0" />
                    ) : (
                      <img src={attachmentUrl} alt="Training proof attachment" className="max-w-[720px] max-h-[520px] object-contain" />
                    )}
                  </div>
                ) : (
                  <div className="text-sm text-slate-400">{previewAttachment.error || (previewAttachment.source ? 'Loading attachment… / 正在加载附件…' : 'No attachment / 没有附件')}</div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* QUICK CORRECTIONS MODAL (Satisfying "Edit incorrect training data when necessary") */}
      {editingRecord && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fade-in text-left">
          <div className="bg-white rounded-2xl border border-slate-205 max-w-lg w-full overflow-hidden shadow-2xl">
            <form onSubmit={handleAdminRecordEdit}>
              <div className="bg-sky-700 text-white px-5 py-4 flex justify-between items-center font-bold">
                <span>🔧 {currentLang === 'zh' ? '人事处后台修正数据' : 'HR Admin Raw Modification Tool'}</span>
                <button type="button" onClick={() => setEditingRecord(null)} className="p-1 hover:bg-sky-600 rounded-lg">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 space-y-4 text-sm text-slate-800">
                <p className="text-xs text-slate-500 bg-slate-50 p-3 rounded-xl border border-slate-100 italic font-sans leading-relaxed">
                  * {currentLang === 'zh' ? '当前工具允许您作为人事管理员直接更改职员申报拼写错误、时数偏差，维护报表准确。' : 'Direct spelling or duration patch tool for reports alignment.'}
                </p>

                <div className="space-y-4 font-sans">
                  {/* Title */}
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-600 block">{t.trainingTitle}</label>
                    <input
                      type="text"
                      required
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs focus:bg-white"
                    />
                  </div>

                  {/* Organiser */}
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-600 block">{t.organiser}</label>
                    <input
                      type="text"
                      required
                      value={editOrganiser}
                      onChange={(e) => setEditOrganiser(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs focus:bg-white"
                    />
                  </div>

                  {/* Duration */}
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-600 block">{t.durationHours}</label>
                    <input
                      type="number"
                      required
                      min="0.5"
                      step="0.5"
                      value={editDuration}
                      onChange={(e) => setEditDuration(Math.max(0.5, Number(e.target.value)))}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs focus:bg-white font-mono"
                    />
                  </div>

                  {/* End Date */}
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-600 block">{t.trainingEndDate}</label>
                    <input
                      type="date"
                      value={editEndDate}
                      onChange={(e) => setEditEndDate(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs focus:bg-white font-mono"
                    />
                  </div>

                  {/* Lecturer */}
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-600 block">{t.lecturer}</label>
                    <input
                      type="text"
                      placeholder={currentLang === 'zh' ? '选填授课人姓名' : 'Optional lecturer name'}
                      value={editLecturer}
                      onChange={(e) => setEditLecturer(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs focus:bg-white font-sans"
                    />
                  </div>

                  {/* Training Time */}
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-600 block">{t.trainingTime}</label>
                    <input
                      type="text"
                      placeholder={currentLang === 'zh' ? '选填例如：09:00 - 12:00' : 'Optional e.g. 09:00 - 12:00'}
                      value={editTrainingTime}
                      onChange={(e) => setEditTrainingTime(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs focus:bg-white font-sans"
                    />
                  </div>
                </div>

                <div className="flex space-x-2 pt-4 border-t font-sans">
                  <button
                    type="button"
                    onClick={() => setEditingRecord(null)}
                    className="flex-1 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 font-bold py-2.5 rounded-xl text-xs transition active:scale-95 cursor-pointer"
                  >
                    {t.cancel}
                  </button>
                  <button
                    type="submit"
                    className="flex-1 bg-sky-700 hover:bg-sky-850 text-white font-bold py-2.5 rounded-xl text-xs transition active:scale-95 cursor-pointer"
                  >
                    {currentLang === 'zh' ? '确认修改' : 'Commit Raw Patch'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
