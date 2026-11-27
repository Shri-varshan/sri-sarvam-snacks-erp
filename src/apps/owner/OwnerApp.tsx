import { useEffect, useState, useCallback } from 'react'
import { supabase, signOut } from '@/lib/supabase'
import { money, qty as fmtQty, pct, dateStr } from '@/lib/format'
import { AppBackground, TiltCard, Card, CardHeader, Badge, Alert, Spinner, Empty, Stat, ProgressMeter } from '@/components/ui'
import { LogOut, AlertTriangle, TrendingDown, Scale, ShoppingBag, Receipt, Wallet, Clock } from 'lucide-react'
import { BenchmarkPage } from '@/apps/benchmark/BenchmarkPage'
import { analyzeLossForensics } from '@/lib/lossForensics'
import { StaffManagement } from '@/components/StaffManagement'
import { ChangePasswordButton } from '@/components/ChangePasswordModal'

interface Run {
  id: string; run_no: string; cost_per_packet: number; actual_good_output: number;
  expected_output: number; damaged_packets: number; material_cost: number;
  labour_cost: number; power_gas_cost: number; other_cost: number;
  production_run_lines: { variance_pct: number; flagged: boolean; actual_qty: number; planned_qty: number; items: { name: string; base_unit: string; avg_cost: number; type?: string } | null }[];
  products: { name: string; pack_size?: string | null; selling_price?: number | null } | null;
}
interface Inv { id: string; invoice_no: string; total: number; status: string; created_at: string; customers: { name: string } | null; payments: { amount: number }[] }
interface Ord { id: string; status: string; created_at: string; customers: { name: string } | null }

export function OwnerApp() {
  const [tab, setTab] = useState<'pulse' | 'staff' | 'benchmark'>('pulse')
  const [runs, setRuns] = useState<Run[]>([])
  const [invoices, setInvoices] = useState<Inv[]>([])
  const [orders, setOrders] = useState<Ord[]>([])
  const [items, setItems] = useState<{ id: string; name: string; type: string; base_unit: string; reorder_level: number }[]>([])
  const [moves, setMoves] = useState<{ item_id: string; qty: number }[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    const [rRes, iRes, oRes, itRes, mRes] = await Promise.all([
      supabase.from('production_runs').select('*, products(name, pack_size, selling_price), production_run_lines(*, items(name, base_unit, avg_cost, type))').order('created_at', { ascending: false }).limit(20),
      supabase.from('invoices').select('*, customers(name), payments(amount)').order('created_at', { ascending: false }).limit(50),
      supabase.from('orders').select('id, status, created_at, customers(name)').order('created_at', { ascending: false }).limit(50),
      supabase.from('items').select('id, name, type, base_unit, reorder_level'),
      supabase.from('stock_movements').select('item_id, qty'),
    ])
    setRuns((rRes.data ?? []) as Run[])
    setInvoices((iRes.data ?? []) as Inv[])
    setOrders((oRes.data ?? []) as unknown as Ord[])
    setItems(itRes.data ?? [])
    setMoves(mRes.data ?? [])
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  const bal = (itemId: string) => moves.filter((m) => m.item_id === itemId).reduce((a, m) => a + Number(m.qty), 0)
  const todayOrders = orders.filter((o) => o.created_at.slice(0, 10) === new Date().toISOString().slice(0, 10))
  const billed = invoices.filter((i) => i.status !== 'cancelled').reduce((a, i) => a + Number(i.total), 0)
  const collected = invoices.reduce((a, i) => a + ((i.payments ?? []) as { amount: number }[]).reduce((x, p) => x + Number(p.amount), 0), 0)
  const outstanding = billed - collected
  const lowStock = items.filter((it) => it.type !== 'finished' && bal(it.id) <= Number(it.reorder_level))
  const lastRun = runs[0]
  const lastForensics = lastRun ? analyzeLossForensics(lastRun) : null

  // wastage cost: flagged material variances valued at avg cost + yield shortfall valued at cost/packet
  let wastage = 0
  const wasteLines: string[] = []
  for (const r of runs) {
    for (const l of r.production_run_lines) {
      if (l.flagged && Number(l.actual_qty) > Number(l.planned_qty)) {
        const extra = Number(l.actual_qty) - Number(l.planned_qty)
        const cost = extra * Number(l.items?.avg_cost ?? 0)
        wastage += cost
        wasteLines.push(`${extra} ${l.items?.base_unit ?? ''} extra ${l.items?.name} in ${r.run_no} = Rs ${money(cost)}`)
      }
    }
    const short = Number(r.expected_output) - Number(r.actual_good_output)
    if (short > 0 && Number(r.cost_per_packet) > 0) {
      wastage += short * Number(r.cost_per_packet)
      wasteLines.push(`${short} packets yield shortfall in ${r.run_no} = Rs ${money(short * Number(r.cost_per_packet))}`)
    }
  }

  return (
    <div className="min-h-screen relative">
      <AppBackground accent="emerald" />
      <header className="bg-gradient-to-r from-emerald-900 via-emerald-900 to-teal-900 text-white px-6 py-3.5 sticky top-0 z-20 shadow-lg">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img src={`${import.meta.env.BASE_URL}logo.png`} alt="Sri Sarvam Snacks" className="w-10 h-10 rounded-full object-contain bg-white/95 p-0.5 shrink-0" />
            <div>
              <p className="font-bold tracking-tight">Sri Sarvam Snacks · Owner Pulse</p>
              <p className="text-xs text-emerald-200">{dateStr(new Date().toISOString().slice(0, 10))} · Live factory &amp; margin telemetry</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 bg-black/20 p-1 rounded-xl">
            <button onClick={() => setTab('pulse')} className={`px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-all ${tab === 'pulse' ? 'bg-white text-emerald-950 shadow-sm' : 'text-emerald-100 hover:bg-white/10'}`}>Pulse</button>
            <button onClick={() => setTab('staff')} className={`px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-all ${tab === 'staff' ? 'bg-white text-emerald-950 shadow-sm' : 'text-emerald-100 hover:bg-white/10'}`}>Staff &amp; Access</button>
            <button onClick={() => setTab('benchmark')} className={`px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-all ${tab === 'benchmark' ? 'bg-white text-emerald-950 shadow-sm' : 'text-emerald-100 hover:bg-white/10'}`}>Benchmark</button>
            <ChangePasswordButton className="hover:bg-white/10 rounded-lg" />
            <button type="button" onClick={() => signOut().then(() => window.location.reload())} aria-label="Sign out" title="Sign out" className="p-2 rounded-lg hover:bg-white/10"><LogOut className="w-4 h-4" /></button>
          </div>
        </div>
      </header>

      {tab === 'staff' && <main className="max-w-6xl mx-auto p-6"><StaffManagement /></main>}

      {tab === 'benchmark' && <div className="p-6"><BenchmarkPage /></div>}

      {tab === 'pulse' && (loading ? <div className="p-6"><Spinner /></div> : (
        <main className="max-w-6xl mx-auto p-6 space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Stat label="Today's orders" value={String(todayOrders.length)} sub={`${orders.filter((o) => o.status === 'submitted').length} awaiting approval`} icon={<ShoppingBag className="w-5 h-5" />} />
            <Stat label="Billed this month" value={`Rs ${money(billed)}`} sub={`${invoices.length} invoice(s)`} icon={<Receipt className="w-5 h-5" />} />
            <Stat label="Collected" value={`Rs ${money(collected)}`} sub={billed > 0 ? `${Math.round((collected / billed) * 100)}% collected` : 'No billing yet'} icon={<Wallet className="w-5 h-5" />} />
            <Stat label="Outstanding dues" value={`Rs ${money(outstanding)}`} sub="across all customers" icon={<Clock className="w-5 h-5" />} />
          </div>

          {billed > 0 && (
            <Card className="p-4">
              <div className="flex items-center justify-between text-xs font-semibold text-stone-600 mb-2">
                <span>Receivables Collection Progress</span>
                <span className="tabular-nums">Rs {money(collected)} / Rs {money(billed)} ({Math.round((collected / billed) * 100)}%)</span>
              </div>
              <ProgressMeter value={collected} max={billed} tone="emerald" />
            </Card>
          )}

          <div className="grid md:grid-cols-2 gap-6">
            <TiltCard intensity={3}>
              <CardHeader title="Stock levels" subtitle="Gauge vs reorder threshold (below threshold highlighted)" />
              <div className="p-4 space-y-3">
                {items.map((it) => {
                  const b = bal(it.id)
                  const reorder = Number(it.reorder_level)
                  const low = it.type !== 'finished' && b <= reorder
                  const cap = Math.max(reorder * 2.5, b, 1)
                  return (
                    <div key={it.id} className={`rounded-xl px-3 py-2 border ${low ? 'bg-red-50/80 border-red-200' : 'bg-stone-50/60 border-stone-100'}`}>
                      <div className="flex items-center justify-between text-sm mb-1.5">
                        <span className="font-semibold text-stone-900">{it.name} <span className="text-[11px] font-normal text-stone-400 capitalize">({it.type})</span></span>
                        <span className={`font-bold tabular-nums ${low ? 'text-red-700' : 'text-stone-800'}`}>{fmtQty(b)} {it.base_unit}</span>
                      </div>
                      <ProgressMeter value={b} max={cap} tone={low ? 'red' : 'emerald'} />
                    </div>
                  )
                })}
                {lowStock.length > 0 && (
                  <Alert kind="warn">{lowStock.length} item(s) below reorder level: {lowStock.map((i) => i.name).join(', ')}.</Alert>
                )}
              </div>
            </TiltCard>

            <TiltCard intensity={3}>
              <CardHeader title="Variance alerts" subtitle="Flagged when beyond the 3% tolerance" />
              {lastRun ? (
                <div className="p-4 space-y-2.5 text-sm">
                  <p className="font-semibold text-stone-900">Last run: {lastRun.run_no} ({lastRun.products?.name})</p>
                  {lastRun.production_run_lines.filter((l) => l.flagged).map((l, i) => (
                    <div key={i} className="flex items-center gap-2 text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{l.items?.name}: <b>{pct(Number(l.variance_pct))}</b> ({fmtQty(Number(l.actual_qty) - Number(l.planned_qty))} {l.items?.base_unit} over plan)</span>
                    </div>
                  ))}
                  {(() => {
                    const yv = Number(lastRun.expected_output) === 0 ? 0 : ((Number(lastRun.actual_good_output) - Number(lastRun.expected_output)) / Number(lastRun.expected_output)) * 100
                    return Math.abs(yv) > 3 ? (
                      <div className="flex items-center gap-2 text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                        <TrendingDown className="w-4 h-4 shrink-0" />
                        <span>Yield: {fmtQty(lastRun.actual_good_output)} vs {fmtQty(lastRun.expected_output)} expected = <b>{pct(yv)}</b></span>
                      </div>
                    ) : null
                  })()}
                  {!lastRun.production_run_lines.some((l) => l.flagged) && Math.abs((Number(lastRun.actual_good_output) - Number(lastRun.expected_output)) / (Number(lastRun.expected_output) || 1) * 100) <= 3 && (
                    <p className="text-emerald-700 font-medium">All within tolerance.</p>
                  )}
                </div>
              ) : <Empty text="No production runs yet." />}
            </TiltCard>

            <TiltCard intensity={3}>
              <CardHeader
                title="Unit economics & margin"
                subtitle={lastRun ? `Cost breakdown out of Rs ${money(Number(lastRun.products?.selling_price ?? 50))} selling price (${lastRun.products?.name ?? 'SKU'})` : 'Cost breakdown per packet'}
              />
              {lastRun ? (() => {
                const sell = Number(lastRun.products?.selling_price ?? 50)
                const good = Math.max(1, Number(lastRun.actual_good_output))
                const matPP = Number(lastRun.material_cost) / good
                const labPP = Number(lastRun.labour_cost) / good
                const powPP = (Number(lastRun.power_gas_cost) + Number(lastRun.other_cost)) / good
                const costPP = Number(lastRun.cost_per_packet)
                const marginPP = Math.max(0, sell - costPP)
                const wMat = (matPP / sell) * 100
                const wLab = (labPP / sell) * 100
                const wPow = (powPP / sell) * 100
                const wMar = Math.max(0, 100 - wMat - wLab - wPow)
                return (
                  <div className="p-4 text-sm space-y-3">
                    <div className="flex items-baseline justify-between">
                      <span>Cost per packet: <b className="text-2xl text-stone-900 tabular-nums">Rs {money(costPP)}</b></span>
                      <span className="text-emerald-700 font-bold tabular-nums">Margin Rs {money(sell - costPP)} ({pct(((sell - costPP) / sell) * 100)})</span>
                    </div>
                    {/* Pure SVG Stacked Unit Economics Bar */}
                    <svg viewBox="0 0 100 10" className="w-full h-5 rounded-lg overflow-hidden" preserveAspectRatio="none">
                      <rect x="0" y="0" width={wMat} height="10" fill="#f59e0b" />
                      <rect x={wMat} y="0" width={wLab} height="10" fill="#6366f1" />
                      <rect x={wMat + wLab} y="0" width={wPow} height="10" fill="#0ea5e9" />
                      <rect x={wMat + wLab + wPow} y="0" width={wMar} height="10" fill="#10b981" />
                    </svg>
                    <div className="grid grid-cols-2 gap-2 text-xs text-stone-600 tabular-nums">
                      <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-amber-500" /> Materials: Rs {money(matPP)}</span>
                      <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-indigo-500" /> Labour: Rs {money(labPP)}</span>
                      <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-sky-500" /> Power/Gas: Rs {money(powPP)}</span>
                      <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" /> Profit Margin: Rs {money(marginPP)}</span>
                    </div>
                  </div>
                )
              })() : <Empty text="No runs yet." />}
            </TiltCard>

            <TiltCard intensity={3}>
              <CardHeader title="Wastage cost" subtitle="Flagged over-consumption and yield shortfall, valued in rupees" />
              <div className="p-4 text-sm">
                <p className="text-3xl font-extrabold text-red-700 tabular-nums">Rs {money(wastage)}</p>
                <ul className="mt-3 space-y-1.5 text-stone-600">
                  {wasteLines.map((w, i) => <li key={i} className="bg-red-50/60 border border-red-100 rounded-lg px-3 py-1.5 text-xs">{w}</li>)}
                  {wasteLines.length === 0 && <li>No wastage recorded yet.</li>}
                </ul>
              </div>
            </TiltCard>
          </div>

          {lastRun && lastForensics && (
            <Card>
              <CardHeader
                title={`Mass-Balance & Loss Forensics — ${lastRun.run_no}`}
                subtitle="Reconciles raw inputs vs. physical snack weight and separates Packaging Tear Loss from Process / Frying Loss"
                action={<Scale className="w-5 h-5 text-emerald-700" />}
              />
              <div className="p-4 space-y-4">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                  <div className="rounded-lg border border-stone-200 p-3 bg-stone-50">
                    <p className="text-xs text-stone-500">Raw Input vs Good Output</p>
                    <p className="font-semibold text-stone-900 mt-0.5">
                      {fmtQty(lastForensics.solidInputKg)} kg + {fmtQty(lastForensics.oilInputL)} L → {fmtQty(lastForensics.actualMassKg)} kg
                    </p>
                    <p className="text-xs text-stone-500 mt-0.5">Expected {fmtQty(lastForensics.expectedMassKg)} kg ({fmtQty(lastForensics.missingMassKg)} kg missing)</p>
                  </div>
                  <div className="rounded-lg border border-amber-200 p-3 bg-amber-50/50">
                    <p className="text-xs text-amber-800 font-medium">Packaging Tear Loss</p>
                    <p className="font-bold text-stone-900 mt-0.5">{fmtQty(lastForensics.packagingTearPackets)} pkt · Rs {money(lastForensics.packagingLossValue)}</p>
                    <p className="text-xs text-stone-600 mt-0.5">+ Rs {money(lastForensics.pouchMaterialCost)} damaged pouches</p>
                  </div>
                  <div className="rounded-lg border border-red-200 p-3 bg-red-50/50">
                    <p className="text-xs text-red-800 font-medium">Process / Frying Loss</p>
                    <p className="font-bold text-red-700 mt-0.5">{fmtQty(lastForensics.processLossPackets)} unfilled pkt · Rs {money(lastForensics.processLossValue)}</p>
                    <p className="text-xs text-stone-600 mt-0.5">+ Rs {money(lastForensics.excessMaterialCost)} excess raw material</p>
                  </div>
                  <div className="rounded-lg border border-stone-200 p-3 bg-white">
                    <p className="text-xs text-stone-500">Total Forensic Loss Impact</p>
                    <p className="font-bold text-red-700 text-lg mt-0.5">Rs {money(lastForensics.totalForensicImpact)}</p>
                    <p className="text-xs text-stone-500 mt-0.5">Lost revenue potential: Rs {money(lastForensics.lostPotentialRevenue)}</p>
                  </div>
                </div>
                <div className="space-y-2">
                  {lastForensics.diagnoses.map((d, i) => (
                    <Alert key={i} kind={d.kind === 'error' ? 'error' : d.kind === 'warn' ? 'warn' : 'success'}>
                      <b>{d.title}:</b> {d.detail}
                    </Alert>
                  ))}
                </div>
              </div>
            </Card>
          )}

          <Card>
            <CardHeader title="Recent orders" />
            <table className="w-full text-sm">
              <tbody>
                {orders.slice(0, 8).map((o) => (
                  <tr key={o.id} className="border-b border-stone-50">
                    <td className="px-4 py-2">{o.customers?.name}</td>
                    <td className="text-stone-500 text-xs">{dateStr(o.created_at.slice(0, 10))}</td>
                    <td className="px-4 text-right"><Badge status={o.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </main>
      ))}
    </div>
  )
}
