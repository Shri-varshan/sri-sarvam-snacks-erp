import { useCallback, useEffect, useState } from 'react'
import { supabase, rpc, type AppUser, type Role } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { dateStr } from '@/lib/format'
import { TiltCard, Card, CardHeader, Button, Badge, Alert, Spinner } from '@/components/ui'
import { UserPlus, KeyRound, Copy, Check, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react'

interface CredentialSlip {
  fullName: string
  username: string
  email: string
  role: Role
  tempPassword: string
  kind: 'created' | 'reset'
}

const ROLE_LABELS: Record<Role, string> = {
  salesman: 'Field Sales',
  production: 'Kitchen & Production',
  admin: 'Billing & Dispatch (Admin)',
  auditor: 'Accounts & Audit (Read-Only)',
  owner: 'Owner Desk',
}

function generateTempPassword(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const nums = '23456789'
  const symbols = '@#$!'
  const bytes = new Uint32Array(8)
  crypto.getRandomValues(bytes)
  const pick = (pool: string, n: number) => pool[n % pool.length]
  return (
    'Sarvam' +
    pick(symbols, bytes[0]) +
    pick(letters, bytes[1]) +
    pick(letters, bytes[2]) +
    pick(letters, bytes[3]) +
    pick(nums, bytes[4]) +
    pick(nums, bytes[5]) +
    pick(symbols, bytes[6]) +
    pick(nums, bytes[7])
  )
}

export function StaffManagement() {
  const { user: currentUser } = useAuth()
  const [staff, setStaff] = useState<AppUser[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [slip, setSlip] = useState<CredentialSlip | null>(null)
  const [copied, setCopied] = useState(false)

  // New staff form
  const [fullName, setFullName] = useState('')
  const [role, setRole] = useState<Role>('salesman')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [emailEdited, setEmailEdited] = useState(false)
  const [tempPw, setTempPw] = useState(() => generateTempPassword())

  const isOwner = currentUser?.role === 'owner'
  const allowedRoles: Role[] = isOwner
    ? ['salesman', 'production', 'auditor', 'admin', 'owner']
    : ['salesman', 'production', 'auditor']

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('app_users')
      .select('id, username, full_name, role, email, active, must_change_password, created_at')
      .order('role')
      .order('username')
    if (error) setErr(error.message)
    setStaff((data ?? []) as AppUser[])
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const handleUsernameChange = (val: string) => {
    const clean = val.toLowerCase().replace(/[^a-z0-9_]/g, '')
    setUsername(clean)
    if (!emailEdited) {
      setEmail(clean ? `${clean}@sarvamsnacks.in` : '')
    }
  }

  const createStaff = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr(null)
    setOk(null)
    setBusy(true)
    try {
      const targetEmail = email.trim().toLowerCase() || `${username}@sarvamsnacks.in`
      await rpc('fn_create_staff', {
        p_username: username,
        p_full_name: fullName,
        p_role: role,
        p_email: targetEmail,
        p_temp_password: tempPw,
      })
      setSlip({
        fullName: fullName.trim(),
        username,
        email: targetEmail,
        role,
        tempPassword: tempPw,
        kind: 'created',
      })
      setFullName('')
      setUsername('')
      setEmail('')
      setEmailEdited(false)
      setTempPw(generateTempPassword())
      setOk('Staff account created. Share the one-time credential slip below securely.')
      await load()
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Failed to create staff account')
    } finally {
      setBusy(false)
    }
  }

  const resetPassword = async (target: AppUser) => {
    setErr(null)
    setOk(null)
    setBusy(true)
    const nextTemp = generateTempPassword()
    try {
      await rpc('fn_reset_staff_password', { p_user_id: target.id, p_temp_password: nextTemp })
      setSlip({
        fullName: target.full_name,
        username: target.username,
        email: target.email ?? `${target.username}@sarvamsnacks.in`,
        role: target.role,
        tempPassword: nextTemp,
        kind: 'reset',
      })
      setOk(`Temporary password issued for ${target.username}.`)
      await load()
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Failed to reset password')
    } finally {
      setBusy(false)
    }
  }

  const toggleActive = async (target: AppUser) => {
    const nextActive = target.active === false
    if (!nextActive && !window.confirm(`Disable login access for ${target.full_name} (${target.username})?`)) {
      return
    }
    setErr(null)
    setOk(null)
    setBusy(true)
    try {
      await rpc('fn_toggle_staff_active', { p_user_id: target.id, p_active: nextActive })
      setOk(nextActive ? `${target.username} re-enabled.` : `${target.username} disabled.`)
      await load()
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Failed to update status')
    } finally {
      setBusy(false)
    }
  }

  const copyOnboardingSlip = async () => {
    if (!slip) return
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://srisarvamsnacks.in'
    const text = [
      `Sri Sarvam Snacks — Staff Portal Login`,
      `Portal URL: ${origin}`,
      `Department Portal: ${ROLE_LABELS[slip.role]}`,
      `Name: ${slip.fullName}`,
      `Staff ID: ${slip.username}`,
      `Login Email: ${slip.email}`,
      `One-Time Temp Password: ${slip.tempPassword}`,
      `Note: You will be asked to set your own private password on first login.`,
    ].join('\n')
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  if (loading) return <Spinner />

  return (
    <div className="space-y-6">
      {err && <Alert kind="error">{err}</Alert>}
      {ok && <Alert kind="success">{ok}</Alert>}

      {slip && (
        <TiltCard className="p-5 border-2 border-emerald-500 bg-emerald-50/70 space-y-3" intensity={2}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                {slip.kind === 'created' ? 'One-Time New Staff Credential Slip' : 'One-Time Password Reset Slip'}
              </p>
              <h3 className="text-base font-bold text-stone-900">
                {slip.fullName} · {ROLE_LABELS[slip.role]}
              </h3>
              <p className="text-xs text-stone-600">
                Save or hand over now — this temporary password is only hashed on the server and cannot be viewed again.
              </p>
            </div>
            <div className="flex gap-2">
              <Button type="button" onClick={copyOnboardingSlip}>
                {copied ? <><Check className="w-4 h-4 mr-1 inline" /> Copied</> : <><Copy className="w-4 h-4 mr-1 inline" /> Copy Onboarding Message</>}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setSlip(null)}>
                Dismiss
              </Button>
            </div>
          </div>
          <div className="grid sm:grid-cols-3 gap-3 bg-white rounded-xl border border-emerald-200 p-3 text-xs">
            <div>
              <p className="text-stone-500">Staff ID</p>
              <p className="font-mono font-bold text-stone-900">{slip.username}</p>
            </div>
            <div>
              <p className="text-stone-500">Login Email</p>
              <p className="font-mono font-semibold text-stone-900 truncate">{slip.email}</p>
            </div>
            <div>
              <p className="text-stone-500">Temporary Password</p>
              <p className="font-mono font-bold text-emerald-800 select-all">{slip.tempPassword}</p>
            </div>
          </div>
        </TiltCard>
      )}

      <div className="grid lg:grid-cols-12 gap-6">
        <TiltCard className="lg:col-span-5 p-5 space-y-4" intensity={2}>
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-stone-900 text-white flex items-center justify-center">
              <UserPlus className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-stone-900">Issue New Staff ID &amp; Password</h3>
              <p className="text-xs text-stone-500">Staff change their temporary password on first sign-in.</p>
            </div>
          </div>
          <form onSubmit={createStaff} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-stone-600 mb-1">Full Name</label>
              <input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                className="w-full border border-stone-300 rounded-xl px-3 py-2 text-sm bg-white"
                placeholder="e.g. Karthik (Coimbatore Sales)"
              />
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Department Role</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as Role)}
                  className="w-full border border-stone-300 rounded-xl px-3 py-2 text-sm bg-white"
                >
                  {allowedRoles.map((r) => (
                    <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Staff ID</label>
                <input
                  value={username}
                  onChange={(e) => handleUsernameChange(e.target.value)}
                  required
                  className="w-full border border-stone-300 rounded-xl px-3 py-2 text-sm font-mono bg-white"
                  placeholder="e.g. karthik_cbe"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-600 mb-1">Login Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => {
                  setEmailEdited(true)
                  setEmail(e.target.value)
                }}
                required
                className="w-full border border-stone-300 rounded-xl px-3 py-2 text-sm font-mono bg-white"
                placeholder="karthik_cbe@sarvamsnacks.in"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-stone-600">One-Time Temporary Password</label>
                <button
                  type="button"
                  onClick={() => setTempPw(generateTempPassword())}
                  className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" /> Regenerate
                </button>
              </div>
              <input
                value={tempPw}
                onChange={(e) => setTempPw(e.target.value)}
                required
                minLength={8}
                className="w-full border border-stone-300 rounded-xl px-3 py-2 text-sm font-mono bg-white"
              />
            </div>
            <Button type="submit" disabled={busy} className="w-full">
              {busy ? 'Provisioning...' : 'Create Account & Generate Slip'}
            </Button>
          </form>
        </TiltCard>

        <Card className="lg:col-span-7 overflow-hidden">
          <CardHeader
            title={`Shop Staff Directory (${staff.length})`}
            subtitle="Passwords are one-way encrypted; use Reset Password to issue a temporary replacement."
          />
          <div className="divide-y divide-stone-100">
            {staff.map((u) => {
              const isSelf = u.id === currentUser?.id
              const canManage = isOwner || !['owner', 'admin'].includes(u.role)
              return (
                <div key={u.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold text-sm text-stone-900">{u.full_name}</p>
                      <Badge
                        status={u.role === 'owner' ? 'ok' : u.role === 'admin' ? 'issued' : 'approved'}
                        label={ROLE_LABELS[u.role]}
                      />
                      {u.active === false ? (
                        <Badge status="fail" label="Disabled" />
                      ) : u.must_change_password ? (
                        <Badge status="warn" label="Temp Password Pending" />
                      ) : (
                        <Badge status="ok" label="Active" />
                      )}
                    </div>
                    <p className="text-xs text-stone-500 font-mono mt-0.5 truncate">
                      ID: {u.username} · {u.email ?? `${u.username}@sarvamsnacks.in`}
                      {u.created_at ? ` · Added ${dateStr(u.created_at)}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy || !canManage}
                      onClick={() => resetPassword(u)}
                      className="text-xs px-2.5 py-1.5"
                    >
                      <KeyRound className="w-3.5 h-3.5 mr-1 inline" /> Reset Password
                    </Button>
                    {!isSelf && (
                      <Button
                        type="button"
                        variant={u.active === false ? 'secondary' : 'danger'}
                        disabled={busy || !canManage}
                        onClick={() => toggleActive(u)}
                        className="text-xs px-2.5 py-1.5"
                      >
                        {u.active === false ? (
                          <><ShieldCheck className="w-3.5 h-3.5 mr-1 inline" /> Enable</>
                        ) : (
                          <><ShieldAlert className="w-3.5 h-3.5 mr-1 inline" /> Disable</>
                        )}
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </Card>
      </div>
    </div>
  )
}
