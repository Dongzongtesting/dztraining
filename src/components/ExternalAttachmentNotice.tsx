import React from 'react';

// Shown instead of an inline preview for user-supplied external links, so a
// submitted URL can never render its own page (e.g. a fake sign-in) inside the app.
export function ExternalAttachmentNotice({ url, lang }: { url: string; lang: string }) {
  let host = '';
  try { host = new URL(url).host; } catch { /* shown without host */ }
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-slate-500">
      <p className="font-bold text-slate-700">
        {lang === 'zh' ? '外部链接附件，不在系统内预览。' : 'External link attachment. It is not previewed inside the system.'}
      </p>
      {host && <p className="font-mono text-slate-500">{host}</p>}
      <p>{lang === 'zh' ? '请确认来源可信后再在新标签页打开。' : 'Check that the site is trusted before opening it in a new tab.'}</p>
    </div>
  );
}
