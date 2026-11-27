import { ReactNode, useRef, useState } from 'react'
import { Check, XCircle } from 'lucide-react'

export function AppBackground({ accent = 'emerald' }: { accent?: 'emerald' | 'amber' | 'slate' | 'stone' }) {
  const orbColors = {
    emerald: ['bg-emerald-300/30', 'bg-teal-200/35', 'bg-amber-200/25'],
    amber: ['bg-amber-300/30', 'bg-orange-200/30', 'bg-emerald-200/20'],
    slate: ['bg-sky-300/25', 'bg-indigo-200/25', 'bg-emerald-200/20'],
    stone: ['bg-emerald-200/25', 'bg-stone-300/30', 'bg-amber-200/20'],
  }[accent]

  return (
    <div aria-hidden="true" className="fixed inset-0 -z-10 overflow-hidden pointer-events-none print:hidden">
      <div className="absolute inset-0 bg-gradient-to-br from-stone-50 via-white to-stone-100" />
      <div className="absolute inset-0 bg-grid-pattern opacity-80" />
      <div className={`ambient-orb absolute -top-28 -left-24 w-96 h-96 rounded-full blur-3xl animate-float-slow ${orbColors[0]}`} />
      <div className={`ambient-orb absolute top-1/3 -right-24 w-[28rem] h-[28rem] rounded-full blur-3xl animate-float-reverse ${orbColors[1]}`} />
      <div className={`ambient-orb absolute -bottom-24 left-1/3 w-80 h-80 rounded-full blur-3xl animate-float-slow ${orbColors[2]}`} />
    </div>
  )
}

export function TiltCard({
  children,
  className = '',
  intensity = 6,
}: {
  children: ReactNode
  className?: string
  intensity?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [transform, setTransform] = useState('')
  const [glare, setGlare] = useState<{ x: number; y: number; active: boolean }>({ x: 50, y: 50, active: false })

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!ref.current || window.matchMedia('(pointer: coarse)').matches) return
    const rect = ref.current.getBoundingClientRect()
    const px = (e.clientX - rect.left) / rect.width
    const py = (e.clientY - rect.top) / rect.height
    const rx = (0.5 - py) * intensity
    const ry = (px - 0.5) * intensity
    setTransform(`perspective(1000px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) translateY(-2px)`)
    setGlare({ x: px * 100, y: py * 100, active: true })
  }

  const handleLeave = () => {
    setTransform('')
    setGlare((g) => ({ ...g, active: false }))
  }

  return (
    <div
      ref={ref}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      style={{ transform: transform || undefined }}
      className={`relative overflow-hidden rounded-2xl bg-white/85 backdrop-blur-xl border border-stone-200/80 shadow-[0_8px_30px_-12px_rgba(15,23,42,0.12),0_1px_2px_rgba(15,23,42,0.04)] card-3d card-3d-hover ${className}`}
    >
      {glare.active && (
        <div
          className="pointer-events-none absolute inset-0 opacity-40 transition-opacity duration-200 print:hidden"
          style={{
            background: `radial-gradient(circle 220px at ${glare.x}% ${glare.y}%, rgba(255,255,255,0.85), transparent 70%)`,
          }}
        />
      )}
      <div className="relative z-10">{children}</div>
    </div>
  )
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-2xl bg-white/85 backdrop-blur-xl border border-stone-200/80 shadow-[0_8px_28px_-12px_rgba(15,23,42,0.1),0_1px_2px_rgba(15,23,42,0.04)] transition-all duration-200 hover:shadow-[0_14px_34px_-14px_rgba(15,23,42,0.14)] animate-fade-up print:shadow-none print:bg-white ${className}`}
    >
      {children}
    </div>
  )
}

export function CardHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-stone-200/70">
      <div>
        <h3 className="font-semibold text-stone-900 tracking-tight">{title}</h3>
        {subtitle && <p className="text-xs text-stone-500 mt-0.5">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}

const badgeStyles: Record<string, { box: string; dot: string }> = {
  submitted: { box: 'bg-sky-50 text-sky-700 border-sky-200', dot: 'bg-sky-500' },
  approved: { box: 'bg-amber-50 text-amber-800 border-amber-200', dot: 'bg-amber-500' },
  invoiced: { box: 'bg-violet-50 text-violet-700 border-violet-200', dot: 'bg-violet-500' },
  dispatched: { box: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
  rejected: { box: 'bg-red-50 text-red-700 border-red-200', dot: 'bg-red-500' },
  issued: { box: 'bg-violet-50 text-violet-700 border-violet-200', dot: 'bg-violet-500' },
  cancelled: { box: 'bg-red-50 text-red-700 border-red-200', dot: 'bg-red-500' },
  ok: { box: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
  warn: { box: 'bg-amber-50 text-amber-800 border-amber-200', dot: 'bg-amber-500' },
  fail: { box: 'bg-red-50 text-red-700 border-red-200', dot: 'bg-red-500' },
}

export function Badge({ status, label }: { status: string; label?: string }) {
  const st = badgeStyles[status] ?? { box: 'bg-stone-100 text-stone-700 border-stone-200', dot: 'bg-stone-400' }
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-xs font-semibold ${st.box}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
      {label ?? status.charAt(0).toUpperCase() + status.slice(1)}
    </span>
  )
}

export function Button({
  children,
  onClick,
  variant = 'primary',
  disabled,
  type = 'button',
  className = '',
}: {
  children: ReactNode
  onClick?: () => void
  variant?: 'primary' | 'secondary' | 'danger' | 'success'
  disabled?: boolean
  type?: 'button' | 'submit'
  className?: string
}) {
  const variants = {
    primary: 'bg-gradient-to-b from-emerald-600 to-emerald-700 text-white shadow-[0_4px_14px_-4px_rgba(5,150,105,0.55),inset_0_1px_0_rgba(255,255,255,0.2)] hover:from-emerald-500 hover:to-emerald-700',
    secondary: 'bg-white/90 text-stone-700 border border-stone-300/90 shadow-sm hover:bg-stone-50 hover:border-stone-400',
    danger: 'bg-gradient-to-b from-red-500 to-red-600 text-white shadow-[0_4px_14px_-4px_rgba(220,38,38,0.5)] hover:from-red-500 hover:to-red-700',
    success: 'bg-gradient-to-b from-emerald-500 to-emerald-600 text-white shadow-[0_4px_14px_-4px_rgba(16,185,129,0.5)] hover:from-emerald-400 hover:to-emerald-600',
  }
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all duration-150 active:translate-y-0.5 disabled:opacity-50 disabled:cursor-not-allowed disabled:active:translate-y-0 ${variants[variant]} ${className}`}
    >
      {children}
    </button>
  )
}

export function Alert({ kind, children }: { kind: 'error' | 'success' | 'info' | 'warn'; children: ReactNode }) {
  const styles = {
    error: 'bg-red-50/90 border-red-200 border-l-4 border-l-red-500 text-red-900',
    success: 'bg-emerald-50/90 border-emerald-200 border-l-4 border-l-emerald-500 text-emerald-900',
    info: 'bg-sky-50/90 border-sky-200 border-l-4 border-l-sky-500 text-sky-900',
    warn: 'bg-amber-50/90 border-amber-200 border-l-4 border-l-amber-500 text-amber-950',
  }
  return <div role={kind === 'error' ? 'alert' : 'status'} className={`rounded-xl border px-4 py-3 text-sm shadow-sm animate-fade-up ${styles[kind]}`}>{children}</div>
}

export function Stat({
  label,
  value,
  sub,
  icon,
  onClick,
}: {
  label: string
  value: string
  sub?: string
  icon?: ReactNode
  onClick?: () => void
}) {
  return (
    <TiltCard className={`p-4 ${onClick ? 'cursor-pointer hover:border-emerald-400' : ''}`}>
      <div onClick={onClick} className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs text-stone-500 font-semibold uppercase tracking-wider">{label}</p>
          <p className="text-2xl font-bold text-stone-900 mt-1.5 tabular-nums tracking-tight">{value}</p>
          {sub && <p className="text-xs text-stone-500 mt-1">{sub}</p>}
        </div>
        {icon && (
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            {icon}
          </div>
        )}
      </div>
    </TiltCard>
  )
}

export function OrderStepper({ status }: { status: string }) {
  if (status === 'rejected') {
    return (
      <div className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1">
        <XCircle className="w-3.5 h-3.5" /> Rejected
      </div>
    )
  }
  const steps = ['submitted', 'approved', 'invoiced', 'dispatched']
  const labels = ['Ordered', 'Verified', 'Invoiced', 'Dispatched']
  const curIdx = Math.max(0, steps.indexOf(status))
  return (
    <div className="flex items-center gap-1.5 w-full">
      {steps.map((s, idx) => {
        const done = idx <= curIdx
        const active = idx === curIdx
        return (
          <div key={s} className="flex items-center flex-1 last:flex-initial">
            <div className="flex items-center gap-1">
              <div
                className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold transition-colors ${
                  done
                    ? active
                      ? 'bg-emerald-600 text-white ring-4 ring-emerald-100'
                      : 'bg-emerald-600 text-white'
                    : 'bg-stone-200 text-stone-500'
                }`}
              >
                {done ? <Check className="w-3 h-3" /> : idx + 1}
              </div>
              <span className={`text-[11px] font-medium hidden sm:inline ${done ? 'text-stone-800' : 'text-stone-400'}`}>
                {labels[idx]}
              </span>
            </div>
            {idx < steps.length - 1 && (
              <div className={`h-0.5 flex-1 mx-1.5 rounded-full transition-colors ${idx < curIdx ? 'bg-emerald-500' : 'bg-stone-200'}`} />
            )}
          </div>
        )
      })}
    </div>
  )
}

export function ProgressMeter({
  value,
  max,
  tone = 'emerald',
}: {
  value: number
  max: number
  tone?: 'emerald' | 'amber' | 'red' | 'sky'
}) {
  const pct = max <= 0 ? 0 : Math.min(100, Math.max(0, (value / max) * 100))
  const bar = {
    emerald: 'bg-gradient-to-r from-emerald-500 to-teal-500',
    amber: 'bg-gradient-to-r from-amber-400 to-orange-500',
    red: 'bg-gradient-to-r from-red-500 to-rose-600',
    sky: 'bg-gradient-to-r from-sky-500 to-indigo-500',
  }[tone]
  return (
    <div className="w-full h-2 rounded-full bg-stone-200/80 overflow-hidden">
      <div className={`h-full rounded-full transition-all duration-500 ${bar}`} style={{ width: `${pct}%` }} />
    </div>
  )
}

export function Spinner() {
  return (
    <div className="flex flex-col items-center justify-center py-14 gap-3">
      <div className="w-8 h-8 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin" />
      <p className="text-xs font-medium text-stone-400">Loading workspace...</p>
    </div>
  )
}

export function Empty({ text }: { text: string }) {
  return (
    <div className="py-12 px-4 text-center text-sm text-stone-500 border border-dashed border-stone-200 rounded-xl m-4 bg-stone-50/50">
      {text}
    </div>
  )
}
