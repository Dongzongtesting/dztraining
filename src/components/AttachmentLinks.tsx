import React from 'react';
import type { TrainingAttachment, TrainingRecord } from '../types';
import { getRecordAttachments } from '../services/attachmentService';
import { useAttachmentUrl } from '../lib/use-attachment-url';
import { ExternalAttachmentNotice } from './ExternalAttachmentNotice';

export const AttachmentDocument = ({file,currentLang}:{file:TrainingAttachment;currentLang:string}) => {
  const attachment = useAttachmentUrl(file.storageUrl || file.fileData || file.driveFileUrl);
  return <div className="min-w-0 flex-1">
    <a href={attachment.url || undefined} target="_blank" rel="noopener noreferrer" className="block break-all text-blue-700 underline">
      {file.fileName} {file.fileSize && '(' + file.fileSize + ')'}
    </a>
    {attachment.error && <p role="alert" className="text-rose-600">{attachment.error}</p>}
    {attachment.url && <details className="w-full mt-2">
      <summary className="cursor-pointer text-xs text-blue-700">{currentLang === 'zh' ? '附件预览' : 'Preview document'}</summary>
      {!attachment.embeddable
        ? <div className="mt-2 h-[360px] w-full bg-slate-100"><ExternalAttachmentNotice url={attachment.url} lang={currentLang} /></div>
        : file.fileName.toLowerCase().endsWith('.pdf')
        ? <iframe src={attachment.url} title={file.fileName} className="mt-2 h-[360px] w-full border-0" />
        : <img src={attachment.url} alt={file.fileName} className="mt-2 h-[360px] w-full object-contain" />}
    </details>}
  </div>;
};
export const AttachmentLinks = ({ record, currentLang }: { record: TrainingRecord; currentLang: string }) => (
  <div className="space-y-2 p-3 text-sm overflow-y-auto shrink-0 max-h-[45vh]">
    <p className="font-bold">{currentLang === 'zh' ? '证明文件' : 'Supporting documents'}</p>
    {getRecordAttachments(record).map((file, index) => <div key={index}><AttachmentDocument file={file} currentLang={currentLang} /></div>)}
  </div>
);
