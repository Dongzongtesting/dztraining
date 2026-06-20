import type { TrainingAnnouncement, User } from '../types';

export const updateMandatoryAssignmentResponse = (
  announcement: TrainingAnnouncement,
  user: User,
  status: 'Accepted' | 'Rejected',
  reason?: string,
): TrainingAnnouncement => {
  const existingAssignments = announcement.assignedStaff || [];
  const hasExisting = existingAssignments.some(staff => staff.email.toLowerCase() === user.email.toLowerCase());
  const responseTimestamp = new Date().toLocaleString();
  const updatedAssignedStaff = hasExisting
    ? existingAssignments.map(staff => staff.email.toLowerCase() === user.email.toLowerCase()
        ? {
            ...staff,
            status,
            reason: status === 'Rejected' ? reason : undefined,
            responseTimestamp,
          }
        : staff)
    : [
        ...existingAssignments,
        {
          email: user.email,
          name: user.name,
          chineseName: user.chineseName,
          department: user.department,
          staffNo: user.staffNo,
          status,
          reason: status === 'Rejected' ? reason : undefined,
          timestamp: responseTimestamp,
          responseTimestamp,
        },
      ];

  return {
    ...announcement,
    assignedStaff: updatedAssignedStaff,
  };
};
