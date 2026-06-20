import type { EvaluationResponse, TrainingAnnouncement } from '../types';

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
