import React, { useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import { changeOwnPassword } from '../lib/api';

const MIN_LENGTH = 8;

interface ChangePasswordFormProps {
  currentLang: string;
  /** Forced: the account holds a temporary password and cannot continue without changing it. */
  forced?: boolean;
  email?: string;
  onChanged: () => void;
  onCancel: () => void;
}

// Used both for the forced first-sign-in change and the voluntary
// "Change password" action. On success every session of the account is
// revoked by the server, so the caller signs the person out.
export const ChangePasswordForm: React.FC<ChangePasswordFormProps> = ({ currentLang, forced, email, onChanged, onCancel }) => {
  const zh = currentLang === 'zh';
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (next.trim().length < MIN_LENGTH) return setError(zh ? `新密码至少需要 ${MIN_LENGTH} 个字符。` : `Use a new password of at least ${MIN_LENGTH} characters.`);
    if (next !== confirm) return setError(zh ? '确认密码与新密码不一致。' : 'New password and confirmation do not match.');
    if (next === current) return setError(zh ? '新密码不能与当前密码相同。' : 'Choose a password different from the current one.');
    setBusy(true);
    try {
      await changeOwnPassword(current, next);
      onChanged();
    } catch (changeError) {
      setError(changeError instanceof Error ? changeError.message : (zh ? '密码未更改。' : 'Password was not changed.'));
    } finally { setBusy(false); }
  };

  const field = (id: string, label: string, value: string, set: (v: string) => void, autoComplete: string) => (
    <div>
      <label htmlFor={id} className="block text-xs font-bold text-slate-600 mb-1">{label}</label>
      <input id={id} type="password" required autoComplete={autoComplete} value={value} maxLength={256}
        onChange={e => set(e.target.value)}
        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200" />
    </div>
  );

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/70 p-4">
      <form onSubmit={submit} className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl" aria-labelledby="change-password-title">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-blue-600" />
            <h2 id="change-password-title" className="text-base font-bold text-slate-900">
              {forced ? (zh ? '请设置您自己的密码' : 'Set your own password') : (zh ? '更改密码' : 'Change password')}
            </h2>
          </div>
          <button type="button" onClick={onCancel} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={zh ? '关闭' : 'Close'}>
            <X className="h-5 w-5" />
          </button>
        </div>
        {forced && (
          <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
            {zh ? '为了账号安全，请先设置新密码才能继续。请在“当前密码”中输入您刚才登入所用的密码。' : 'For account security, choose a new password before you continue. Enter the password you just signed in with as the current password.'}
            {email && <span className="mt-1 block font-mono">{email}</span>}
          </p>
        )}
        {field('cp-current', zh ? '当前密码' : 'Current password', current, setCurrent, 'current-password')}
        {field('cp-new', zh ? `新密码（至少 ${MIN_LENGTH} 个字符）` : `New password (at least ${MIN_LENGTH} characters)`, next, setNext, 'new-password')}
        {field('cp-confirm', zh ? '确认新密码' : 'Confirm new password', confirm, setConfirm, 'new-password')}
        {error && <p role="alert" className="text-xs font-semibold text-rose-600">{error}</p>}
        <p className="text-[11px] text-slate-500">{zh ? '更改后需要重新登入。' : 'You will need to sign in again afterwards.'}</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50">
            {forced ? (zh ? '退出' : 'Sign out') : (zh ? '取消' : 'Cancel')}
          </button>
          <button type="submit" disabled={busy} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-60">
            {busy ? (zh ? '保存中…' : 'Saving…') : (zh ? '更改密码' : 'Change password')}
          </button>
        </div>
      </form>
    </div>
  );
};
