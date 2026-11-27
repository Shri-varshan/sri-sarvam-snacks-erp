import { useEffect, useState, useCallback } from 'react'
import { supabase, rpc, signOut } from '@/lib/supabase'
import { money, qty as fmtQty, dateStr } from '@/lib/format'
import { AppBackground, TiltCard, Badge, Button, Alert, Spinner, Empty, OrderStepper, ProgressMeter } from '@/components/ui'
import { LogOut, Printer, Pencil, Share2, Mail } from 'lucide-react'
import { qrSvgDataUrl } from '@/lib/qr'
import { sha256Hex } from '@/lib/sha256'
import { StaffManagement } from '@/components/StaffManagement'
import { ChangePasswordButton } from '@/components/ChangePasswordModal'

interface OrderRow {
  id: string
  created_at: string
  status: string
  notes: string | null
  salesman_id: string
  customers: { name: string; state_code: string } | null
  app_users: { full_name: string } | null
  order_lines: { id: string; qty: number; rate: number; product_id: string; products: { name: string } | null }[]
}

interface InvoiceRow {
  id: string
  invoice_no: string
  fy: string
  status: string
  place_of_supply: string
  taxable: number
  cgst: number
  sgst: number
  igst: number
  total: number
  created_at: string
  customers: { name: string; gstin: string | null; state_code: string } | null
  dispatches: { id: string }[]
  payments: { amount: number }[]
  order_id: string | null
  invoice_lines: { hsn: string; qty: number; rate: number; taxable: number; cgst: number; sgst: number; igst: number; products: { name: string } | null }[]
}

type Tab = 'orders' | 'invoices' | 'staff' | 'settings'

export function AdminApp() {
  const [tab, setTab] = useState<Tab>('orders')
  const [orders, setOrders] = useState<OrderRow[]>([])
  const [invoices, setInvoices] = useState<InvoiceRow[]>([])
  const [fgStockByProduct, setFgStockByProduct] = useState<Record<string, number>>({})
  const [totalFgStock, setTotalFgStock] = useState(0)
  const [shopName, setShopName] = useState('Sri Sarvam Snacks')
  const [shopGstin, setShopGstin] = useState('33AABCS1429B1ZX')
  const [shopState, setShopState] = useState('33')
  const [shopTolerance, setShopTolerance] = useState('3')
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [payOpen, setPayOpen] = useState<string | null>(null)
  const [payAmount, setPayAmount] = useState('')
  const [printInv, setPrintInv] = useState<InvoiceRow | null>(null)
  const [filter, setFilter] = useState('all')
  const [editOrderId, setEditOrderId] = useState<string | null>(null)
  const [editLines, setEditLines] = useState<Record<string, { qty: string; rate: string }>>({})

  const load = useCallback(async () => {
    const [oRes, iRes, itemRes, prodRes, setRes] = await Promise.all([
      supabase.from('orders').select('*, customers(name, state_code), app_users(full_name), order_lines(id, qty, rate, product_id, products(name))').order('created_at', { ascending: false }).limit(100),
      supabase.from('invoices').select('*, customers(name, gstin, state_code), dispatches(id), payments(amount), invoice_lines(*, products(name))').order('created_at', { ascending: false }).limit(100),
      supabase.from('items').select('id, name, stock_movements(qty)').eq('type', 'finished'),
      supabase.from('products').select('id, item_id').eq('active', true),
      supabase.from('settings').select('company_name, gstin, state_code, variance_tolerance_pct').eq('id', 1).maybeSingle(),
    ])
    if (oRes.data) setOrders(oRes.data as OrderRow[])
    if (iRes.data) setInvoices(iRes.data as InvoiceRow[])
    const itemBal: Record<string, number> = {}
    let sumAll = 0
    for (const it of itemRes.data ?? []) {
      const bal = (it.stock_movements as { qty: number }[] | null)?.reduce((a, m) => a + Number(m.qty), 0) ?? 0
      itemBal[it.id] = bal
      sumAll += bal
    }
    const byProd: Record<string, number> = {}
    for (const p of prodRes.data ?? []) {
      byProd[p.id] = itemBal[p.item_id] ?? 0
    }
    setFgStockByProduct(byProd)
    setTotalFgStock(sumAll)
    if (setRes.data) {
      setShopName(setRes.data.company_name)
      setShopGstin(setRes.data.gstin)
      setShopState(setRes.data.state_code)
      setShopTolerance(String(setRes.data.variance_tolerance_pct))
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const act = async (fn: () => Promise<unknown>, okMsg: string) => {
    setError(null); setSuccess(null); setBusy(true)
    try {
      await fn()
      setSuccess(okMsg)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed')
    } finally {
      setBusy(false)
    }
  }

  const approve = (o: OrderRow) => act(async () => { await rpc('fn_approve_order', { p_order: o.id }) }, 'Order approved.')
  const reject = (o: OrderRow) => {
    const reason = window.prompt('Reason for rejection:')
    if (reason === null) return
    act(async () => { await rpc('fn_reject_order', { p_order: o.id, p_reason: reason || 'Rejected by admin' }) }, 'Order rejected.')
  }
  const startEdit = (o: OrderRow) => {
    const next: Record<string, { qty: string; rate: string }> = {}
    for (const l of o.order_lines) next[l.id] = { qty: String(l.qty), rate: String(l.rate) }
    setEditLines(next)
    setEditOrderId(o.id)
  }
  const saveEdit = (o: OrderRow) => act(async () => {
    const payload = o.order_lines.map((l) => ({
      id: l.id,
      qty: Number(editLines[l.id]?.qty ?? l.qty),
      rate: Number(editLines[l.id]?.rate ?? l.rate),
    }))
    await rpc('fn_update_order', { p_order: o.id, p_lines: payload })
    setEditOrderId(null)
  }, 'Order updated.')
  const invoice = (o: OrderRow) => act(async () => {
    await rpc('fn_create_invoice', { p_order: o.id })
  }, 'GST invoice created.')
  const dispatch = (inv: InvoiceRow) => act(async () => { await rpc('fn_record_dispatch', { p_invoice: inv.id }) }, 'Dispatch recorded. Finished-goods stock reduced.')
  const recordPay = (inv: InvoiceRow) => act(async () => {
    await rpc('fn_record_payment', { p_invoice: inv.id, p_amount: Number(payAmount), p_mode: 'cash' })
    setPayOpen(null); setPayAmount('')
  }, 'Payment recorded.')
  const cancelInvoice = (inv: InvoiceRow) => {
    const reason = window.prompt('Reason for cancelling invoice (creates a credit note):')
    if (reason === null) return
    act(async () => {
      await rpc('fn_cancel_invoice', { p_invoice: inv.id, p_reason: reason || 'Cancelled by admin' })
    }, 'Invoice cancelled and credit note issued.')
  }

  const saveSettings = () => act(async () => {
    await rpc('fn_update_settings', {
      p_company_name: shopName,
      p_gstin: shopGstin,
      p_state_code: shopState,
      p_tolerance: Number(shopTolerance),
    })
  }, 'Shop profile updated.')

  const statusFilter = (o: OrderRow) => filter === 'all' || o.status === filter
  const shown = orders.filter(statusFilter)

  const outstanding = invoices
    .filter((i) => i.status !== 'cancelled')
    .reduce((a, i) => a + (i.total - (i.payments ?? []).reduce((x, p) => x + Number(p.amount), 0)), 0)

  const pendingCount = orders.filter((o) => o.status === 'submitted').length

  return (
    <div className="min-h-screen relative">
      <AppBackground accent="stone" />
      <header className="bg-gradient-to-r from-stone-900 via-stone-900 to-emerald-950 text-white px-6 py-3.5 sticky top-0 z-20 shadow-lg print:hidden">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img src={`${import.meta.env.BASE_URL}logo.png`} alt="Sri Sarvam Snacks" className="w-10 h-10 rounded-full object-contain bg-white/95 p-0.5 shrink-0" />
            <div>
              <p className="font-bold tracking-tight">{shopName} — Admin &amp; Billing</p>
              <p className="text-xs text-stone-300">Orders, GST invoices, dispatch &amp; collections</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/10 text-xs tabular-nums">
              <span className="text-stone-300">Finished Stock: <b className="text-white">{fmtQty(totalFgStock)} pkt</b></span>
              <span className="text-stone-500">|</span>
              <span className="text-stone-300">Due: <b className="text-emerald-300">Rs {money(outstanding)}</b></span>
            </div>
            <ChangePasswordButton className="hover:bg-white/15" />
            <button type="button" onClick={() => signOut().then(() => window.location.reload())} aria-label="Sign out" title="Sign out" className="p-2 rounded-xl hover:bg-white/15 transition-colors"><LogOut className="w-5 h-5" /></button>
          </div>
        </div>
      </header>

      <nav className="bg-white/80 backdrop-blur-xl border-b border-stone-200/80 px-6 sticky top-[64px] z-10 print:hidden">
        <div className="max-w-6xl mx-auto flex gap-2 py-2 overflow-x-auto">
          {([
            ['orders', `Orders${pendingCount ? ` (${pendingCount} pending)` : ''}`],
            ['invoices', `Invoices (${invoices.length})`],
            ['staff', 'Staff & Access'],
            ['settings', 'Shop Settings'],
          ] as [Tab, string][]).map(([t, label]) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all ${tab === t ? 'bg-stone-900 text-white shadow-sm' : 'text-stone-600 hover:bg-stone-100'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>

      <main className="max-w-6xl mx-auto p-6 space-y-4 print:hidden">
        {error && <Alert kind="error">{error}</Alert>}
        {success && <Alert kind="success">{success}</Alert>}

        {tab === 'orders' && (loading ? <Spinner /> : (
          <>
            <div className="flex flex-wrap gap-2">
              {['all', 'submitted', 'approved', 'invoiced', 'rejected'].map((f) => (
                <button key={f} onClick={() => setFilter(f)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border capitalize transition-all ${filter === f ? 'bg-stone-900 text-white border-stone-900 shadow-sm' : 'bg-white/90 border-stone-300 text-stone-600 hover:bg-stone-50'}`}>
                  {f}
                </button>
              ))}
            </div>
            {shown.length === 0 ? <Empty text="No orders here yet." /> :
            <div className="space-y-4">
              {shown.map((o) => {
                const total = o.order_lines.reduce((a, l) => a + Number(l.qty) * Number(l.rate), 0)
                const anyShort = o.order_lines.some((l) => (fgStockByProduct[l.product_id] ?? 0) < Number(l.qty))
                return (
                  <TiltCard key={o.id} className="p-5 space-y-3" intensity={2}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="font-bold text-stone-900">{o.customers?.name}</p>
                          <Badge status={o.status} />
                        </div>
                        <p className="text-xs text-stone-500 mt-0.5">
                          {o.app_users?.full_name} · {new Date(o.created_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} · {o.customers?.state_code === '33' ? 'Tamil Nadu (CGST+SGST)' : 'Inter-state (IGST)'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {o.status === 'submitted' && editOrderId !== o.id && <>
                          <Button variant="secondary" disabled={busy} onClick={() => startEdit(o)}><Pencil className="w-3.5 h-3.5 inline mr-1" />Edit</Button>
                          <Button variant="success" disabled={busy} onClick={() => approve(o)}>Approve</Button>
                          <Button variant="danger" disabled={busy} onClick={() => reject(o)}>Reject</Button>
                        </>}
                        {o.status === 'submitted' && editOrderId === o.id && <>
                          <Button variant="success" disabled={busy} onClick={() => saveEdit(o)}>Save</Button>
                          <Button variant="secondary" disabled={busy} onClick={() => setEditOrderId(null)}>Cancel</Button>
                        </>}
                        {o.status === 'approved' && (
                          <Button disabled={busy} onClick={() => invoice(o)}>Create GST invoice</Button>
                        )}
                      </div>
                    </div>
                    <OrderStepper status={o.status} />
                    <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead><tr className="text-left text-xs text-stone-500 border-b border-stone-100">
                        <th className="py-1.5">Product</th><th>Qty</th><th>Rate</th><th>Amount</th>
                        <th className="text-right">Stock cover</th>
                      </tr></thead>
                      <tbody>
                        {o.order_lines.map((l) => {
                          const editing = editOrderId === o.id
                          const qVal = editing ? Number(editLines[l.id]?.qty ?? l.qty) : Number(l.qty)
                          const rVal = editing ? Number(editLines[l.id]?.rate ?? l.rate) : Number(l.rate)
                          const have = fgStockByProduct[l.product_id] ?? 0
                          const short = have < qVal
                          return (
                            <tr key={l.id} className="border-b border-stone-50 tabular-nums">
                              <td className="py-2 font-medium">{l.products?.name}</td>
                              <td>
                                {editing ? (
                                  <input
                                    type="number"
                                    min="1"
                                    step="1"
                                    value={editLines[l.id]?.qty ?? ''}
                                    onChange={(e) => setEditLines((prev) => ({ ...prev, [l.id]: { ...prev[l.id], qty: e.target.value } }))}
                                    className="w-20 border border-stone-300 rounded-lg px-2 py-1 text-sm"
                                  />
                                ) : fmtQty(l.qty)}
                              </td>
                              <td>
                                {editing ? (
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={editLines[l.id]?.rate ?? ''}
                                    onChange={(e) => setEditLines((prev) => ({ ...prev, [l.id]: { ...prev[l.id], rate: e.target.value } }))}
                                    className="w-24 border border-stone-300 rounded-lg px-2 py-1 text-sm"
                                  />
                                ) : `Rs ${money(l.rate)}`}
                              </td>
                              <td>Rs {money(qVal * rVal)}</td>
                              <td className="text-right">
                                <div className="inline-flex flex-col items-end gap-1 w-36">
                                  <span className={`text-xs font-semibold ${short ? 'text-red-600' : 'text-emerald-700'}`}>
                                    {fmtQty(have)} / {fmtQty(qVal)}{short ? ` (short ${fmtQty(qVal - have)})` : ''}
                                  </span>
                                  <ProgressMeter value={have} max={Math.max(qVal, 1)} tone={short ? 'red' : 'emerald'} />
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                        <tr><td colSpan={3} /><td className="font-bold pt-2 tabular-nums">Rs {money(
                          editOrderId === o.id
                            ? o.order_lines.reduce((a, l) => a + Number(editLines[l.id]?.qty ?? l.qty) * Number(editLines[l.id]?.rate ?? l.rate), 0)
                            : total
                        )}</td><td /></tr>
                      </tbody>
                    </table>
                    </div>
                    {o.status === 'submitted' && anyShort && (
                      <Alert kind="warn">
                        Finished-goods stock does not cover this order. Approve will be blocked until production adds stock, or reject it.
                      </Alert>
                    )}
                  </TiltCard>
                )
              })}
            </div>}
          </>
        ))}

        {tab === 'invoices' && (loading ? <Spinner /> : invoices.length === 0 ? <Empty text="No invoices yet. Approve an order and create its invoice." /> : (
          <div className="space-y-4">
            {invoices.map((inv) => {
              const paid = (inv.payments ?? []).reduce((a, p) => a + Number(p.amount), 0)
              const dispatched = (inv.dispatches ?? []).length > 0
              return (
                <TiltCard key={inv.id} className="p-5 space-y-3" intensity={2}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-bold text-stone-900 font-mono">{inv.invoice_no}</p>
                        <Badge status={inv.status} />
                      </div>
                      <p className="text-xs text-stone-500 mt-0.5">{inv.customers?.name} · GSTIN {inv.customers?.gstin ?? '-'} · {dateStr(inv.created_at)}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="secondary" onClick={() => setPrintInv(inv)}><Printer className="w-4 h-4 mr-1 inline" /> View / PDF</Button>
                      {inv.status !== 'cancelled' && !dispatched && <Button disabled={busy} onClick={() => dispatch(inv)}>Record dispatch</Button>}
                      {inv.status !== 'cancelled' && paid < inv.total && <Button variant="secondary" onClick={() => { setPayOpen(inv.id); setPayAmount(String(Math.round((inv.total - paid) * 100) / 100)) }}>Record payment</Button>}
                      {inv.status !== 'cancelled' && paid === 0 && <Button variant="danger" disabled={busy} onClick={() => cancelInvoice(inv)}>Cancel (Credit Note)</Button>}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 p-3 rounded-xl bg-stone-50/90 border border-stone-100 text-sm tabular-nums">
                    <div><p className="text-xs text-stone-500">Taxable</p><p className="font-semibold">Rs {money(inv.taxable)}</p></div>
                    <div><p className="text-xs text-stone-500">CGST</p><p className="font-semibold">Rs {money(inv.cgst)}</p></div>
                    <div><p className="text-xs text-stone-500">SGST</p><p className="font-semibold">Rs {money(inv.sgst)}</p></div>
                    <div><p className="text-xs text-stone-500">IGST</p><p className="font-semibold">Rs {money(inv.igst)}</p></div>
                    <div><p className="text-xs text-stone-500">Total</p><p className="font-extrabold text-stone-900">Rs {money(inv.total)}</p></div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs text-stone-500 tabular-nums">
                      <span>Received: Rs {money(paid)}</span>
                      <span>Outstanding: <b className="text-stone-900">Rs {money(inv.total - paid)}</b></span>
                    </div>
                    <ProgressMeter value={paid} max={Math.max(inv.total, 1)} tone={paid >= inv.total ? 'emerald' : 'sky'} />
                  </div>
                  {payOpen === inv.id && (
                    <div className="mt-2 flex items-center gap-2">
                      <input value={payAmount} onChange={(e) => setPayAmount(e.target.value)} className="border border-stone-300 rounded-xl px-3 py-2 text-sm w-40" placeholder="Amount" />
                      <Button disabled={busy} onClick={() => recordPay(inv)}>Save payment</Button>
                      <Button variant="secondary" onClick={() => setPayOpen(null)}>Cancel</Button>
                    </div>
                  )}
                </TiltCard>
              )
            })}
          </div>
        ))}

        {tab === 'staff' && <StaffManagement />}

        {tab === 'settings' && (
          <TiltCard className="p-6 max-w-xl space-y-4" intensity={2}>
            <div>
              <h3 className="font-bold text-stone-900">Shop &amp; GST Configuration</h3>
              <p className="text-xs text-stone-500 mt-0.5">Printed on tax invoices and used for intra-state vs inter-state GST &amp; variance alerts.</p>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Shop / Company Name</label>
                <input value={shopName} onChange={(e) => setShopName(e.target.value)} className="w-full border border-stone-300 rounded-xl px-3 py-2 text-sm bg-white" />
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">GSTIN</label>
                  <input value={shopGstin} onChange={(e) => setShopGstin(e.target.value)} className="w-full border border-stone-300 rounded-xl px-3 py-2 text-sm font-mono bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">Home State Code (e.g. 33 = TN)</label>
                  <input value={shopState} onChange={(e) => setShopState(e.target.value)} className="w-full border border-stone-300 rounded-xl px-3 py-2 text-sm font-mono bg-white" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Production Variance Tolerance (%)</label>
                <input type="number" step="0.5" value={shopTolerance} onChange={(e) => setShopTolerance(e.target.value)} className="w-40 border border-stone-300 rounded-xl px-3 py-2 text-sm bg-white" />
              </div>
              <Button disabled={busy} onClick={saveSettings}>Save shop settings</Button>
            </div>
          </TiltCard>
        )}
      </main>

      {printInv && <InvoicePrint invoice={printInv} onClose={() => setPrintInv(null)} />}
    </div>
  )
}

function InvoicePrint({ invoice, onClose }: { invoice: InvoiceRow; onClose: () => void }) {
  const [company, setCompany] = useState<{ company_name: string; gstin: string; state_code: string } | null>(null)
  useEffect(() => {
    supabase.from('settings').select('company_name, gstin, state_code').eq('id', 1).maybeSingle().then(({ data }) => setCompany(data))
  }, [])
  const paid = (invoice.payments ?? []).reduce((a, p) => a + Number(p.amount), 0)
  const inter = Number(invoice.igst) > 0
  return (
    <div className="fixed inset-0 bg-black/50 z-50 overflow-auto p-4 print:bg-white print:static">
      <div className="max-w-2xl mx-auto bg-white rounded-xl shadow-lg print:shadow-none" id="invoice-print">
        <div className="p-8">
          <div className="flex justify-between items-start border-b-2 border-stone-900 pb-4">
            <div className="flex items-center gap-3">
              <img src={`${import.meta.env.BASE_URL}logo.png`} alt="Sri Sarvam Snacks" className="w-14 h-14 rounded-full object-contain shrink-0" />
              <div>
                <h2 className="text-xl font-bold">{company?.company_name ?? 'Sri Sarvam Snacks'}</h2>
                <p className="text-sm text-stone-600">Manufacturer of South Indian snacks</p>
                <p className="text-sm text-stone-600">GSTIN: {company?.gstin}</p>
              </div>
            </div>
            <div className="text-right">
              <p className="font-bold text-emerald-800">TAX INVOICE</p>
              <p className="text-sm">No: {invoice.invoice_no}</p>
              <p className="text-sm">Date: {dateStr(invoice.created_at)}</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 py-4 text-sm">
            <div>
              <p className="font-semibold">Bill To</p>
              <p>{invoice.customers?.name}</p>
              <p className="text-stone-600">GSTIN: {invoice.customers?.gstin ?? 'Unregistered'}</p>
            </div>
            <div className="text-right">
              <p className="font-semibold">Place of Supply</p>
              <p>State {invoice.place_of_supply}</p>
              <p className="text-stone-600">{inter ? 'IGST (inter-state)' : 'CGST + SGST (intra-state)'}</p>
            </div>
          </div>
          <table className="w-full text-sm border border-stone-200">
            <thead><tr className="bg-stone-50 text-left">
              <th className="p-2">#</th><th>Description</th><th>HSN</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Taxable</th>
            </tr></thead>
            <tbody>
              {invoice.invoice_lines.map((l, i) => (
                <tr key={i} className="border-t border-stone-100">
                  <td className="p-2">{i + 1}</td><td>{l.products?.name}</td><td>{l.hsn}</td>
                  <td className="text-right">{fmtQty(l.qty)}</td><td className="text-right">Rs {money(l.rate)}</td><td className="text-right">Rs {money(l.taxable)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
            {(() => {
              const core = `FIQ|${invoice.invoice_no}|${company?.gstin ?? '33AABCS1429B1ZX'}|${invoice.customers?.gstin ?? 'URD'}|${Number(invoice.total).toFixed(2)}|${invoice.place_of_supply}`
              const sig = sha256Hex(core).slice(0, 10)
              const qrPayload = `${core}|${sig}`
              return (
                <div className="flex items-center gap-3 border border-stone-200 rounded-lg p-2.5 bg-stone-50">
                  <img src={qrSvgDataUrl(qrPayload)} alt="Invoice verification QR" className="w-20 h-20 rounded" />
                  <div className="text-xs text-stone-600 space-y-0.5">
                    <p className="font-semibold text-stone-800">Verified GST Invoice QR</p>
                    <p>Scan to verify authenticity</p>
                    <p className="font-mono text-[11px] text-stone-500">SIG: {sig}</p>
                  </div>
                </div>
              )
            })()}
            <div className="w-64 text-sm space-y-1 ml-auto">
              <div className="flex justify-between"><span>Taxable value</span><span>Rs {money(invoice.taxable)}</span></div>
              {inter ? (
                <div className="flex justify-between"><span>IGST</span><span>Rs {money(invoice.igst)}</span></div>
              ) : <>
                <div className="flex justify-between"><span>CGST</span><span>Rs {money(invoice.cgst)}</span></div>
                <div className="flex justify-between"><span>SGST</span><span>Rs {money(invoice.sgst)}</span></div>
              </>}
              <div className="flex justify-between font-bold border-t border-stone-300 pt-1"><span>Total</span><span>Rs {money(invoice.total)}</span></div>
              <div className="flex justify-between text-stone-600"><span>Received</span><span>Rs {money(paid)}</span></div>
              <div className="flex justify-between font-medium"><span>Balance due</span><span>Rs {money(invoice.total - paid)}</span></div>
            </div>
          </div>
          <p className="mt-8 text-xs text-stone-500">This is a computer-generated tax invoice. Goods once dispatched are subject to return policy of the company.</p>
        </div>
        <div className="p-4 border-t border-stone-200 flex flex-wrap justify-end gap-2 print:hidden">
          {(() => {
            const shareText = [
              `Tax Invoice ${invoice.invoice_no} (${company?.company_name ?? 'Sri Sarvam Snacks'})`,
              `Customer: ${invoice.customers?.name ?? '-'}`,
              `Date: ${dateStr(invoice.created_at)}`,
              ...invoice.invoice_lines.map((l) => `- ${l.products?.name ?? 'Item'} x ${fmtQty(l.qty)} = Rs ${money(l.taxable)}`),
              `Taxable: Rs ${money(invoice.taxable)}`,
              inter ? `IGST: Rs ${money(invoice.igst)}` : `CGST: Rs ${money(invoice.cgst)}, SGST: Rs ${money(invoice.sgst)}`,
              `Total: Rs ${money(invoice.total)} | Received: Rs ${money(paid)} | Balance Due: Rs ${money(invoice.total - paid)}`,
            ].join('\n')
            const waUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`
            const mailUrl = `mailto:?subject=${encodeURIComponent(`Invoice ${invoice.invoice_no} - ${company?.company_name ?? 'Sri Sarvam Snacks'}`)}&body=${encodeURIComponent(shareText)}`
            return (
              <>
                <a href={waUrl} target="_blank" rel="noreferrer" className="px-4 py-2 rounded-lg text-sm font-medium bg-green-600 text-white hover:bg-green-700 inline-flex items-center gap-1">
                  <Share2 className="w-4 h-4" /> WhatsApp
                </a>
                <a href={mailUrl} className="px-4 py-2 rounded-lg text-sm font-medium bg-white text-stone-700 border border-stone-300 hover:bg-stone-50 inline-flex items-center gap-1">
                  <Mail className="w-4 h-4" /> Email
                </a>
              </>
            )
          })()}
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button onClick={() => window.print()}>Print / Save as PDF</Button>
        </div>
      </div>
    </div>
  )
}
