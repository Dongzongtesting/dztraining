import type { TrainingAttachment, TrainingRecord } from '../types';

export const MAX_ATTACHMENTS = 3;
export const getRecordAttachments = (record: Partial<TrainingRecord>): TrainingAttachment[] =>
  record.attachments ?? (record.fileName || record.storageUrl || record.fileData || record.driveFileUrl
    ? [{ fileName: record.fileName || 'attachment', fileSize: record.fileSize, fileData: record.fileData,
        storageKey: record.storageKey, storageUrl: record.storageUrl, driveFileUrl: record.driveFileUrl }]
    : []);

export const validateAttachmentSelection = (existingCount: number, files: { name: string; size: number }[]) => {
  if (existingCount + files.length > MAX_ATTACHMENTS) return 'count';
  if (files.some(file => file.size > 8 * 1024 * 1024)) return 'size';
  if (files.some(file => !/\.(pdf|png|jpe?g)$/i.test(file.name))) return 'type';
  return null;
};

export const validAttachmentCount = (value: unknown) =>
  value === undefined || (Array.isArray(value) && value.length <= MAX_ATTACHMENTS);
