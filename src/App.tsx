import { Component, Suspense, lazy, useState, type ReactNode } from 'react'
import { AuthProvider, useAuth } from '@/lib/auth'
import { signIn, signOut, Role, isLocalMode, isSandboxSession, setSandboxSession, resetLocalDemoDB } from '@/lib/supabase'
import { AppBackground, TiltCard, Button, Alert, Spinner } from '@/components/ui'
import { MandatoryPasswordGate } from '@/components/ChangePasswordModal'
import {
  Store, Smartphone, Receipt, ChefHat, ShieldCheck, TrendingUp,
  RotateCcw, ArrowRight, MapPin, PackageCheck, Flame, Eye, EyeOff, Lock, HelpCircle, Sparkles,
} from 'lucide-react'

const SalesmanApp = lazy(() => import('@/apps/salesman/SalesmanApp').then((m) => ({ default: m.SalesmanApp })))
const AdminApp = lazy(() => import('@/apps/admin/AdminApp').then((m) => ({ default: m.AdminApp })))
const ProductionApp = lazy(() => import('@/apps/production/ProductionApp').then((m) => ({ default: m.ProductionApp })))
const AuditorApp = lazy(() => import('@/apps/auditor/AuditorApp').then((m) => ({ default: m.AuditorApp })))
const OwnerApp = lazy(() => import('@/apps/owner/OwnerApp').then((m) => ({ default: m.OwnerApp })))

class PortalErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean; message: string }> {
  constructor(props: { children: ReactNode }) {
    super(props)
    this.state = { hasError: false, message: '' }
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen relative flex items-center justify-center p-6">
          <AppBackground accent="stone" />
          <TiltCard className="max-w-md w-full p-6 space-y-4" intensity={2}>
            <Alert kind="error">Portal error: {this.state.message || 'Unexpected error'}</Alert>
            <Button onClick={() => window.location.reload()} className="w-full">Reload Sri Sarvam Snacks Portal</Button>
          </TiltCard>
        </div>
      )
    }
    return this.props.children
  }
}

interface PortalRole {
  id: Role
  title: string
  dept: string
  summary: string
  idHint: string
  gradient: string
}

const PORTALS: PortalRole[] = [
  {
    id: 'salesman',
    title: 'Field Sales',
    dept: 'Retail & Distributor Orders',
    summary: 'Capture shop orders on the move, check finished stock, track dispatches & customer sales.',
    idHint: 'salesman_a or salesman_a@sarvamsnacks.in',
    gradient: 'from-emerald-600 to-teal-700',
  },
  {
    id: 'admin',
    title: 'Billing & Dispatch',
    dept: 'Factory Admin Desk',
    summary: 'Verify incoming orders, check stock cover, issue GST tax invoices, dispatch & collect dues.',
    idHint: 'admin or admin@sarvamsnacks.in',
    gradient: 'from-stone-800 to-stone-950',
  },
  {
    id: 'production',
    title: 'Kitchen & Production',
    dept: 'Floor Supervisor',
    summary: 'Log raw material purchases, cook snack batches by recipe, track oil/yield loss & pack output.',
    idHint: 'production or production@sarvamsnacks.in',
    gradient: 'from-amber-600 to-orange-700',
  },
  {
    id: 'auditor',
    title: 'Accounts & Audit',
    dept: 'Chartered Accountant (Read-Only)',
    summary: 'Review monthly sales, GSTR-1 outward tax, stock ledger integrity, ageing & audit trail.',
    idHint: 'auditor or auditor@sarvamsnacks.in',
    gradient: 'from-slate-700 to-indigo-900',
  },
  {
    id: 'owner',
    title: 'Owner Desk',
    dept: 'Management Pulse',
    summary: 'Monitor daily orders, low-stock alerts, packet margins, loss forensics & benchmark checks.',
    idHint: 'owner or owner@sarvamsnacks.in',
    gradient: 'from-emerald-800 to-emerald-950',
  },
]

const SIGNATURE_SNACKS = [
  { name: 'Kai Murukku', sizes: '200g · 500g', price: 'Rs 50 / Rs 120', tag: 'Bestseller' },
  { name: 'Madras Mixture', sizes: '200g pouch', price: 'Rs 55', tag: 'Crisp' },
  { name: 'Nendran Banana Chips', sizes: '200g pouch', price: 'Rs 70', tag: 'Fresh Fry' },
  { name: 'Ghee Mysore Pak', sizes: '250g box', price: 'Rs 140', tag: 'Pure Ghee' },
]

function portalIcon(role: Role, cls = 'w-4 h-4') {
  switch (role) {
    case 'salesman': return <Smartphone className={cls} />
    case 'admin': return <Receipt className={cls} />
    case 'production': return <ChefHat className={cls} />
    case 'auditor': return <ShieldCheck className={cls} />
    case 'owner': return <TrendingUp className={cls} />
  }
}

function Login() {
  const [selectedRole, setSelectedRole] = useState<Role>('owner')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const activePortal = PORTALS.find((p) => p.id === selectedRole) ?? PORTALS[0]

  const selectPortal = (p: PortalRole) => {
    setSelectedRole(p.id)
    setError(null)
  }

  const doLogin = async (idInput: string, pw: string, expectedRole: Role = selectedRole, sandbox = false) => {
    setError(null)
    setInfo(null)
    setBusy(true)
    try {
      setSandboxSession(sandbox)
      await signIn(idInput, pw, expectedRole)
      window.location.reload()
    } catch (e) {
      if (!sandbox) setSandboxSession(false)
      setError(e instanceof Error ? e.message : 'Sign in failed')
    } finally {
      setBusy(false)
    }
  }

  const enterSandbox = (acc: (typeof SANDBOX_ACCOUNTS)[number]) => {
    setSelectedRole(acc.role)
    setIdentifier(acc.username)
    setPassword(acc.password)
    doLogin(acc.username, acc.password, acc.role, true)
  }

  return (
    <div className="min-h-screen relative flex items-center justify-center p-4 lg:p-8">
      <AppBackground accent="amber" />
      <div className="w-full max-w-6xl grid lg:grid-cols-12 gap-8 items-center">
        {/* Left Shop Brand & Kitchen-to-Counter Showcase */}
        <div className="lg:col-span-6 space-y-6 animate-fade-up">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/85 backdrop-blur border border-amber-200 shadow-sm text-xs font-semibold text-amber-900">
            <MapPin className="w-3.5 h-3.5 text-amber-600" />
            Tiruchirappalli, Tamil Nadu · GSTIN 33AABCS1429B1ZX
          </div>

          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-600 via-orange-600 to-emerald-800 shadow-[0_14px_34px_-8px_rgba(217,119,6,0.55)] flex items-center justify-center shrink-0">
              <Store className="w-8 h-8 text-white" />
            </div>
            <div>
              <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-stone-900">
                Sri Sarvam Snacks
              </h1>
              <p className="text-sm text-stone-600 mt-0.5">
                Traditional South Indian Snacks · Kitchen-to-Counter Operations Portal
              </p>
            </div>
          </div>

          <TiltCard className="p-5" intensity={5}>
            <div className="flex items-center justify-between mb-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-amber-700">Daily Fresh Catalog</p>
                <h2 className="text-base font-bold text-stone-900">Packaged Snacks &amp; Sweets Lineup</h2>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-800">
                5% GST · HSN 21069099
              </span>
            </div>
            <div className="grid sm:grid-cols-2 gap-2.5">
              {SIGNATURE_SNACKS.map((item) => (
                <div
                  key={item.name}
                  className="rounded-xl border border-stone-200/80 bg-stone-50/70 px-3 py-2.5 flex items-center justify-between gap-2"
                >
                  <div>
                    <p className="font-bold text-xs text-stone-900">{item.name}</p>
                    <p className="text-[11px] text-stone-500">{item.sizes}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold text-xs text-emerald-800 tabular-nums">{item.price}</p>
                    <span className="text-[10px] font-semibold text-amber-700">{item.tag}</span>
                  </div>
                </div>
              ))}
            </div>
          </TiltCard>

          <div className="grid sm:grid-cols-2 gap-3.5">
            <TiltCard className="p-4" intensity={6}>
              <div className="flex items-center gap-2.5 mb-1.5">
                <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center">
                  <Flame className="w-4 h-4" />
                </div>
                <p className="font-bold text-sm text-stone-900">Raw Godown to Kitchen</p>
              </div>
              <p className="text-xs text-stone-500">
                Flour, Besan, Nendran Banana, Cow Ghee &amp; Oil tracked per batch with live yield &amp; wastage check.
              </p>
            </TiltCard>
            <TiltCard className="p-4" intensity={6}>
              <div className="flex items-center gap-2.5 mb-1.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
                  <PackageCheck className="w-4 h-4" />
                </div>
                <p className="font-bold text-sm text-stone-900">Retail &amp; Wholesale Dispatch</p>
              </div>
              <p className="text-xs text-stone-500">
                Serving retailers across Trichy &amp; Madurai (CGST+SGST) and distributors in Bengaluru (IGST).
              </p>
            </TiltCard>
          </div>
        </div>

        {/* Right Role-Specific Portal & Real Authentication */}
        <div className="lg:col-span-6 space-y-4">
          <div className="glass-panel rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-stone-600">Select Your Department Portal</p>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800">
                <Lock className="w-3 h-3" /> Role-verified sign-in
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {PORTALS.map((p) => {
                const active = p.id === selectedRole
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => selectPortal(p)}
                    className={`group text-left p-2.5 rounded-xl border transition-all duration-150 ${
                      active
                        ? 'bg-stone-900 text-white border-stone-900 shadow-lg -translate-y-0.5'
                        : 'bg-white/90 text-stone-800 border-stone-200 hover:border-amber-400 hover:-translate-y-0.5'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <div className={`w-7 h-7 rounded-lg bg-gradient-to-br ${p.gradient} text-white flex items-center justify-center shrink-0 shadow-sm`}>
                        {portalIcon(p.id, 'w-3.5 h-3.5')}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">{p.title}</p>
                        <p className={`text-[10px] truncate ${active ? 'text-stone-300' : 'text-stone-500'}`}>{p.dept}</p>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          <TiltCard className="p-6 space-y-4" intensity={3}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className={`w-11 h-11 rounded-xl bg-gradient-to-br ${activePortal.gradient} text-white flex items-center justify-center shadow-md shrink-0`}>
                  {portalIcon(activePortal.id, 'w-5 h-5')}
                </div>
                <div>
                  <h2 className="text-lg font-bold text-stone-900">{activePortal.title} Sign In</h2>
                  <p className="text-xs text-stone-500">{activePortal.summary}</p>
                </div>
              </div>
            </div>

            {error && <Alert kind="error">{error}</Alert>}
            {info && <Alert kind="success">{info}</Alert>}

            <form
              onSubmit={(e) => {
                e.preventDefault()
                doLogin(identifier, password)
              }}
              className="space-y-3.5"
            >
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">
                  Staff ID or Shop Email
                </label>
                <input
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  autoComplete="username"
                  required
                  className="w-full border border-stone-300/90 bg-white/95 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  placeholder={`e.g. ${activePortal.idHint}`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                    className="w-full border border-stone-300/90 bg-white/95 rounded-xl px-3.5 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    placeholder="Enter your password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute right-3 top-2.5 text-stone-400 hover:text-stone-700"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <Button type="submit" disabled={busy} className="w-full py-2.5 inline-flex items-center justify-center gap-2">
                {busy ? 'Verifying credentials...' : <>Enter {activePortal.title} Portal <ArrowRight className="w-4 h-4" /></>}
              </Button>
            </form>

            <div className="pt-2 border-t border-stone-200/70 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500">
              <button
                type="button"
                onClick={() => setShowHelp((s) => !s)}
                className="inline-flex items-center gap-1 text-stone-600 hover:text-stone-900 font-medium"
              >
                <HelpCircle className="w-3.5 h-3.5" /> Forgot password or new staff?
              </button>
              {isLocalMode && (
                <button
                  type="button"
                  onClick={() => {
                    resetLocalDemoDB()
                    setError(null)
                    setInfo('Local ledger reset to opening stock.')
                  }}
                  className="inline-flex items-center gap-1 text-stone-500 hover:text-stone-800 font-medium"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset local data
                </button>
              )}
            </div>

            {showHelp && (
              <div className="rounded-xl bg-stone-50 border border-stone-200 p-3 text-xs text-stone-600 space-y-1">
                <p className="font-semibold text-stone-800">How Sri Sarvam Snacks Staff Credentials Work</p>
                <p>
                  Self-registration is disabled to protect shop billing and GST ledgers. The Owner or Factory Admin issues
                  your Staff ID &amp; one-time temporary password from <b>Staff &amp; Access</b> inside their portal.
                </p>
              </div>
            )}
          </TiltCard>

          <div className="glass-panel rounded-2xl p-4 border border-emerald-200/90 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-700" />
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-900">
                  Jury &amp; Evaluator Instant Access
                </p>
              </div>
              <span className="text-[11px] font-medium text-stone-500">
                1-click portal tour · Browser sandbox (live DB safe)
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {SANDBOX_ACCOUNTS.map((acc) => (
                <button
                  key={acc.username}
                  type="button"
                  disabled={busy}
                  onClick={() => enterSandbox(acc)}
                  className="text-left px-3 py-2 rounded-xl border border-emerald-200 bg-white/95 hover:bg-emerald-50 hover:border-emerald-400 transition-all"
                >
                  <p className="text-xs font-bold text-stone-900 truncate">{acc.label}</p>
                  <p className="text-[10px] font-semibold text-emerald-700 truncate">Click to explore →</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

const SANDBOX_ACCOUNTS: { label: string; username: string; password: string; role: Role }[] = [
  { label: 'Field Sales (TN)', username: 'salesman_a', password: 'Sarvam@SalesTN#26', role: 'salesman' },
  { label: 'Field Sales (KA)', username: 'salesman_b', password: 'Sarvam@SalesKA#26', role: 'salesman' },
  { label: 'Kitchen & Production', username: 'production', password: 'Sarvam@Kitchen#26', role: 'production' },
  { label: 'Billing & Dispatch', username: 'admin', password: 'Sarvam@Admin#26', role: 'admin' },
  { label: 'Accounts & Audit', username: 'auditor', password: 'Sarvam@Audit#26', role: 'auditor' },
  { label: 'Owner Desk', username: 'owner', password: 'Sarvam@Owner#26', role: 'owner' },
]

function Shell() {
  const { user, loading } = useAuth()
  if (loading) return <div className="min-h-screen relative flex items-center justify-center"><AppBackground accent="amber" /><Spinner /></div>
  if (!user) return <Login />
  if (user.must_change_password) return <MandatoryPasswordGate user={user} />
  return <RoleShell />
}

function SandboxTourBar({ currentUsername }: { currentUsername: string }) {
  const [busy, setBusy] = useState(false)
  const switchTo = async (acc: (typeof SANDBOX_ACCOUNTS)[number]) => {
    setBusy(true)
    try {
      setSandboxSession(true)
      await signIn(acc.username, acc.password, acc.role)
      window.location.reload()
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="bg-stone-950 text-stone-200 px-4 py-2 text-xs border-b border-stone-800 print:hidden">
      <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
          <Sparkles className="w-3.5 h-3.5" /> Jury Sandbox · Switch Department:
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {SANDBOX_ACCOUNTS.map((acc) => {
            const active = acc.username === currentUsername
            return (
              <button
                key={acc.username}
                type="button"
                disabled={busy || active}
                onClick={() => switchTo(acc)}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-colors ${
                  active
                    ? 'bg-emerald-600 text-white'
                    : 'bg-stone-800 text-stone-300 hover:bg-stone-700 hover:text-white'
                }`}
              >
                {acc.label}
              </button>
            )
          })}
          <button
            type="button"
            disabled={busy}
            onClick={() => signOut().then(() => window.location.reload())}
            className="ml-1 px-2.5 py-1 rounded-lg bg-stone-800/80 border border-stone-700 text-amber-300 hover:bg-stone-700 font-semibold"
          >
            Exit Tour
          </button>
        </div>
      </div>
    </div>
  )
}

function RoleShell() {
  const { user } = useAuth()
  if (!user) return null
  let app = null
  switch (user.role) {
    case 'salesman': app = <SalesmanApp />; break
    case 'admin': app = <AdminApp />; break
    case 'production': app = <ProductionApp />; break
    case 'auditor': app = <AuditorApp />; break
    case 'owner': app = <OwnerApp />; break
  }
  return (
    <PortalErrorBoundary>
      {isSandboxSession() && <SandboxTourBar currentUsername={user.username} />}
      <Suspense fallback={<div className="min-h-screen relative flex items-center justify-center"><AppBackground accent="amber" /><Spinner /></div>}>
        {app}
      </Suspense>
    </PortalErrorBoundary>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  )
}
