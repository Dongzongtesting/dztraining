import assert from 'node:assert/strict';
import test from 'node:test';
const recordService = await import('../src/services/recordService.ts');
const announcementService = await import('../src/services/announcementService.ts');
const evaluationService = await import('../src/services/evaluationService.ts');
const permissions = await import('../src/services/permissions.ts');
const auditService = await import('../src/services/auditService.ts');
const userUtils = await import('../src/utils/users.ts');
const apiPermissions = await import('../functions/api/shared/permissions.ts');

const staff = {
  id: 'u-staff',
  name: 'Staff One',
  chineseName: '职员一',
  email: 'staff@example.test',
  role: 'staff',
  department: 'Information Technology Department',
  staffNo: '000001',
};

const hrAdmin = {
  id: 'u-admin',
  name: 'HR Admin',
  chineseName: '人事主管',
  email: 'admin@example.test',
  role: 'hr_admin',
};

test('staff submit record creates pending stamped record', () => {
  const record = recordService.createStaffTrainingRecord({
    title: 'Leadership Workshop',
    organiser: 'Dong Zong',
    type: 'internal',
    date: '2026-06-17',
    duration: 6,
    venue: 'HQ',
    description: 'Workshop',
  }, staff);

  assert.equal(record.staffEmail, staff.email);
  assert.equal(record.status, 'Pending Verification');
  assert.equal(record.duration, 6);
  assert.ok(record.updatedAt);
});

test('HR verify and reject update status without dropping record data', () => {
  const baseRecord = recordService.createStaffTrainingRecord({
    title: 'Management Seminar',
    organiser: 'Dong Zong',
    type: 'external',
    date: '2026-06-18',
    duration: 4,
    venue: 'Online',
    description: 'Seminar',
  }, staff);

  const verified = recordService.applyRecordVerification(baseRecord, 'Verified', 'Approved', 3);
  assert.equal(verified.status, 'Verified');
  assert.equal(verified.duration, 3);
  assert.equal(verified.title, baseRecord.title);

  const rejected = recordService.applyRecordVerification(baseRecord, 'Rejected', 'Missing proof');
  assert.equal(rejected.status, 'Rejected');
  assert.equal(rejected.remarks, 'Missing proof');
  assert.throws(
    () => recordService.applyRecordVerification(baseRecord, 'Rejected', '   '),
    /Rejection reason is required/,
  );
});

test('record conflict detection catches stale HR snapshot', () => {
  assert.equal(
    recordService.hasRecordConflict({ updatedAt: '2026-06-17T10:00:00.000Z' }, { updatedAt: '2026-06-17T09:00:00.000Z' }),
    true,
  );
  assert.equal(
    recordService.hasRecordConflict({ updatedAt: '2026-06-17T10:00:00.000Z' }, { updatedAt: '2026-06-17T10:00:00.000Z' }),
    false,
  );
});

test('mandatory training accept and reject update selected staff assignment', () => {
  const announcement = {
    id: 'ann-1',
    title: 'Mandatory Course',
    date: '2026-06-20',
    time: '09:00',
    venue: 'HQ',
    organiser: 'HR',
    targetParticipants: 'Staff',
    category: 'internal',
    deadline: '2026-06-19',
    registrationLink: '',
    contactPerson: 'HR',
    description: 'Required',
    isArchived: false,
    assignedStaff: [{ email: staff.email, name: staff.name, status: 'Assigned', timestamp: 'old' }],
  };

  const accepted = announcementService.updateMandatoryAssignmentResponse(announcement, staff, 'Accepted');
  assert.equal(accepted.assignedStaff[0].status, 'Accepted');

  const rejected = announcementService.updateMandatoryAssignmentResponse(accepted, staff, 'Rejected', 'Schedule conflict');
  assert.equal(rejected.assignedStaff[0].status, 'Rejected');
  assert.equal(rejected.assignedStaff[0].reason, 'Schedule conflict');
});

test('evaluation response upsert replaces existing staff response', () => {
  const first = { id: 'r1', announcementId: 'ann-1', announcementTitle: 'Course', templateId: 'tpl', staffEmail: staff.email, staffName: staff.name, answers: { q1: 4 }, submittedAt: 'time' };
  const second = { ...first, id: 'r2', answers: { q1: 5 } };
  const responses = evaluationService.upsertEvaluationResponse(evaluationService.upsertEvaluationResponse([], first), second);
  assert.equal(responses.length, 1);
  assert.equal(responses[0].id, 'r2');
  assert.equal(responses[0].answers.q1, 5);
});

test('evaluation response rate uses distributed form count and never exceeds collected replies fallback', () => {
  const announcement = {
    id: 'ann-2',
    title: 'Course',
    date: '2026-06-20',
    time: '09:00',
    venue: 'HQ',
    organiser: 'HR',
    targetParticipants: 'Staff',
    category: 'internal',
    deadline: '2026-06-19',
    registrationLink: '',
    contactPerson: 'HR',
    description: 'Course',
    isArchived: false,
    registeredStaff: [
      { email: 'a@example.test', name: 'A', department: 'HR', timestamp: 't' },
      { email: 'b@example.test', name: 'B', department: 'HR', timestamp: 't' },
      { email: 'c@example.test', name: 'C', department: 'HR', timestamp: 't' },
    ],
  };
  const responses = ['a', 'b', 'c', 'd'].map(id => ({
    id,
    announcementId: announcement.id,
    announcementTitle: announcement.title,
    templateId: 'tpl',
    staffEmail: `${id}@example.test`,
    staffName: id,
    answers: { q1: 5 },
    submittedAt: 'time',
  }));

  const historicalStats = evaluationService.getEvaluationDistributionStats(announcement, responses);
  assert.equal(historicalStats.collectedCount, 4);
  assert.equal(historicalStats.distributedCount, 4);
  assert.equal(historicalStats.responseRate, 100);

  const currentStats = evaluationService.getEvaluationDistributionStats({ ...announcement, evaluationDistributedCount: 5 }, responses);
  assert.equal(currentStats.distributedCount, 5);
  assert.equal(currentStats.responseRate, 80);
});

test('audit log generation records actor role and action', () => {
  const log = auditService.createAuditLog({
    recordId: 'rec-1',
    recordTitle: 'Course',
    staffName: staff.name,
    action: 'Verify',
    remarks: 'Approved',
  }, hrAdmin);

  assert.equal(log.actorRole, 'hr_admin');
  assert.equal(log.actorEmail, hrAdmin.email);
  assert.equal(log.action, 'Verify');
});

test('permission helper centralizes logbook access', () => {
  assert.equal(permissions.canViewAuditLogbook(hrAdmin), true);
  assert.equal(permissions.canViewAuditLogbook({ role: 'hr_agent' }), false);
  assert.equal(permissions.canViewAuditLogbook({ role: 'staff' }), false);
  assert.equal(permissions.canAccessAdminTab({ role: 'hr_agent' }, 'audit'), false);
  assert.equal(permissions.canAccessAdminTab({ role: 'hr_agent' }, 'approvals'), true);
});

test('inactive staff are excluded from active analytics helpers', () => {
  const users = [
    staff,
    {
      ...staff,
      id: 'u-inactive',
      email: 'inactive@example.test',
      isInactive: true,
    },
    hrAdmin,
  ];

  const activeStaff = userUtils.getActiveStaffUsers(users);
  assert.deepEqual(activeStaff.map(user => user.email), [staff.email]);

  const activeStaffEmails = userUtils.getActiveStaffEmailSet(users);
  assert.equal(userUtils.isRecordForActiveStaff({ staffEmail: staff.email }, activeStaffEmails), true);
  assert.equal(userUtils.isRecordForActiveStaff({ staffEmail: 'inactive@example.test' }, activeStaffEmails), false);
});

test('HR agent can only toggle inactive status for staff accounts', () => {
  const session = { role: 'hr_agent', email: 'agent@example.test', exp: Date.now() + 1000 };
  const activeStaff = { ...staff, isInactive: undefined };

  assert.equal(
    apiPermissions.canPatchItemResource(session, 'users', activeStaff, { ...activeStaff, isInactive: true, version: 2 }),
    true,
  );
  assert.equal(
    apiPermissions.canPatchItemResource(session, 'users', { ...activeStaff, isInactive: true }, { ...activeStaff, isInactive: false, version: 2 }),
    true,
  );
  assert.equal(
    apiPermissions.canPatchItemResource(session, 'users', activeStaff, { ...activeStaff, name: 'Changed Name' }),
    false,
  );
  assert.equal(
    apiPermissions.canPatchItemResource(session, 'users', hrAdmin, { ...hrAdmin, isInactive: true }),
    false,
  );
});
