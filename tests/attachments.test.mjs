import assert from 'node:assert/strict';
import test from 'node:test';
import { getRecordAttachments, validateAttachmentSelection } from '../src/services/attachmentService.ts';

test('staff can select three documents together or add them incrementally', () => {
  const files = ['proof.pdf', 'receipt.png', 'attendance.jpg'].map(name => ({ name, size: 1024 }));
  assert.equal(validateAttachmentSelection(0, files), null);
  assert.equal(validateAttachmentSelection(2, files.slice(0, 1)), null);
  assert.equal(validateAttachmentSelection(1, files), 'count');
  assert.equal(validateAttachmentSelection(3, files.slice(0, 1)), 'count');
  assert.equal(validateAttachmentSelection(2, files.slice(0, 1)), null);
});
test('each document keeps its format and 8 MB size limits', () => {
  assert.equal(validateAttachmentSelection(0, [{ name: 'proof.PDF', size: 8 * 1024 * 1024 }]), null);
  assert.equal(validateAttachmentSelection(0, [{ name: 'proof.pdf', size: 8 * 1024 * 1024 + 1 }]), 'size');
  assert.equal(validateAttachmentSelection(0, [{ name: 'proof.exe', size: 10 }]), 'type');
});
test('legacy documents remain editable and new document lists take precedence', () => {
  const legacy = { fileName: 'old.pdf', driveFileUrl: 'https://example.test/old.pdf' };
  assert.equal(getRecordAttachments(legacy)[0].driveFileUrl, legacy.driveFileUrl);
  const attachments = [1, 2, 3].map(i => ({ fileName: i + '.pdf', storageUrl: '/api/files/' + i }));
  assert.deepEqual(getRecordAttachments({ ...legacy, attachments }), attachments);
  assert.deepEqual(getRecordAttachments({ ...legacy, attachments: [] }), []);
});
