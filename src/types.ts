export type TrainingType = string;

export interface User {
  id: string;
  version?: number;
  name: string;
  chineseName: string;
  email: string;
  role: 'hr_admin' | 'hr_agent' | 'staff';
  department?: string;
  targetPoints?: number;
  /** Write-only: a new temporary password set by an HR Admin. Never returned by the API. */
  password?: string;
  staffNo?: string;
  isInactive?: boolean;
  /** Set by the server after an admin-set password; the account must choose its own. */
  mustChangePassword?: boolean;
}

export interface TrainingAttachment {
  fileName: string;
  fileSize?: string;
  fileData?: string;
  storageKey?: string;
  storageUrl?: string;
  driveFileUrl?: string;
}

export interface TrainingRecord {
  attachments?: TrainingAttachment[];

  id: string;
  version?: number;
  staffName: string;
  staffEmail: string;
  department: string;
  title: string;
  organiser: string;
  type: TrainingType;
  date: string;
  endDate?: string; // Multi-day supportive ending date string
  duration: number; // in hours
  venue: string;
  description: string;
  skillArea?: string;
  lecturer?: string; // Instructor/Trainer/Speaker identity string
  trainingTime?: string; // Course duration structure description e.g., "09:00 - 12:00, 14:00 - 17:00"
  fileName?: string;
  fileSize?: string;
  fileData?: string; // simulation of file preview
  storageKey?: string; // Cloudflare KV object key
  storageUrl?: string; // Application file URL backed by KV
  driveFileId?: string; // Legacy external-storage identifier
  driveFileUrl?: string; // Legacy attachment URL retained for old records
  submissionDate: string;
  status: 'Pending Verification' | 'Verified' | 'Rejected';
  remarks?: string;
  updatedAt?: string;
}

export interface TrainingAnnouncement {
  id: string;
  version?: number;
  registrationCount?: number;
  title: string;
  date: string;
  time: string;
  venue: string;
  organiser: string;
  targetParticipants: string;
  category: string;
  deadline: string;
  registrationLink: string;
  contactPerson: string;
  description: string;
  skillArea?: string;
  capacityLimit?: number;
  isMandatory?: boolean;
  evaluationTemplateId?: string;
  evaluationPushedAt?: string;
  evaluationDistributedCount?: number;
  evaluationRecipientEmails?: string[];
  isCourseCompleted?: boolean;
  fileName?: string;
  isArchived: boolean;
  registeredStaff?: { email: string; name: string; chineseName?: string; department: string; staffNo?: string; timestamp: string }[];
  assignedStaff?: {
    email: string;
    name: string;
    chineseName?: string;
    department?: string;
    staffNo?: string;
    status: 'Assigned' | 'Accepted' | 'Rejected';
    reason?: string;
    timestamp: string;
    responseTimestamp?: string;
  }[];
}

export interface EvaluationQuestion {
  id: string;
  prompt: string;
  type: 'rating' | 'text';
}

export interface EvaluationTemplate {
  id: string;
  version?: number;
  title: string;
  description?: string;
  questions: EvaluationQuestion[];
  createdAt: string;
}

export interface EvaluationResponse {
  id: string;
  version?: number;
  announcementId: string;
  announcementTitle: string;
  templateId: string;
  staffEmail: string;
  staffName: string;
  staffNo?: string;
  department?: string;
  answers: Record<string, string | number>;
  submittedAt: string;
}

export interface PolicySection {
  id: string;
  titleEn: string;
  titleZh: string;
  contentEn: string;
  contentZh: string;
}

export interface PointRule {
  hoursPerPoint: number;
  maxPointsPerYear: number;
}

export interface AuditLog {
  id: string;
  recordId: string;
  recordTitle: string;
  staffName: string;
  action:
    | 'Verify'
    | 'Reject'
    | 'Request Correction'
    | 'Edit Data'
    | 'Submit Record'
    | 'Delete Record'
    | 'Manage Account'
    | 'Manage Departments'
    | 'Manage Announcement'
    | 'Register Training'
    | 'Mandatory Response'
    | 'Submit Evaluation'
    | 'Push Evaluation'
    | 'Notification'
    | 'Login'
    | 'Logout'
    | 'Update Policy'
    | 'System Activity';
  actorName: string;
  actorRole?: User['role'];
  actorEmail?: string;
  timestamp: string;
  remarks: string;
  source?: 'server' | 'legacy-client';
}

export interface AppNotification {
  id: string;
  userEmail: string;
  titleZh: string;
  titleEn: string;
  messageZh: string;
  messageEn: string;
  recordId: string;
  recordTitle: string;
  timestamp: string;
  isRead: boolean;
  type: 'rejected' | 'verified' | 'general';
}

