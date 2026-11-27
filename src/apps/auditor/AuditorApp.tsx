import { useEffect, useState, useCallback } from 'react'
import { supabase, signOut } from '@/lib/supabase'
import { money, qty as fmtQty, pct, dateStr, dateTimeStr, downloadCSV } from '@/lib/format'
import { AppBackground, Badge, Card, CardHeader, Button, Alert, Spinner, Empty } from '@/components/ui'
import { LogOut, Download, Printer, ShieldCheck, ShieldAlert } from 'lucide-react'
import { computeMovementHash } from '@/lib/sha256'
import { ChangePasswordButton } from '@/components/ChangePasswordModal'

type Tab = 'sales' | 'gst' | 'purchase' | 'stock' | 'ledger' | 'production' | 'collections' | 'audit'

const TABS: { id: Tab; label: string }[] = [
  { id: 'sales', label: 'Sales Register' },
  { id: 'gst', label: 'GST Summary' },
  { id: 'purchase', label: 'Purchase Register' },
  { id: 'stock', label: 'Stock Summary' },
  { id: 'ledger', label: 'Stock Ledger' },
  { id: 'production', label: 'Production' },
  { id: 'collections', label: 'Collections & Outstanding' },
  { id: 'audit', label: 'Audit Trail' },
]

function monthStart(): string {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10)
}
function today(): string {
  return new Date().toISOString().slice(0, 10)
}

export function AuditorApp() {
  const [tab, setTab] = useState<Tab>('sales')
  const [from, setFrom] = useState(monthStart())
  const [to, setTo] = useState(today())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [sales, setSales] = useState<Record<string, unknown>[]>([])
  const [purchases, setPurchases] = useState<Record<string, unknown>[]>([])
  const [ledger, setLedger] = useState<Record<string, unknown>[]>([])
  const [runs, setRuns] = useState<Record<string, unknown>[]>([])
  const [payments, setPayments] = useState<Record<string, unknown>[]>([])
  const [auditLogs, setAuditLogs] = useState<Record<string, unknown>[]>([])
  const [items, setItems] = useState<{ id: string; name: string; type: string; base_unit: string; avg_cost: number }[]>([])

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const invFrom = `${from}T00:00:00Z`, invTo = `${to}T23:59:59Z`
      const [sRes, pRes, lRes, rRes, payRes, aRes, iRes] = await Promise.all([
        supabase.from('invoices').select('*, customers(name, gstin, state_code), invoice_lines(*, products(name))').gte('created_at', invFrom).lte('created_at', invTo).order('invoice_no'),
        supabase.from('purchases').select('*, suppliers(name), purchase_lines(*, items(name, base_unit))').gte('purchase_date', from).lte('purchase_date', to).order('purchase_date'),
        supabase.from('stock_movements').select('*, items(name, base_unit, type)').gte('created_at', invFrom).lte('created_at', invTo).order('created_at'),
        supabase.from('production_runs').select('*, products(name), production_run_lines(*, items(name, base_unit))').gte('run_date', from).lte('run_date', to).order('run_date'),
        supabase.from('payments').select('*, customers(name), invoices(invoice_no)').gte('payment_date', from).lte('payment_date', to).order('payment_date'),
        supabase.from('audit_log').select('*, app_users(full_name, username, role)').gte('created_at', invFrom).lte('created_at', invTo).order('created_at', { ascending: false }).limit(200),
        supabase.from('items').select('id, name, type, base_unit, avg_cost'),
      ])
      setSales(sRes.data ?? [])
      setPurchases(pRes.data ?? [])
      setLedger(lRes.data ?? [])
      setRuns(rRes.data ?? [])
      setPayments(payRes.data ?? [])
      setAuditLogs(aRes.data ?? [])
      setItems(iRes.data ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load reports')
    } finally {
      setLoading(false)
    }
  }, [from, to])

  useEffect(() => { load() }, [load])

  const exportRows = (filename: string, header: string[], rows: (string | number)[][]) => {
    downloadCSV(filename, [header, ...rows])
  }

  // derived report data (exclude cancelled invoices from active sales/GST figures)
  const activeSales = sales.filter((inv) => String(inv.status) !== 'cancelled')
  const salesRows = activeSales.flatMap((inv) =>
    ((inv.invoice_lines as Record<string, unknown>[]) ?? []).map((l) => [
      String(inv.invoice_no), dateStr(String(inv.created_at).slice(0, 10)),
      String((inv.customers as Record<string, unknown>)?.name ?? ''),
      String((l.products as Record<string, unknown>)?.name ?? ''),
      String(l.hsn ?? ''), fmtQty(Number(l.qty)), money(Number(l.rate)),
      money(Number(l.taxable)), money(Number(l.cgst)), money(Number(l.sgst)), money(Number(l.igst)),
    ]),
  )
  const customerWiseSales = Array.from(
    activeSales.reduce((acc, inv) => {
      const name = String((inv.customers as Record<string, unknown>)?.name ?? 'Customer')
      const cur = acc.get(name) ?? { name, invoices: 0, taxable: 0, tax: 0, total: 0 }
      cur.invoices += 1
      cur.taxable += Number(inv.taxable)
      cur.tax += Number(inv.cgst) + Number(inv.sgst) + Number(inv.igst)
      cur.total += Number(inv.total)
      acc.set(name, cur)
      return acc
    }, new Map<string, { name: string; invoices: number; taxable: number; tax: number; total: number }>()).values(),
  ).sort((a, b) => b.total - a.total)

  const productWiseSales = Array.from(
    activeSales.flatMap((inv) => (inv.invoice_lines as Record<string, unknown>[]) ?? []).reduce((acc, l) => {
      const name = String((l.products as Record<string, unknown>)?.name ?? 'Product')
      const cur = acc.get(name) ?? { name, qty: 0, taxable: 0, tax: 0 }
      cur.qty += Number(l.qty)
      cur.taxable += Number(l.taxable)
      cur.tax += Number(l.cgst) + Number(l.sgst) + Number(l.igst)
      acc.set(name, cur)
      return acc
    }, new Map<string, { name: string; qty: number; taxable: number; tax: number }>()).values(),
  ).sort((a, b) => b.taxable - a.taxable)

  const gstTotals = activeSales.reduce<{ taxable: number; cgst: number; sgst: number; igst: number; total: number }>(
    (a, i) => ({
      taxable: a.taxable + Number(i.taxable), cgst: a.cgst + Number(i.cgst),
      sgst: a.sgst + Number(i.sgst), igst: a.igst + Number(i.igst), total: a.total + Number(i.total),
    }),
    { taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 },
  )
  // ageing uses all invoices, not just the period
  const [allInvoices, setAllInvoices] = useState<Record<string, unknown>[]>([])
  useEffect(() => {
    supabase.from('invoices').select('*, customers(name), payments(amount)').neq('status', 'cancelled').then(({ data }) => setAllInvoices(data ?? []))
  }, [sales])
  const ageing = allInvoices.map((inv) => {
    const days = Math.floor((Date.now() - new Date(String(inv.created_at)).getTime()) / 86400000)
    const paid = ((inv.payments as Record<string, unknown>[]) ?? []).reduce((a, p) => a + Number(p.amount), 0)
    const due = Number(inv.total) - paid
    return { inv, days, due, name: String((inv.customers as Record<string, unknown>)?.name ?? '') }
  }).filter((x) => x.due > 0.005)

  const ageingByCustomer = Array.from(
    ageing.reduce((acc, x) => {
      const cur = acc.get(x.name) ?? { name: x.name, d0_30: 0, d31_60: 0, d61_90: 0, d90p: 0, total: 0 }
      if (x.days <= 30) cur.d0_30 += x.due
      else if (x.days <= 60) cur.d31_60 += x.due
      else if (x.days <= 90) cur.d61_90 += x.due
      else cur.d90p += x.due
      cur.total += x.due
      acc.set(x.name, cur)
      return acc
    }, new Map<string, { name: string; d0_30: number; d31_60: number; d61_90: number; d90p: number; total: number }>()).values(),
  ).sort((a, b) => b.total - a.total)

  // full-ledger balances & SHA-256 tamper-proof chain verification
  interface MoveChainRow {
    id: string; item_id: string; qty: number; rate: number; movement_type: string;
    source_type: string; source_id: string | null; created_at: string;
    prev_hash?: string | null; row_hash?: string | null;
  }
  const [allMoves, setAllMoves] = useState<MoveChainRow[]>([])
  const [chainReport, setChainReport] = useState<{ ok: boolean; msg: string } | null>(null)
  useEffect(() => {
    supabase
      .from('stock_movements')
      .select('id, item_id, qty, rate, movement_type, source_type, source_id, created_at, prev_hash, row_hash')
      .order('created_at')
      .order('id')
      .then(({ data }) => setAllMoves((data ?? []) as MoveChainRow[]))
  }, [ledger])

  const verifyHashChain = () => {
    if (allMoves.length === 0) {
      setChainReport({ ok: true, msg: 'Ledger is empty.' })
      return
    }
    let expectedPrev = 'GENESIS'
    for (let i = 0; i < allMoves.length; i++) {
      const m = allMoves[i]
      const expectedHash = computeMovementHash({
        prev_hash: expectedPrev,
        item_id: m.item_id,
        qty: m.qty,
        rate: m.rate,
        movement_type: m.movement_type,
        source_type: m.source_type,
        source_id: m.source_id,
        created_at: m.created_at,
      })
      if (m.prev_hash !== expectedPrev || m.row_hash !== expectedHash) {
        setChainReport({
          ok: false,
          msg: `TAMPER DETECTED at movement #${i + 1} (${m.id.slice(0, 8)}): hash chain mismatch!`,
        })
        return
      }
      expectedPrev = m.row_hash
    }
    setChainReport({
      ok: true,
      msg: `VERIFIED: ${allMoves.length} movement(s) cryptographically linked from GENESIS (0 tampered, tip #${expectedPrev.slice(0, 10)})`,
    })
  }

  return (
    <div className="min-h-screen relative print:bg-white">
      <AppBackground accent="slate" />
      <header className="bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white px-6 py-3.5 sticky top-0 z-20 shadow-lg print:hidden">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img src={`${import.meta.env.BASE_URL}logo.png`} alt="Sri Sarvam Snacks" className="w-10 h-10 rounded-full object-contain bg-white/95 p-0.5 shrink-0" />
            <div>
              <p className="font-bold tracking-tight">Sri Sarvam Snacks · Accounts &amp; Audit</p>
              <p className="text-xs text-slate-300">Read-only · SHA-256 verifiable stock ledger &amp; GST registers</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <ChangePasswordButton className="hover:bg-white/15 rounded-xl" />
            <button type="button" onClick={() => signOut().then(() => window.location.reload())} aria-label="Sign out" title="Sign out" className="p-2 rounded-xl hover:bg-white/15 transition-colors"><LogOut className="w-5 h-5" /></button>
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto p-6 space-y-4">
        <Card className="p-4 flex flex-wrap items-end gap-4 print:hidden">
          <div>
            <label className="block text-xs font-semibold text-stone-600 mb-1">From</label>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="border border-stone-300 rounded-xl px-3 py-2 text-sm bg-white" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-stone-600 mb-1">To</label>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="border border-stone-300 rounded-xl px-3 py-2 text-sm bg-white" />
          </div>
          <Button variant="secondary" onClick={load}>Refresh</Button>
          <Button variant="secondary" onClick={() => window.print()}><Printer className="w-4 h-4 inline mr-1" />Print / PDF</Button>
        </Card>

        <nav className="flex gap-1.5 flex-wrap print:hidden">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 rounded-xl text-sm font-semibold transition-all ${tab === t.id ? 'bg-slate-900 text-white shadow-sm' : 'bg-white/90 border border-stone-200 text-stone-600 hover:bg-stone-50'}`}>
              {t.label}
            </button>
          ))}
        </nav>

        {error && <Alert kind="error">{error}</Alert>}
        {loading && <Spinner />}

        {!loading && (
          <>
            {tab === 'sales' && (
              <div className="space-y-4">
                <Card>
                  <CardHeader title="Sales register" subtitle={`${activeSales.length} active invoice(s) in period`} action={
                    <Button variant="secondary" onClick={() => exportRows('sales-register.csv', ['Invoice', 'Date', 'Customer', 'Product', 'HSN', 'Qty', 'Rate', 'Taxable', 'CGST', 'SGST', 'IGST'], salesRows)}>
                      <Download className="w-4 h-4 inline mr-1" />CSV
                    </Button>
                  } />
                  {salesRows.length === 0 ? <Empty text="No invoices in this period." /> : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead><tr className="text-left text-xs text-stone-500 border-b border-stone-100">
                          {['Invoice', 'Date', 'Customer', 'Product', 'HSN', 'Qty', 'Rate', 'Taxable', 'CGST', 'SGST', 'IGST'].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}
                        </tr></thead>
                        <tbody>{salesRows.map((r, i) => (
                          <tr key={i} className="border-b border-stone-50">{r.map((c, j) => <td key={j} className="px-3 py-2">{c}</td>)}</tr>
                        ))}</tbody>
                      </table>
                    </div>
                  )}
                </Card>

                <div className="grid md:grid-cols-2 gap-4">
                  <Card>
                    <CardHeader title="Customer-wise sales" action={
                      <Button variant="secondary" onClick={() => exportRows('customer-sales.csv', ['Customer', 'Invoices', 'Taxable', 'Tax', 'Total'],
                        customerWiseSales.map((c) => [c.name, c.invoices, money(c.taxable), money(c.tax), money(c.total)]))}>
                        <Download className="w-4 h-4 inline mr-1" />CSV
                      </Button>
                    } />
                    {customerWiseSales.length === 0 ? <Empty text="No customer sales in period." /> : (
                      <table className="w-full text-sm">
                        <thead><tr className="text-left text-xs text-stone-500 border-b border-stone-100">
                          <th className="px-4 py-2">Customer</th><th className="text-right">Invoices</th><th className="text-right">Taxable</th><th className="text-right px-4">Total</th>
                        </tr></thead>
                        <tbody>
                          {customerWiseSales.map((c) => (
                            <tr key={c.name} className="border-b border-stone-50">
                              <td className="px-4 py-2 font-medium">{c.name}</td>
                              <td className="text-right">{c.invoices}</td>
                              <td className="text-right">Rs {money(c.taxable)}</td>
                              <td className="text-right px-4 font-semibold">Rs {money(c.total)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </Card>

                  <Card>
                    <CardHeader title="Product-wise sales" action={
                      <Button variant="secondary" onClick={() => exportRows('product-sales.csv', ['Product', 'Qty', 'Taxable', 'Tax'],
                        productWiseSales.map((p) => [p.name, fmtQty(p.qty), money(p.taxable), money(p.tax)]))}>
                        <Download className="w-4 h-4 inline mr-1" />CSV
                      </Button>
                    } />
                    {productWiseSales.length === 0 ? <Empty text="No product sales in period." /> : (
                      <table className="w-full text-sm">
                        <thead><tr className="text-left text-xs text-stone-500 border-b border-stone-100">
                          <th className="px-4 py-2">Product</th><th className="text-right">Qty</th><th className="text-right">Taxable</th><th className="text-right px-4">GST</th>
                        </tr></thead>
                        <tbody>
                          {productWiseSales.map((p) => (
                            <tr key={p.name} className="border-b border-stone-50">
                              <td className="px-4 py-2 font-medium">{p.name}</td>
                              <td className="text-right">{fmtQty(p.qty)}</td>
                              <td className="text-right font-semibold">Rs {money(p.taxable)}</td>
                              <td className="text-right px-4">Rs {money(p.tax)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </Card>
                </div>
              </div>
            )}

            {tab === 'gst' && (
              <div className="space-y-4">
                <Card>
                  <CardHeader title="GSTR-1 style summary (outward supplies)" subtitle="Rate-wise taxable value and tax, split by supply type" />
                  <div className="p-4 grid grid-cols-2 md:grid-cols-5 gap-4 text-sm">
                    <div><p className="text-xs text-stone-500">Taxable value</p><p className="font-bold text-lg">Rs {money(gstTotals.taxable)}</p></div>
                    <div><p className="text-xs text-stone-500">CGST</p><p className="font-bold text-lg">Rs {money(gstTotals.cgst)}</p></div>
                    <div><p className="text-xs text-stone-500">SGST</p><p className="font-bold text-lg">Rs {money(gstTotals.sgst)}</p></div>
                    <div><p className="text-xs text-stone-500">IGST</p><p className="font-bold text-lg">Rs {money(gstTotals.igst)}</p></div>
                    <div><p className="text-xs text-stone-500">Total tax</p><p className="font-bold text-lg">Rs {money(gstTotals.cgst + gstTotals.sgst + gstTotals.igst)}</p></div>
                  </div>
                </Card>
                <Card>
                  <CardHeader title="Invoice-wise detail" action={
                    <Button variant="secondary" onClick={() => exportRows('gst-summary.csv', ['Invoice', 'Customer', 'Type', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
                      activeSales.map((i) => [String(i.invoice_no), String((i.customers as Record<string, unknown>)?.name ?? ''),
                        Number(i.igst) > 0 ? 'Inter-state (IGST)' : 'Intra-state (CGST+SGST)',
                        money(Number(i.taxable)), money(Number(i.cgst)), money(Number(i.sgst)), money(Number(i.igst)), money(Number(i.total))]))}>
                    <Download className="w-4 h-4 inline mr-1" />CSV
                  </Button>
                } />
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-xs text-stone-500 border-b border-stone-100">
                      <th className="px-4 py-2">Invoice</th><th>Customer</th><th>Type</th><th className="text-right">Taxable</th><th className="text-right">CGST</th><th className="text-right">SGST</th><th className="text-right">IGST</th><th className="text-right">Total</th>
                    </tr></thead>
                    <tbody>
                      {activeSales.map((i) => (
                        <tr key={String(i.id)} className="border-b border-stone-50">
                          <td className="px-4 py-2">{String(i.invoice_no)}</td>
                          <td>{String((i.customers as Record<string, unknown>)?.name ?? '')}</td>
                          <td>{Number(i.igst) > 0 ? 'IGST' : 'CGST+SGST'}</td>
                          <td className="text-right">{money(Number(i.taxable))}</td>
                          <td className="text-right">{money(Number(i.cgst))}</td>
                          <td className="text-right">{money(Number(i.sgst))}</td>
                          <td className="text-right">{money(Number(i.igst))}</td>
                          <td className="text-right font-medium">{money(Number(i.total))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              </div>
            )}

            {tab === 'purchase' && (
              <Card>
                <CardHeader title="Purchase register" subtitle={`${purchases.length} purchase(s) in period`} action={
                  <Button variant="secondary" onClick={() => exportRows('purchase-register.csv', ['Date', 'Supplier', 'Item', 'Qty', 'Rate', 'Amount'],
                    purchases.flatMap((p) => ((p.purchase_lines as Record<string, unknown>[]) ?? []).map((l) => [
                      dateStr(String(p.purchase_date)), String((p.suppliers as Record<string, unknown>)?.name ?? '-'),
                      String((l.items as Record<string, unknown>)?.name ?? ''), fmtQty(Number(l.qty)), money(Number(l.rate)), money(Number(l.amount))])))}>
                    <Download className="w-4 h-4 inline mr-1" />CSV
                  </Button>
                } />
                {purchases.length === 0 ? <Empty text="No purchases in this period." /> : (
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-xs text-stone-500 border-b border-stone-100">
                      <th className="px-4 py-2">Date</th><th>Supplier</th><th>Item</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Amount</th>
                    </tr></thead>
                    <tbody>
                      {purchases.flatMap((p) => ((p.purchase_lines as Record<string, unknown>[]) ?? []).map((l, i) => (
                        <tr key={String(p.id) + String(i)} className="border-b border-stone-50">
                          <td className="px-4 py-2">{dateStr(String(p.purchase_date))}</td>
                          <td>{String((p.suppliers as Record<string, unknown>)?.name ?? '-')}</td>
                          <td>{String((l.items as Record<string, unknown>)?.name ?? '')}</td>
                          <td className="text-right">{fmtQty(Number(l.qty))}</td>
                          <td className="text-right">{money(Number(l.rate))}</td>
                          <td className="text-right">{money(Number(l.amount))}</td>
                        </tr>
                      )))}
                    </tbody>
                  </table>
                )}
              </Card>
            )}

            {tab === 'stock' && (
              <Card>
                <CardHeader title="Stock summary" subtitle="Closing balance of every item = sum of all ledger movements" action={
                  <Button variant="secondary" onClick={() => exportRows('stock-summary.csv', ['Item', 'Type', 'Balance', 'Unit', 'Avg cost'],
                    items.map((it) => [it.name, it.type, fmtQty(allMoves.filter((m) => m.item_id === it.id).reduce((a, m) => a + Number(m.qty), 0)), it.base_unit, money(Number(it.avg_cost))]))}>
                    <Download className="w-4 h-4 inline mr-1" />CSV
                  </Button>
                } />
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-stone-500 border-b border-stone-100">
                    <th className="px-4 py-2">Item</th><th>Type</th><th className="text-right">Closing balance</th><th className="text-right">Avg cost</th>
                  </tr></thead>
                  <tbody>
                    {items.map((it) => {
                      const bal = allMoves.filter((m) => m.item_id === it.id).reduce((a, m) => a + Number(m.qty), 0)
                      return (
                        <tr key={it.id} className="border-b border-stone-50">
                          <td className="px-4 py-2 font-medium">{it.name}</td>
                          <td className="capitalize">{it.type}</td>
                          <td className="text-right">{fmtQty(bal)} {it.base_unit}</td>
                          <td className="text-right">Rs {money(Number(it.avg_cost))}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </Card>
            )}

            {tab === 'ledger' && (
              <Card>
                <CardHeader title="Stock ledger" subtitle="Every movement with its source document and SHA-256 hash chain - append only" action={
                  <div className="flex items-center gap-2">
                    <Button variant="secondary" onClick={verifyHashChain}>
                      <ShieldCheck className="w-4 h-4 inline mr-1" />Verify SHA-256 Chain
                    </Button>
                    <Button variant="secondary" onClick={() => exportRows('stock-ledger.csv', ['Date', 'Item', 'Type', 'Movement', 'Qty', 'Rate', 'Source', 'Batch', 'Expiry', 'SHA256'],
                      ledger.map((m) => [dateTimeStr(String(m.created_at)), String((m.items as Record<string, unknown>)?.name ?? ''),
                        String((m.items as Record<string, unknown>)?.type ?? ''), String(m.movement_type), fmtQty(Number(m.qty)), money(Number(m.rate)), String(m.source_type), String(m.batch_no ?? ''), m.expiry_date ? dateStr(String(m.expiry_date)) : '', String(m.row_hash ?? '')]))}>
                      <Download className="w-4 h-4 inline mr-1" />CSV
                    </Button>
                  </div>
                } />
                {chainReport && (
                  <div className="px-4 pt-3">
                    <Alert kind={chainReport.ok ? 'success' : 'error'}>
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        {chainReport.ok ? <ShieldCheck className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
                        {chainReport.msg}
                      </span>
                    </Alert>
                  </div>
                )}
                {ledger.length === 0 ? <Empty text="No movements in this period." /> : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead><tr className="text-left text-xs text-stone-500 border-b border-stone-100">
                        {['Date', 'Item', 'Movement', 'Qty', 'Rate', 'Source', 'Batch / Expiry', 'Hash'].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}
                      </tr></thead>
                      <tbody>
                        {ledger.map((m) => (
                          <tr key={String(m.id)} className="border-b border-stone-50">
                            <td className="px-3 py-2">{dateTimeStr(String(m.created_at))}</td>
                            <td>{String((m.items as Record<string, unknown>)?.name ?? '')}</td>
                            <td className="capitalize">{String(m.movement_type).replace('_', ' ')}</td>
                            <td className={`text-right font-medium ${Number(m.qty) < 0 ? 'text-red-600' : 'text-green-700'}`}>{fmtQty(Number(m.qty))}</td>
                            <td className="text-right">{money(Number(m.rate))}</td>
                            <td className="capitalize">{String(m.source_type).replace('_', ' ')}</td>
                            <td className="px-3 text-xs text-stone-500">
                              {m.batch_no ? String(m.batch_no) : '-'}
                              {m.expiry_date ? ` (Exp ${dateStr(String(m.expiry_date))})` : ''}
                            </td>
                            <td className="px-3 font-mono text-xs text-stone-500" title={String(m.row_hash ?? '')}>
                              {m.row_hash ? `#${String(m.row_hash).slice(0, 8)}` : '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            )}

            {tab === 'production' && (
              <Card>
                <CardHeader title="Production report - planned vs actual" subtitle={`${runs.length} run(s) in period`} action={
                  <Button variant="secondary" onClick={() => exportRows('production-report.csv', ['Run', 'Date', 'Product', 'Material', 'Planned', 'Actual', 'Variance %', 'Flagged', 'Yield expected', 'Yield actual', 'Cost/packet'],
                    runs.flatMap((r) => ((r.production_run_lines as Record<string, unknown>[]) ?? []).map((l) => [
                      String(r.run_no), dateStr(String(r.run_date)), String((r.products as Record<string, unknown>)?.name ?? ''),
                      String((l.items as Record<string, unknown>)?.name ?? ''), fmtQty(Number(l.planned_qty)), fmtQty(Number(l.actual_qty)),
                      Number(l.variance_pct).toFixed(2), l.flagged ? 'FLAGGED' : 'ok',
                      fmtQty(Number(r.expected_output)), fmtQty(Number(r.actual_good_output)), money(Number(r.cost_per_packet))])))}>
                    <Download className="w-4 h-4 inline mr-1" />CSV
                  </Button>
                } />
                {runs.length === 0 ? <Empty text="No production runs in this period." /> : (
                  <div className="space-y-4 p-4">
                    {runs.map((r) => {
                      const yv = Number(r.expected_output) === 0 ? 0 : ((Number(r.actual_good_output) - Number(r.expected_output)) / Number(r.expected_output)) * 100
                      return (
                        <div key={String(r.id)} className="border border-stone-200 rounded-lg p-4">
                          <div className="flex justify-between text-sm font-medium">
                            <span>{String(r.run_no)} - {String((r.products as Record<string, unknown>)?.name ?? '')}</span>
                            <span>Cost/packet: Rs {money(Number(r.cost_per_packet))}</span>
                          </div>
                          <p className="text-xs text-stone-500 mt-1">
                            Yield: {fmtQty(Number(r.actual_good_output))} vs {fmtQty(Number(r.expected_output))} expected ({pct(yv)}{Math.abs(yv) > 3 ? ' FLAGGED' : ''}) · Damaged: {fmtQty(Number(r.damaged_packets))} · Overheads: Rs {money(Number(r.labour_cost) + Number(r.power_gas_cost) + Number(r.other_cost))}
                          </p>
                          <table className="mt-2 w-full text-sm">
                            <tbody>
                              {((r.production_run_lines as Record<string, unknown>[]) ?? []).map((l, i) => (
                                <tr key={i}>
                                  <td className="py-1">{String((l.items as Record<string, unknown>)?.name ?? '')}</td>
                                  <td className="text-right">plan {fmtQty(Number(l.planned_qty))}</td>
                                  <td className="text-right">actual {fmtQty(Number(l.actual_qty))}</td>
                                  <td className={`text-right ${l.flagged ? 'text-red-600 font-semibold' : ''}`}>{pct(Number(l.variance_pct))}{l.flagged ? ' FLAGGED' : ''}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )
                    })}
                  </div>
                )}
              </Card>
            )}

            {tab === 'collections' && (
              <div className="space-y-4">
                <Card>
                  <CardHeader title="Collections in period" action={
                    <Button variant="secondary" onClick={() => exportRows('collections.csv', ['Date', 'Invoice', 'Customer', 'Amount', 'Mode'],
                      payments.map((p) => [dateStr(String(p.payment_date)), String((p.invoices as Record<string, unknown>)?.invoice_no ?? ''),
                        String((p.customers as Record<string, unknown>)?.name ?? ''), money(Number(p.amount)), String(p.mode)]))}>
                      <Download className="w-4 h-4 inline mr-1" />CSV
                    </Button>
                  } />
                  {payments.length === 0 ? <Empty text="No payments in this period." /> : (
                    <table className="w-full text-sm">
                      <thead><tr className="text-left text-xs text-stone-500 border-b border-stone-100">
                        <th className="px-4 py-2">Date</th><th>Invoice</th><th>Customer</th><th className="text-right">Amount</th><th>Mode</th>
                      </tr></thead>
                      <tbody>
                        {payments.map((p) => (
                          <tr key={String(p.id)} className="border-b border-stone-50">
                            <td className="px-4 py-2">{dateStr(String(p.payment_date))}</td>
                            <td>{String((p.invoices as Record<string, unknown>)?.invoice_no ?? '')}</td>
                            <td>{String((p.customers as Record<string, unknown>)?.name ?? '')}</td>
                            <td className="text-right font-medium">Rs {money(Number(p.amount))}</td>
                            <td className="capitalize">{String(p.mode)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </Card>
                <Card>
                  <CardHeader title="Outstanding by customer with ageing" action={
                    <Button variant="secondary" onClick={() => exportRows('customer-ageing.csv', ['Customer', '0-30 days', '31-60 days', '61-90 days', '90+ days', 'Total Due'],
                      ageingByCustomer.map((c) => [c.name, money(c.d0_30), money(c.d31_60), money(c.d61_90), money(c.d90p), money(c.total)]))}>
                      <Download className="w-4 h-4 inline mr-1" />CSV
                    </Button>
                  } />
                  {ageingByCustomer.length === 0 ? <Empty text="Nothing outstanding." /> : (
                    <>
                      <table className="w-full text-sm">
                        <thead><tr className="text-left text-xs text-stone-500 border-b border-stone-100">
                          <th className="px-4 py-2">Customer</th><th className="text-right">0-30d</th><th className="text-right">31-60d</th><th className="text-right">61-90d</th><th className="text-right">90+d</th><th className="text-right px-4">Total due</th>
                        </tr></thead>
                        <tbody>
                          {ageingByCustomer.map((c) => (
                            <tr key={c.name} className="border-b border-stone-50">
                              <td className="px-4 py-2 font-medium">{c.name}</td>
                              <td className="text-right">{money(c.d0_30)}</td>
                              <td className="text-right">{money(c.d31_60)}</td>
                              <td className="text-right">{money(c.d61_90)}</td>
                              <td className="text-right">{money(c.d90p)}</td>
                              <td className="text-right px-4 font-bold">Rs {money(c.total)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <div className="px-4 py-3 border-t border-stone-100 text-xs text-stone-500 space-y-1">
                        <p className="font-medium text-stone-700">Invoice-wise open receivables:</p>
                        {ageing.map((x, i) => (
                          <div key={i} className="flex justify-between">
                            <span>{x.name} — invoice {String(x.inv.invoice_no)} ({x.days} days)</span>
                            <span className="font-medium text-stone-700">Rs {money(x.due)}</span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </Card>
              </div>
            )}

            {tab === 'audit' && (
              <Card>
                <CardHeader title="Audit trail" subtitle={`${auditLogs.length} immutable action(s) logged with user & timestamp`} action={
                  <Button variant="secondary" onClick={() => exportRows('audit-trail.csv', ['Time', 'User', 'Role', 'Action', 'Entity', 'Entity ID', 'Details'],
                    auditLogs.map((a) => [
                      dateTimeStr(String(a.created_at)),
                      String((a.app_users as Record<string, unknown>)?.full_name ?? a.user_id ?? '-'),
                      String((a.app_users as Record<string, unknown>)?.role ?? '-'),
                      String(a.action),
                      String(a.entity),
                      String(a.entity_id ?? ''),
                      JSON.stringify(a.details ?? {}),
                    ]))}>
                    <Download className="w-4 h-4 inline mr-1" />CSV
                  </Button>
                } />
                {auditLogs.length === 0 ? <Empty text="No audited actions in this period." /> : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead><tr className="text-left text-xs text-stone-500 border-b border-stone-100">
                        <th className="px-3 py-2">When</th><th>Actor</th><th>Role</th><th>Action</th><th>Entity</th><th>Details</th>
                      </tr></thead>
                      <tbody>
                        {auditLogs.map((a) => {
                          const actor = a.app_users as Record<string, unknown> | null
                          const act = String(a.action)
                          const badgeStatus = act === 'reject' || act === 'cancel' ? 'fail' : act === 'approve' || act === 'dispatch' ? 'ok' : 'submitted'
                          return (
                            <tr key={String(a.id)} className="border-b border-stone-50">
                              <td className="px-3 py-2 whitespace-nowrap text-xs text-stone-600">{dateTimeStr(String(a.created_at))}</td>
                              <td className="font-medium text-stone-900">{String(actor?.full_name ?? 'System')}</td>
                              <td className="capitalize text-xs text-stone-500">{String(actor?.role ?? '-')}</td>
                              <td><Badge status={badgeStatus} label={act} /></td>
                              <td className="capitalize">{String(a.entity).replace('_', ' ')}</td>
                              <td className="px-3 py-2 font-mono text-xs text-stone-500 max-w-xs truncate" title={JSON.stringify(a.details ?? {})}>
                                {JSON.stringify(a.details ?? {})}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            )}
          </>
        )}
      </div>
    </div>
  )
}
