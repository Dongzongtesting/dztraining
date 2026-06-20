export type ValidationLanguage = 'en' | 'zh';

export interface TrainingRecordFormValues {
  title: string;
  organiser: string;
  date: string;
  endDate?: string;
  duration: number;
  description: string;
}

export interface AnnouncementFormValues {
  title: string;
  date: string;
  deadline: string;
  registrationLink?: string;
  capacityLimit: number;
  isMandatory: boolean;
  assignedUserIds: string[];
}

const message = (language: ValidationLanguage, en: string, zh: string) => language === 'zh' ? zh : en;

const isHttpUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
};

export const formatValidationErrors = (errors: string[]) =>
  errors.map((error, index) => `${index + 1}. ${error}`).join('\n');

export const validateTrainingRecordForm = (values: TrainingRecordFormValues, language: ValidationLanguage) => {
  const errors: string[] = [];
  if (!values.title.trim()) errors.push(message(language, 'Training title is required.', '请填写培训名称。'));
  if (!values.organiser.trim()) errors.push(message(language, 'Organiser is required.', '请填写主办单位。'));
  if (!values.date) errors.push(message(language, 'Training start date is required.', '请选择培训开始日期。'));
  if (values.endDate && values.date && values.endDate < values.date) {
    errors.push(message(language, 'End date cannot be earlier than the start date.', '结束日期不可早于开始日期。'));
  }
  if (!Number.isFinite(values.duration) || values.duration <= 0 || values.duration > 1000) {
    errors.push(message(language, 'Training hours must be greater than 0 and no more than 1,000.', '培训时数必须大于 0 且不超过 1,000 小时。'));
  }
  if (values.description.trim().length < 50) {
    errors.push(message(language,
      `Training summary must contain at least 50 characters (currently ${values.description.trim().length}).`,
      `培训内容概要至少需要 50 字（目前 ${values.description.trim().length} 字）。`));
  }
  return errors;
};

export const validateAnnouncementForm = (values: AnnouncementFormValues, language: ValidationLanguage) => {
  const errors: string[] = [];
  if (!values.title.trim()) errors.push(message(language, 'Course title is required.', '请填写课程名称。'));
  if (!values.date) errors.push(message(language, 'Course date is required.', '请选择课程日期。'));
  if (!values.deadline) errors.push(message(language, 'Registration deadline is required.', '请选择报名截止日期。'));
  if (values.date && values.deadline && values.deadline > values.date) {
    errors.push(message(language, 'Registration deadline cannot be later than the course date.', '报名截止日期不可迟于课程日期。'));
  }
  if (values.registrationLink?.trim() && !isHttpUrl(values.registrationLink.trim())) {
    errors.push(message(language, 'Registration link must be a valid HTTP or HTTPS URL.', '报名链接必须是有效的 HTTP 或 HTTPS 网址。'));
  }
  if (!Number.isInteger(values.capacityLimit) || values.capacityLimit < 0) {
    errors.push(message(language, 'Staff limit must be 0 or a positive whole number.', '人数上限必须为 0 或正整数。'));
  }
  if (values.isMandatory && values.assignedUserIds.length === 0) {
    errors.push(message(language, 'Select at least one staff member for mandatory training.', '强制培训必须至少指派一名职员。'));
  }
  return errors;
};
