import type { EvaluationResponse, TrainingAnnouncement, User } from '../types';
import { getActiveStaffEmailSet } from '../utils/users.ts';

// Filter only the reporting view; preserve every historical response and assignment.
export function getActiveEvaluationData(users: User[], announcements: TrainingAnnouncement[], responses: EvaluationResponse[]) {
  const active = getActiveStaffEmailSet(users);
  const included = (email: string) => active.has(email.trim().toLowerCase());
  return {
    responses: responses.filter(response => included(response.staffEmail)),
    announcements: announcements.map(announcement => {
      const assignedStaff = announcement.assignedStaff?.filter(staff => included(staff.email));
      const registeredStaff = announcement.registeredStaff?.filter(staff => included(staff.email));
      const recipients = announcement.evaluationRecipientEmails !== undefined
        ? announcement.evaluationRecipientEmails.filter(included)
        : (announcement.isMandatory ? assignedStaff?.filter(staff => staff.status !== 'Rejected') : registeredStaff)?.map(staff => staff.email) || [];
      const evaluationRecipientEmails = [...new Set(recipients.map(email => email.trim().toLowerCase()))];
      return { ...announcement, assignedStaff, registeredStaff, evaluationRecipientEmails,
        evaluationDistributedCount: evaluationRecipientEmails.length };
    }),
  };
}

export const upsertEvaluationResponse = (
  responses: EvaluationResponse[],
  response: EvaluationResponse,
) => [
  response,
  ...responses.filter(
    item => !(item.announcementId === response.announcementId && item.staffEmail.toLowerCase() === response.staffEmail.toLowerCase()),
  ),
];

export const getEvaluationDistributionStats = (
  announcement: TrainingAnnouncement,
  responses: EvaluationResponse[],
) => {
  const fallbackTargetCount = announcement.isMandatory && announcement.assignedStaff?.length
    ? announcement.assignedStaff.filter(staff => staff.status !== 'Rejected').length
    : announcement.registeredStaff?.length || responses.length;
  const storedDistributedCount = announcement.evaluationDistributedCount ?? announcement.evaluationRecipientEmails?.length ?? 0;
  const distributedCount = Math.max(storedDistributedCount || fallbackTargetCount, responses.length);
  const responseRate = distributedCount ? Math.round((responses.length / distributedCount) * 100) : 0;

  return {
    collectedCount: responses.length,
    distributedCount,
    responseRate,
  };
};
