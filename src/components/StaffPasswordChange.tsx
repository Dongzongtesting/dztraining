import React, { useEffect, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import type { Language } from '../translations';
import { changeStaffPassword } from '../lib/api';

export const StaffPasswordChange: React.FC<{ currentLang: Language; onSignOut: () => void }> = ({ currentLang, onSignOut }) => {
  const zh = currentLang === 'zh';
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) dialogRef.current?.showModal();
  }, [open]);
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const title = zh ? '修改密码' : 'Change password';
  const reset = () => { setCurrent(''); setPassword(''); setConfirmation(''); setError(''); setSaved(false); };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (password.trim().length < 8) {
      setError(zh ? '新密码至少需要8个字符。' : 'Use a password of at least 8 characters.');
      return;
    }
    if (password !== confirmation) {
      setError(zh ? '两次输入的新密码不一致。' : 'New passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await changeStaffPassword(current, password);
      reset();
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : (zh ? '修改失败，请重试。' : 'Could not change password. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  return <>
    <button type="button" onClick={() => { reset(); setOpen(true); }} title={title} aria-label={title}
      className="flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-2 text-xs font-medium text-blue-700 hover:bg-blue-50">
      <KeyRound className="h-4 w-4" /><span className="hidden sm:inline">{title}</span>
    </button>
    {open && <dialog ref={dialogRef} aria-modal="true" aria-labelledby="staff-password-title"
      onCancel={event => { event.preventDefault(); if (!busy) { reset(); setOpen(false); if (saved) onSignOut(); } }}
      className="fixed inset-0 z-50 m-0 flex h-full max-h-none w-full max-w-none items-center justify-center bg-slate-900/60 p-4">
      <form onSubmit={submit} className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl">
        <h2 id="staff-password-title" className="text-lg font-bold text-slate-800">{title}</h2>
        {saved ? <p role="status" className="text-sm text-emerald-700">{zh ? '密码已修改。请使用新密码重新登录。' : 'Password changed. Please sign in again with your new password.'}</p> : <>
          <p className="text-sm text-slate-600">{zh ? '新密码至少需要8个字符。' : 'Your new password must contain at least 8 characters.'}</p>
          {[
            { id: 'current', label: zh ? '当前密码' : 'Current password', value: current, set: setCurrent },
            { id: 'new', label: zh ? '新密码' : 'New password', value: password, set: setPassword },
            { id: 'confirm', label: zh ? '确认新密码' : 'Confirm new password', value: confirmation, set: setConfirmation },
          ].map(field => <label key={field.id} className="block text-sm font-medium text-slate-700">
            {field.label}
            <input type="password" name={`${field.id}-password`} required disabled={busy}
              autoComplete={field.id === 'current' ? 'current-password' : 'new-password'}
              minLength={field.id === 'current' ? undefined : 8} autoFocus={field.id === 'current'}
              value={field.value} onChange={event => field.set(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 focus:ring-2 focus:ring-blue-600" />
          </label>)}
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        </>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={() => { reset(); setOpen(false); }} className="rounded-lg border px-4 py-2 text-sm disabled:opacity-50">
            {saved ? (zh ? '重新登录' : 'Sign in again') : (zh ? '取消' : 'Cancel')}
          </button>
          {!saved && <button type="submit" disabled={busy} className="rounded-lg bg-blue-700 px-4 py-2 text-sm text-white disabled:opacity-50">
            {busy ? (zh ? '保存中…' : 'Saving…') : (zh ? '保存密码' : 'Save password')}
          </button>}
        </div>
      </form>
    </dialog>}
  </>;
}
