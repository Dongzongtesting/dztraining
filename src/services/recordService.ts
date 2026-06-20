import type { TrainingRecord, User } from '../types';

export const stampRecordUpdate = <T extends Partial<TrainingRecord>>(record: T): T & { updatedAt: string } => ({
  ...record,
  updatedAt: new Date().toISOString(),
});

export const hasRecordConflict = (
  latest: Pick<TrainingRecord, 'updatedAt'> | undefined,
  snapshot: Pick<TrainingRecord, 'updatedAt'> | undefined,
) => Boolean(latest?.updatedAt && snapshot?.updatedAt && latest.updatedAt !== snapshot.updatedAt);

export const createStaffTrainingRecord = (
  input: Omit<TrainingRecord, 'id' | 'staffName' | 'staffEmail' | 'department' | 'submissionDate' | 'status'>,
  user: User,
): TrainingRecord => stampRecordUpdate({
  ...input,
  id: `rec-${Date.now()}`,
  staffName: user.name,
  staffEmail: user.email,
  department: user.department || '',
  submissionDate: new Date().toISOString().split('T')[0],
  status: 'Pending Verification',
});

export const applyRecordVerification = (
  record: TrainingRecord,
  status: 'Verified' | 'Rejected',
  remarks: string,
  adjustedHours?: number,
): TrainingRecord => {
  const finalRemarks = remarks.trim();
  if (status === 'Rejected' && !finalRemarks) {
    throw new Error('Rejection reason is required.');
  }

  return stampRecordUpdate({
    ...record,
    status,
    remarks: finalRemarks,
    duration: adjustedHours !== undefined ? adjustedHours : record.duration,
  });
};
