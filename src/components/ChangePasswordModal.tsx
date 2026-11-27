import { useEffect, useState } from 'react'
import { changeMyPassword, signOut, type AppUser } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { TiltCard, Button, Alert, AppBackground } from '@/components/ui'
import { KeyRound, Eye, EyeOff, Lock, LogOut, CheckCircle2 } from 'lucide-react'

function PasswordForm({
  mandatory,
  user,
  onDone,
  onCancel,
}: {
  mandatory?: boolean
  user: AppUser
  onDone: () => void
  onCancel?: () => void
}) {
  const { refresh } = useAuth()
  const [pw, setPw] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [ok, setOk] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr(null)
    if (pw.length < 8) {
      setErr('Choose a password with at least 8 characters.')
      return
    }
    if (pw !== confirm) {
      setErr('Passwords do not match.')
      return
    }
    setBusy(true)
    try {
      await changeMyPassword(pw)
      await refresh()
      setOk(true)
      setTimeout(() => onDone(), 700)
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Failed to update password')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3.5">
      {err && <Alert kind="error">{err}</Alert>}
      {ok && (
        <Alert kind="success">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" /> Password updated. Entering your portal...
          </span>
        </Alert>
      )}
      <div className="rounded-xl bg-stone-50 border border-stone-200 px-3 py-2 text-xs text-stone-600">
        Signed in as <b className="text-stone-900">{user.full_name}</b> (<span className="font-mono">{user.username}</span>)
      </div>
      <div>
        <label className="block text-xs font-semibold text-stone-600 mb-1">
          {mandatory ? 'Create Your Private Password (min 8 chars)' : 'New Password (min 8 chars)'}
        </label>
        <div className="relative">
          <input
            type={show ? 'text' : 'password'}
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            className="w-full border border-stone-300 rounded-xl px-3 py-2 pr-10 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            placeholder="Use letters, numbers & a symbol"
          />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            className="absolute right-2.5 top-2.5 text-stone-400 hover:text-stone-700"
            aria-label={show ? 'Hide password' : 'Show password'}
          >
            {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
      </div>
      <div>
        <label className="block text-xs font-semibold text-stone-600 mb-1">Confirm New Password</label>
        <input
          type={show ? 'text' : 'password'}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className="w-full border border-stone-300 rounded-xl px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
          placeholder="Re-enter new password"
        />
      </div>
      <div className="flex gap-2 pt-1">
        <Button type="submit" disabled={busy || ok} className="flex-1">
          {busy ? 'Saving...' : 'Save Private Password'}
        </Button>
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}

export function MandatoryPasswordGate({ user }: { user: AppUser }) {
  return (
    <div className="min-h-screen relative flex items-center justify-center p-4">
      <AppBackground accent="amber" />
      <TiltCard className="w-full max-w-md p-6 space-y-4" intensity={3}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-stone-900">Set Your Private Password</h2>
              <p className="text-xs text-stone-500">
                Your temporary password must be replaced before accessing Sri Sarvam Snacks.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => signOut().then(() => window.location.reload())}
            className="text-xs text-stone-500 hover:text-stone-900 inline-flex items-center gap-1"
            title="Sign out"
          >
            <LogOut className="w-3.5 h-3.5" /> Out
          </button>
        </div>
        <PasswordForm mandatory user={user} onDone={() => window.location.reload()} />
      </TiltCard>
    </div>
  )
}

export function ChangePasswordButton({ className = '' }: { className?: string }) {
  const { user } = useAuth()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!user) return null

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Change your password"
        aria-label="Change your password"
        className={`p-2 rounded-lg transition-colors ${className || 'hover:bg-white/10'}`}
      >
        <KeyRound className="w-4 h-4" />
      </button>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="change-pw-title"
          className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 text-stone-900"
        >
          <div className="bg-white rounded-2xl shadow-xl border border-stone-200 w-full max-w-md p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center">
                <KeyRound className="w-4 h-4" />
              </div>
              <div>
                <h3 id="change-pw-title" className="font-bold text-stone-900">Change Your Password</h3>
                <p className="text-xs text-stone-500">Only you know your new password once saved.</p>
              </div>
            </div>
            <PasswordForm user={user} onDone={() => setOpen(false)} onCancel={() => setOpen(false)} />
          </div>
        </div>
      )}
    </>
  )
}
