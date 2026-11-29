'use client';

import { useState } from 'react';
import { KeyRound, Loader2, ShieldCheck } from 'lucide-react';

/**
 * P9B P1-06 — admin TOTP enrolment.
 *
 * The secret is shown once, next to an `otpauth://` link the authenticator app
 * can open directly. Nothing is stored in the browser; confirming the code
 * re-issues the session cookie with the MFA claim.
 */
export function MfaSetupPanel({ enabled }: { enabled: boolean }) {
  const [secret, setSecret] = useState('');
  const [otpauthUrl, setOtpauthUrl] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(enabled);

  async function start() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/security/mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start' }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error?.message ?? 'Could not start enrolment.');
        return;
      }
      setSecret(json.secret);
      setOtpauthUrl(json.otpauthUrl);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/security/mfa', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'confirm', code }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error?.message ?? 'That code was not accepted.');
        return;
      }
      setDone(true);
      window.location.assign('/admin');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="rounded-lg border border-[#E5DFD3] bg-white p-5">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-[#164E3F]">
          <ShieldCheck className="h-4 w-4" />
          Two-factor authentication is enabled
        </div>
        <p className="mt-2 text-xs text-[#53635D]">
          Every admin sign-in now requires the 6-digit code from your authenticator app. If you
          lose the device, ask a Super Admin to reset the secret from the database and re-enrol.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-lg border border-[#E5DFD3] bg-white p-5">
      <div className="flex items-center gap-2 text-[13px] font-semibold text-[#17221E]">
        <KeyRound className="h-4 w-4 text-[#164E3F]" />
        Set up two-factor authentication
      </div>
      <p className="text-xs leading-relaxed text-[#53635D]">
        Admin accounts must use an authenticator app (Google Authenticator, 1Password, Authy…).
        Until this is done the BOS stays locked for your account.
      </p>

      {!secret ? (
        <button
          type="button"
          onClick={start}
          disabled={busy}
          className="inline-flex h-9 items-center gap-2 rounded-md bg-[#164E3F] px-4 text-xs font-semibold text-white disabled:opacity-60"
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Generate secret
        </button>
      ) : (
        <div className="space-y-4">
          <div className="rounded-md border border-[#E5DFD3] bg-[#FAF8F3] p-3">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#53635D]">
              Manual entry key
            </div>
            <div className="mt-1 break-all font-mono text-sm text-[#17221E]">{secret}</div>
            {otpauthUrl && (
              <a
                href={otpauthUrl}
                className="mt-2 inline-block text-[11px] font-semibold text-[#164E3F] underline"
              >
                Open in authenticator app
              </a>
            )}
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#53635D]">
              Code from the app
            </label>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="123456"
              className="w-40 rounded-md border border-[#E5DFD3] px-3 py-2 font-mono text-sm tracking-[0.3em] outline-none focus:border-[#164E3F]"
            />
          </div>
          <button
            type="button"
            onClick={confirm}
            disabled={busy || code.length !== 6}
            className="inline-flex h-9 items-center gap-2 rounded-md bg-[#164E3F] px-4 text-xs font-semibold text-white disabled:opacity-60"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Confirm and enable
          </button>
        </div>
      )}

      {error && <div className="text-[11px] font-medium text-[#C25E28]">{error}</div>}
    </div>
  );
}
