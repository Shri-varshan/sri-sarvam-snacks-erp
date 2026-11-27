import { useEffect, useState, useCallback } from 'react'
import { supabase, rpc, signOut } from '@/lib/supabase'
import { money, qty as fmtQty, pct, dateStr } from '@/lib/format'
import { compatibleUnits, convertUnit } from '@/lib/units'
import { Lang, getSavedLang, saveLang, tr, itemLabel } from '@/lib/i18n'
import { analyzeLossForensics } from '@/lib/lossForensics'
import { AppBackground, TiltCard, Card, CardHeader, Badge, Button, Alert, Spinner, Empty, ProgressMeter } from '@/components/ui'
import { LogOut, TrendingUp, TrendingDown } from 'lucide-react'
import { ChangePasswordButton } from '@/components/ChangePasswordModal'

interface Item { id: string; name: string; type: string; base_unit: string; reorder_level: number; avg_cost: number }
interface Product { id: string; name: string; item_id: string; selling_price?: number }
interface RunLine { item_id: string; planned_qty: number; actual_qty: number; variance_qty: number; variance_pct: number; flagged: boolean; items: { name: string; base_unit: string; avg_cost: number; type?: string } | null }
interface Run {
  id: string; run_no: string; batch_no: string | null; batch_count?: number; expiry_date?: string | null;
  run_date: string; expected_output: number;
  actual_good_output: number; damaged_packets: number; cartons_used: number;
  labour_cost: number; power_gas_cost: number; other_cost: number;
  material_cost: number; total_cost: number; cost_per_packet: number; status: string;
  production_run_lines: RunLine[]; products: { name: string; pack_size?: string | null; selling_price?: number | null } | null
}
interface Supplier { id: string; name: string }

type Tab = 'stock' | 'run' | 'runs' | 'purchase'

export function ProductionApp() {
  const [tab, setTab] = useState<Tab>('stock')
  const [items, setItems] = useState<Item[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [selectedProductId, setSelectedProductId] = useState('')
  const [batchOutputQty, setBatchOutputQty] = useState(200)
  const [tolerance, setTolerance] = useState(3)
  const [recipeLines, setRecipeLines] = useState<{ item_id: string; qty_per_batch: number }[]>([])
  const [runs, setRuns] = useState<Run[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [lang, setLang] = useState<Lang>(() => getSavedLang())

  const toggleLang = () => {
    const next: Lang = lang === 'en' ? 'ta' : 'en'
    setLang(next)
    saveLang(next)
  }

  // production form state
  const [batchCount, setBatchCount] = useState('1')
  const [expiryDate, setExpiryDate] = useState('')
  const [actualOutput, setActualOutput] = useState('188')
  const [damaged, setDamaged] = useState('6')
  const [cartons, setCartons] = useState('9')
  const [labour, setLabour] = useState('1200')
  const [powerGas, setPowerGas] = useState('600')
  const [other, setOther] = useState('0')
  const [actuals, setActuals] = useState<Record<string, string>>({})
  const [actualUnits, setActualUnits] = useState<Record<string, string>>({})

  // purchase form state
  const [purItemId, setPurItemId] = useState('')
  const [purQty, setPurQty] = useState('')
  const [purUnit, setPurUnit] = useState('')
  const [purRate, setPurRate] = useState('')
  const [purSupplier, setPurSupplier] = useState('')

  const loadRecipeForProduct = useCallback(async (pid: string, allItems: Item[], multiplier: number, resetOutput = false) => {
    const { data: rec } = await supabase
      .from('recipes').select('id, batch_output_qty').eq('product_id', pid).maybeSingle()
    if (rec) {
      const batchQty = Number(rec.batch_output_qty ?? 200)
      setBatchOutputQty(batchQty)
      const { data: rl } = await supabase.from('recipe_lines').select('item_id, qty_per_batch').eq('recipe_id', rec.id)
      const lines = (rl ?? []) as { item_id: string; qty_per_batch: number }[]
      setRecipeLines(lines)
      const init: Record<string, string> = {}
      const initUnits: Record<string, string> = {}
      for (const l of lines) {
        init[l.item_id] = String(Math.round(Number(l.qty_per_batch) * multiplier * 1000) / 1000)
        const it = allItems.find((x) => x.id === l.item_id)
        if (it) initUnits[l.item_id] = it.base_unit
      }
      setActuals(init)
      setActualUnits(initUnits)
      if (resetOutput) {
        setActualOutput(String(Math.round(batchQty * multiplier)))
        setDamaged('0')
        const cartonLine = lines.find((l) => /carton/i.test(allItems.find((x) => x.id === l.item_id)?.name ?? ''))
        if (cartonLine) setCartons(String(Math.round(Number(cartonLine.qty_per_batch) * multiplier)))
      }
    } else {
      setRecipeLines([])
    }
  }, [])

  const load = useCallback(async () => {
    const [itemRes, prodRes, runRes, supRes, setRes] = await Promise.all([
      supabase.from('items').select('*').order('type').order('name'),
      supabase.from('products').select('id, name, item_id, selling_price').eq('active', true).order('name'),
      supabase.from('production_runs').select('*, products(name, pack_size, selling_price), production_run_lines(*, items(name, base_unit, avg_cost, type))').order('created_at', { ascending: false }).limit(50),
      supabase.from('suppliers').select('id, name'),
      supabase.from('settings').select('variance_tolerance_pct').eq('id', 1).maybeSingle(),
    ])
    const allItems = (itemRes.data ?? []) as Item[]
    const allProds = (prodRes.data ?? []) as Product[]
    setItems(allItems)
    setProducts(allProds)
    if (setRes.data?.variance_tolerance_pct != null) {
      setTolerance(Number(setRes.data.variance_tolerance_pct))
    }
    const defaultProd = allProds.find((p) => p.name === 'Murukku 200g') ?? allProds[0]
    const targetPid = selectedProductId || defaultProd?.id || ''
    if (targetPid && !selectedProductId) setSelectedProductId(targetPid)
    if (targetPid) {
      await loadRecipeForProduct(targetPid, allItems, Number(batchCount) || 1, false)
    }
    setRuns((runRes.data ?? []) as Run[])
    setSuppliers(supRes.data ?? [])
    setLoading(false)
  }, [selectedProductId, loadRecipeForProduct, batchCount])

  useEffect(() => { load() }, [load])

  const product = products.find((p) => p.id === selectedProductId) ?? products[0] ?? null

  const balances: Record<string, number> = {}
  for (const it of items) balances[it.id] = 0
  // balances computed from ledger via separate query cache
  const [ledgerBal, setLedgerBal] = useState<Record<string, number>>({})
  useEffect(() => {
    supabase.from('stock_movements').select('item_id, qty').then(({ data }) => {
      const m: Record<string, number> = {}
      for (const r of data ?? []) m[r.item_id] = (m[r.item_id] ?? 0) + Number(r.qty)
      setLedgerBal(m)
    })
  }, [runs, success])

  const mult = Math.max(0.01, Number(batchCount) || 1)
  const previewVariance = (itemId: string) => {
    const it = items.find((i) => i.id === itemId)
    const basePlanned = recipeLines.find((r) => r.item_id === itemId)?.qty_per_batch ?? 0
    const planned = Math.round(basePlanned * mult * 1000) / 1000
    const rawActual = Number(actuals[itemId] ?? 0)
    const entryUnit = actualUnits[itemId] ?? it?.base_unit ?? 'kg'
    const actual = it ? convertUnit(rawActual, entryUnit, it.base_unit) : rawActual
    const vp = planned === 0 ? 0 : ((actual - planned) / planned) * 100
    return { planned, actual, vp, flagged: Math.abs(vp) > tolerance }
  }

  const handleBatchCountChange = (val: string) => {
    setBatchCount(val)
    const nextMult = Number(val)
    if (!nextMult || nextMult <= 0) return
    const nextActuals: Record<string, string> = {}
    for (const rl of recipeLines) {
      const it = items.find((i) => i.id === rl.item_id)
      const baseQty = Math.round(Number(rl.qty_per_batch) * nextMult * 1000) / 1000
      const unit = actualUnits[rl.item_id] ?? it?.base_unit ?? 'kg'
      nextActuals[rl.item_id] = String(it ? convertUnit(baseQty, it.base_unit, unit) : baseQty)
    }
    setActuals(nextActuals)
    setActualOutput(String(Math.round(batchOutputQty * nextMult)))
  }

  const submitRun = async () => {
    setError(null); setSuccess(null)
    if (!product || busy) return
    if (!(Number(actualOutput) > 0)) {
      setError('Good packets produced must be greater than zero')
      return
    }
    setBusy(true)
    try {
      const convertedActuals = Object.entries(actuals).map(([item_id, q]) => {
        const it = items.find((i) => i.id === item_id)
        const unit = actualUnits[item_id] ?? it?.base_unit ?? 'kg'
        const qtyInBase = it ? convertUnit(Number(q), unit, it.base_unit) : Number(q)
        return { item_id, actual_qty: qtyInBase }
      })
      await rpc('fn_create_production_run', {
        p_product: product.id,
        p_run_date: new Date().toISOString().slice(0, 10),
        p_actual_output: Number(actualOutput),
        p_damaged: Number(damaged),
        p_cartons: Number(cartons),
        p_labour: Number(labour),
        p_power_gas: Number(powerGas),
        p_other: Number(other),
        p_actuals: convertedActuals,
        p_batch_count: mult,
        p_expiry_date: expiryDate || null,
      })
      setSuccess('Production run saved. Stock updated automatically.')
      await load()
      setTab('runs')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save run')
    } finally {
      setBusy(false)
    }
  }

  const submitPurchase = async () => {
    setError(null); setSuccess(null)
    if (busy) return
    if (!(Number(purQty) > 0) || !(Number(purRate) >= 0)) {
      setError('Enter a valid positive quantity and non-negative rate')
      return
    }
    setBusy(true)
    try {
      const it = items.find((i) => i.id === purItemId)
      const unit = purUnit || it?.base_unit || 'kg'
      const qtyInBase = it ? convertUnit(Number(purQty), unit, it.base_unit) : Number(purQty)
      const factor = it ? convertUnit(1, unit, it.base_unit) : 1
      const rateInBase = Math.round((Number(purRate) / factor) * 100) / 100
      await rpc('fn_record_purchase', {
        p_supplier: purSupplier || null,
        p_bill_no: null,
        p_notes: null,
        p_lines: JSON.stringify([{ item_id: purItemId, qty: qtyInBase, rate: rateInBase }]),
      })
      setSuccess('Purchase recorded. Stock and average cost updated.')
      setPurQty(''); setPurRate('')
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not record purchase')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-screen relative">
      <AppBackground accent="amber" />
      <header className="bg-gradient-to-r from-amber-800 via-amber-800 to-orange-800 text-white px-6 py-3.5 sticky top-0 z-20 shadow-lg">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img src={`${import.meta.env.BASE_URL}logo.png`} alt="Sri Sarvam Snacks" className="w-10 h-10 rounded-full object-contain bg-white/95 p-0.5 shrink-0" />
            <div>
              <p className="font-bold tracking-tight">{tr(lang, 'prodFloor')}</p>
              <p className="text-xs text-amber-200">{tr(lang, 'prodSub')}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleLang}
              className="px-2.5 py-1 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-semibold backdrop-blur transition-colors"
            >
              {lang === 'en' ? 'தமிழ்' : 'EN'}
            </button>
            <ChangePasswordButton className="hover:bg-white/15 rounded-xl" />
            <button type="button" onClick={() => signOut().then(() => window.location.reload())} aria-label="Sign out" title="Sign out" className="p-2 rounded-xl hover:bg-white/15 transition-colors"><LogOut className="w-5 h-5" /></button>
          </div>
        </div>
      </header>
      <nav className="bg-white/80 backdrop-blur-xl border-b border-stone-200/80 px-6 sticky top-[64px] z-10">
        <div className="max-w-5xl mx-auto flex gap-1.5 py-2 overflow-x-auto">
          {([
            ['stock', tr(lang, 'stockTab')],
            ['run', tr(lang, 'newRunTab')],
            ['runs', tr(lang, 'runHistoryTab')],
            ['purchase', tr(lang, 'purchaseTab')],
          ] as [Tab, string][]).map(([t, label]) => (
            <button key={t} onClick={() => setTab(t)}
              className={`px-4 py-2 rounded-xl text-sm font-semibold whitespace-nowrap transition-all ${tab === t ? 'bg-amber-700 text-white shadow-sm' : 'text-stone-600 hover:bg-stone-100'}`}>
              {label}
            </button>
          ))}
        </div>
      </nav>

      <main className="max-w-5xl mx-auto p-6 space-y-4">
        {error && <Alert kind="error">{error}</Alert>}
        {success && <Alert kind="success">{success}</Alert>}

        {tab === 'stock' && (loading ? <Spinner /> : (
          <TiltCard intensity={2}>
            <CardHeader title={tr(lang, 'stockSummary')} subtitle={tr(lang, 'stockSummarySub')} />
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-stone-500 border-b border-stone-100 px-4">
                <th className="px-4 py-2.5">{tr(lang, 'item')}</th><th>{tr(lang, 'type')}</th><th className="text-right">{tr(lang, 'balance')}</th><th className="w-36 px-4">Health</th><th className="text-right">{tr(lang, 'avgCost')}</th><th className="text-right px-4">{tr(lang, 'status')}</th>
              </tr></thead>
              <tbody>
                {items.map((it) => {
                  const bal = ledgerBal[it.id] ?? 0
                  const reorder = Number(it.reorder_level)
                  const low = bal <= reorder
                  return (
                    <tr key={it.id} className={`border-b border-stone-100/70 ${low ? 'bg-red-50/50' : ''}`}>
                      <td className="px-4 py-3 font-semibold text-stone-900">{itemLabel(it.name, lang)}</td>
                      <td className="px-4 capitalize text-stone-600">{it.type}</td>
                      <td className="px-4 text-right font-bold tabular-nums">{fmtQty(bal)} {it.base_unit}</td>
                      <td className="px-4"><ProgressMeter value={bal} max={Math.max(reorder * 2.5, bal, 1)} tone={low ? 'red' : 'emerald'} /></td>
                      <td className="px-4 text-right text-stone-600 tabular-nums">Rs {money(it.avg_cost)}</td>
                      <td className="px-4 text-right">{low ? <Badge status="fail" label={tr(lang, 'lowReorder')} /> : <Badge status="ok" label={tr(lang, 'ok')} />}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TiltCard>
        ))}

        {tab === 'run' && product && (
          <div className="space-y-4">
            <Card>
              <CardHeader
                title={`${tr(lang, 'newRunTab')} - ${itemLabel(product.name, lang)}`}
                subtitle={`Planned quantities scale from the BOM (1 batch = ${batchOutputQty} packets, tolerance ±${tolerance}%). Supports kg/g and l/ml unit conversion.`}
              />
              <div className="p-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">{tr(lang, 'productLabel')}</label>
                    <select
                      value={product.id}
                      onChange={(e) => {
                        const pid = e.target.value
                        setSelectedProductId(pid)
                        loadRecipeForProduct(pid, items, mult, true)
                      }}
                      className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm bg-white"
                    >
                      {products.map((p) => <option key={p.id} value={p.id}>{itemLabel(p.name, lang)}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">{tr(lang, 'batchCountLabel')}</label>
                    <input
                      type="number"
                      min="0.1"
                      step="0.5"
                      value={batchCount}
                      onChange={(e) => handleBatchCountChange(e.target.value)}
                      className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1">{tr(lang, 'expiryLabel')}</label>
                    <input
                      type="date"
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-stone-500 border-b border-stone-100">
                    <th className="py-2">{tr(lang, 'material')}</th><th className="text-right">{tr(lang, 'planned')}</th><th className="text-right">{tr(lang, 'actualIssued')}</th><th className="text-right">{tr(lang, 'variance')}</th><th className="text-right">{tr(lang, 'flag')}</th>
                  </tr></thead>
                  <tbody>
                    {recipeLines.map((rl) => {
                      const it = items.find((i) => i.id === rl.item_id)
                      const v = previewVariance(rl.item_id)
                      const units = it ? compatibleUnits(it.base_unit) : ['kg']
                      const curUnit = actualUnits[rl.item_id] ?? it?.base_unit ?? 'kg'
                      const avail = ledgerBal[rl.item_id] ?? 0
                      const short = v.actual > avail
                      return (
                        <tr key={rl.item_id} className="border-b border-stone-50">
                          <td className="py-2">
                            <p className="font-medium text-stone-800">{it ? itemLabel(it.name, lang) : ''}</p>
                            <p className={`text-[11px] tabular-nums ${short ? 'text-red-600 font-semibold' : 'text-stone-400'}`}>
                              Avail: {fmtQty(avail)} {it?.base_unit}{short ? ` (short ${fmtQty(v.actual - avail)})` : ''}
                            </p>
                          </td>
                          <td className="text-right">{fmtQty(v.planned)} {it?.base_unit}</td>
                          <td className="text-right">
                            <div className="inline-flex items-center gap-1 justify-end">
                              <input
                                value={actuals[rl.item_id] ?? ''}
                                onChange={(e) => setActuals((a) => ({ ...a, [rl.item_id]: e.target.value }))}
                                className="w-24 border border-stone-300 rounded-lg px-2 py-1.5 text-right"
                              />
                              {units.length > 1 ? (
                                <select
                                  value={curUnit}
                                  onChange={(e) => {
                                    const nextU = e.target.value
                                    const rawVal = Number(actuals[rl.item_id] ?? 0)
                                    const converted = isNaN(rawVal) ? rawVal : convertUnit(rawVal, curUnit, nextU)
                                    setActualUnits((u) => ({ ...u, [rl.item_id]: nextU }))
                                    setActuals((a) => ({ ...a, [rl.item_id]: String(converted) }))
                                  }}
                                  className="border border-stone-300 rounded-lg px-1.5 py-1.5 text-xs bg-white"
                                >
                                  {units.map((u) => <option key={u} value={u}>{u}</option>)}
                                </select>
                              ) : (
                                <span className="text-xs text-stone-500 w-12 text-left">{it?.base_unit}</span>
                              )}
                            </div>
                          </td>
                          <td className={`text-right ${v.flagged ? 'text-red-600 font-semibold' : 'text-stone-600'}`}>{pct(v.vp)}</td>
                          <td className="text-right">{v.flagged ? <Badge status="fail" label={tr(lang, 'flagged')} /> : <Badge status="ok" label={tr(lang, 'ok')} />}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card>
              <CardHeader title={tr(lang, 'outputAndCosts')} />
              <div className="p-4 grid grid-cols-2 md:grid-cols-3 gap-4">
                {[
                  [tr(lang, 'goodPackets'), actualOutput, setActualOutput],
                  [tr(lang, 'damagedPackets'), damaged, setDamaged],
                  [tr(lang, 'cartonsUsed'), cartons, setCartons],
                  [tr(lang, 'labourCost'), labour, setLabour],
                  [tr(lang, 'powerGasCost'), powerGas, setPowerGas],
                  [tr(lang, 'otherOverhead'), other, setOther],
                ].map(([label, val, set]) => (
                  <div key={label as string}>
                    <label className="block text-xs font-medium text-stone-600 mb-1">{label as string}</label>
                    <input value={val as string} onChange={(e) => (set as (v: string) => void)(e.target.value)}
                      className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                ))}
              </div>
              {(() => {
                const exp = Math.round(batchOutputQty * mult * 1000) / 1000
                const act = Number(actualOutput)
                const yieldVar = exp === 0 ? 0 : ((act - exp) / exp) * 100
                const liveMatCost = recipeLines.reduce((sum, rl) => {
                  const it = items.find((i) => i.id === rl.item_id)
                  const v = previewVariance(rl.item_id)
                  return sum + Math.round(v.actual * Number(it?.avg_cost ?? 0) * 100) / 100
                }, 0)
                const liveOverheads = (Number(labour) || 0) + (Number(powerGas) || 0) + (Number(other) || 0)
                const liveTotal = liveMatCost + liveOverheads
                const liveCostPP = act > 0 ? Math.round((liveTotal / act) * 100) / 100 : 0
                const sellPrice = Number(product?.selling_price ?? 50)
                return (
                  <div className="mx-4 mb-4 space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs tabular-nums">
                      <div><p className="text-stone-500">Live Material Cost</p><p className="font-bold text-stone-900 text-sm">Rs {money(liveMatCost)}</p></div>
                      <div><p className="text-stone-500">Overheads</p><p className="font-bold text-stone-900 text-sm">Rs {money(liveOverheads)}</p></div>
                      <div><p className="text-stone-500">Est. Cost / Packet</p><p className="font-extrabold text-amber-900 text-base">Rs {money(liveCostPP)}</p></div>
                      <div><p className="text-stone-500">Est. Margin (@ Rs {money(sellPrice)})</p><p className="font-bold text-emerald-700 text-sm">Rs {money(sellPrice - liveCostPP)}</p></div>
                    </div>
                    <div className={`rounded-xl px-4 py-3 text-sm flex items-center gap-2 ${Math.abs(yieldVar) > tolerance ? 'bg-red-50 text-red-800 border border-red-200' : 'bg-emerald-50 text-emerald-800 border border-emerald-200'}`}>
                      {Math.abs(yieldVar) > tolerance ? <TrendingDown className="w-4 h-4 shrink-0" /> : <TrendingUp className="w-4 h-4 shrink-0" />}
                      <span>Yield: {fmtQty(act)} vs {fmtQty(exp)} expected = <b>{pct(yieldVar)}</b>{Math.abs(yieldVar) > tolerance ? ` - beyond ${tolerance}% tolerance, will be flagged` : ''}</span>
                    </div>
                  </div>
                )
              })()}
              <div className="px-4 pb-4">
                <Button onClick={submitRun} disabled={busy}>{busy ? 'Saving...' : tr(lang, 'saveRun')}</Button>
              </div>
            </Card>
          </div>
        )}

        {tab === 'runs' && (loading ? <Spinner /> : runs.length === 0 ? <Empty text="No production runs yet." /> : (
          <div className="space-y-4">
            {runs.map((r) => {
              const yieldVar = Number(r.expected_output) === 0 ? 0 : ((Number(r.actual_good_output) - Number(r.expected_output)) / Number(r.expected_output)) * 100
              const anyFlag = r.production_run_lines.some((l) => l.flagged) || Math.abs(yieldVar) > tolerance
              return (
                <Card key={r.id} className="p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold text-stone-900">{r.run_no}</p>
                      {anyFlag ? <Badge status="fail" label="Variance flagged" /> : <Badge status="ok" label="Within tolerance" />}
                    </div>
                    <p className="text-xs text-stone-500">
                      {dateStr(r.run_date)} · Batch {r.batch_no}{r.batch_count && Number(r.batch_count) !== 1 ? ` · ${fmtQty(r.batch_count)}x batch` : ''}{r.expiry_date ? ` · Exp ${dateStr(r.expiry_date)}` : ''}
                    </p>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mt-3 text-sm">
                    <div><p className="text-xs text-stone-500">Good output</p><p className="font-medium">{fmtQty(r.actual_good_output)} / {fmtQty(r.expected_output)}</p></div>
                    <div><p className="text-xs text-stone-500">Yield variance</p><p className={`font-medium ${Math.abs(yieldVar) > tolerance ? 'text-red-600' : ''}`}>{pct(yieldVar)}</p></div>
                    <div><p className="text-xs text-stone-500">Material cost</p><p className="font-medium">Rs {money(r.material_cost)}</p></div>
                    <div><p className="text-xs text-stone-500">Overheads</p><p className="font-medium">Rs {money(Number(r.labour_cost) + Number(r.power_gas_cost) + Number(r.other_cost))}</p></div>
                    <div><p className="text-xs text-stone-500">Cost / packet</p><p className="font-bold">Rs {money(r.cost_per_packet)}</p></div>
                  </div>
                  <table className="mt-3 w-full text-sm">
                    <thead><tr className="text-left text-xs text-stone-500 border-b border-stone-100">
                      <th className="py-1.5">Material</th><th className="text-right">Planned</th><th className="text-right">Actual</th><th className="text-right">Variance</th><th className="text-right">Flag</th>
                    </tr></thead>
                    <tbody>
                      {r.production_run_lines.map((l, i) => {
                        const it = items.find((x) => x.id === l.item_id)
                        return (
                          <tr key={i} className="border-b border-stone-50">
                            <td className="py-1.5">{l.items?.name ?? it?.name}</td>
                            <td className="text-right">{fmtQty(l.planned_qty)}</td>
                            <td className="text-right">{fmtQty(l.actual_qty)}</td>
                            <td className={`text-right ${l.flagged ? 'text-red-600 font-semibold' : 'text-stone-600'}`}>{pct(l.variance_pct)}</td>
                            <td className="text-right">{l.flagged ? 'Flagged' : 'OK'}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                  {(() => {
                    const f = analyzeLossForensics(r, tolerance)
                    return (
                      <div className="mt-4 pt-3 border-t border-stone-100 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-600">
                          <span>
                            <b>Mass balance:</b> {fmtQty(f.solidInputKg)} kg solids + {fmtQty(f.oilInputL)} L oil → <b>{fmtQty(f.actualMassKg)} kg</b> out (expected {fmtQty(f.expectedMassKg)} kg)
                          </span>
                          <span>
                            Packaging tear: <b>{fmtQty(f.packagingTearPackets)} pkt</b> · Process/frying loss: <b>{fmtQty(f.processLossPackets)} pkt</b> · Impact: <b className="text-red-700">Rs {money(f.totalForensicImpact)}</b>
                          </span>
                        </div>
                        {f.diagnoses.filter((d) => d.kind !== 'ok').map((d, idx) => (
                          <Alert key={idx} kind={d.kind === 'error' ? 'error' : 'warn'}>
                            <b>{d.title}:</b> {d.detail}
                          </Alert>
                        ))}
                      </div>
                    )
                  })()}
                </Card>
              )
            })}
          </div>
        ))}

        {tab === 'purchase' && (
          <Card className="p-5 max-w-lg">
            <CardHeader title={tr(lang, 'recordPurchase')} subtitle={tr(lang, 'recordPurchaseSub')} />
            <div className="p-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1">{tr(lang, 'supplier')}</label>
                <select value={purSupplier} onChange={(e) => setPurSupplier(e.target.value)} className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm">
                  <option value="">- none -</option>
                  {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 mb-1">{tr(lang, 'item')}</label>
                <select value={purItemId} onChange={(e) => {
                  const nextId = e.target.value
                  setPurItemId(nextId)
                  const it = items.find((x) => x.id === nextId)
                  setPurUnit(it?.base_unit ?? '')
                }} className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm">
                  <option value="">Pick an item</option>
                  {items.filter((i) => i.type !== 'finished').map((i) => <option key={i.id} value={i.id}>{itemLabel(i.name, lang)} ({i.base_unit})</option>)}
                </select>
              </div>
              {(() => {
                const selectedItem = items.find((i) => i.id === purItemId)
                const units = selectedItem ? compatibleUnits(selectedItem.base_unit) : []
                const activeUnit = purUnit || selectedItem?.base_unit || 'unit'
                return (
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-stone-600 mb-1">{tr(lang, 'quantity')}</label>
                      <input value={purQty} onChange={(e) => setPurQty(e.target.value)} className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-600 mb-1">{tr(lang, 'unit')}</label>
                      <select
                        value={activeUnit}
                        disabled={!selectedItem || units.length <= 1}
                        onChange={(e) => setPurUnit(e.target.value)}
                        className="w-full border border-stone-300 rounded-lg px-2 py-2 text-sm bg-white disabled:bg-stone-50"
                      >
                        {units.length > 0 ? units.map((u) => <option key={u} value={u}>{u}</option>) : <option value="unit">unit</option>}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-600 mb-1">{tr(lang, 'rate')} (Rs / {activeUnit})</label>
                      <input value={purRate} onChange={(e) => setPurRate(e.target.value)} className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm" />
                    </div>
                  </div>
                )
              })()}
              <Button onClick={submitPurchase} disabled={busy || !purItemId || !purQty || !purRate}>{busy ? 'Saving...' : tr(lang, 'savePurchase')}</Button>
            </div>
          </Card>
        )}
      </main>
    </div>
  )
}
