import { useEffect, useState, useCallback } from 'react'
import { supabase, rpc, signOut } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { money, qty as fmtQty } from '@/lib/format'
import { AppBackground, TiltCard, Card, Badge, Button, Alert, Spinner, Empty, OrderStepper, ProgressMeter } from '@/components/ui'
import { Plus, Minus, ClipboardList, LogOut, WifiOff, RefreshCw, Mic, Sparkles } from 'lucide-react'
import { parseQuickOrder } from '@/lib/quickOrder'
import { Lang, getSavedLang, saveLang, tr, itemLabel } from '@/lib/i18n'
import { ChangePasswordButton } from '@/components/ChangePasswordModal'

interface Product { id: string; name: string; pack_size: string; selling_price: number }
interface Customer { id: string; name: string; type: string; state_code: string }
interface OrderRow {
  id: string
  created_at: string
  status: string
  notes: string | null
  rejection_reason: string | null
  salesman_id: string
  customer_id: string
  customers: { name: string } | null
  order_lines: { qty: number; rate: number; products: { name: string } | null }[]
}
interface OfflineOrder {
  idempotencyKey: string
  customerId: string
  customerName: string
  lines: { product_id: string; qty: number }[]
  total: number
  createdAt: string
}

const OFFLINE_QUEUE_KEY = 'factoryiq_offline_orders_v1'

function readOfflineQueue(): OfflineOrder[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY)
    return raw ? (JSON.parse(raw) as OfflineOrder[]) : []
  } catch {
    return []
  }
}

function writeOfflineQueue(q: OfflineOrder[]) {
  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(q))
}

export function SalesmanApp() {
  const { user } = useAuth()
  const [tab, setTab] = useState<'order' | 'orders' | 'sales'>('order')
  const [products, setProducts] = useState<Product[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [orders, setOrders] = useState<OrderRow[]>([])
  const [stock, setStock] = useState<Record<string, number>>({})
  const [customerId, setCustomerId] = useState('')
  const [cart, setCart] = useState<Record<string, number>>({})
  const [offlineQueue, setOfflineQueue] = useState<OfflineOrder[]>(() => readOfflineQueue())
  const [online, setOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true))
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [lang, setLang] = useState<Lang>(() => getSavedLang())
  const [quickText, setQuickText] = useState('')
  const [listening, setListening] = useState(false)

  const toggleLang = () => {
    const next: Lang = lang === 'en' ? 'ta' : 'en'
    setLang(next)
    saveLang(next)
  }

  const applyQuickText = (raw: string) => {
    setError(null)
    const parsed = parseQuickOrder(raw, customers, products)
    if (!parsed.items.length && !parsed.customerId) {
      setError('Could not detect customer or quantity. Try e.g. "150 murukku for Retailer A".')
      return
    }
    if (parsed.customerId) setCustomerId(parsed.customerId)
    if (parsed.items.length) {
      setCart((prev) => {
        const next = { ...prev }
        for (const it of parsed.items) next[it.productId] = it.qty
        return next
      })
    }
    setSuccess(`Parsed: ${parsed.customerName ?? 'Current customer'} — ${parsed.items.map((i) => `${i.qty} x ${i.productName}`).join(', ') || 'select qty'}`)
  }

  const startVoice = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => { lang: string; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; onerror: () => void; start: () => void }
      webkitSpeechRecognition?: new () => { lang: string; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; onerror: () => void; start: () => void }
    }
    const SR = w.SpeechRecognition ?? w.webkitSpeechRecognition
    if (!SR) {
      setError('Voice recognition not supported in this browser. Use keyboard mic or type e.g. "150 murukku for Retailer A".')
      return
    }
    const rec = new SR()
    rec.lang = lang === 'ta' ? 'ta-IN' : 'en-IN'
    setListening(true)
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript ?? ''
      setQuickText(transcript)
      applyQuickText(transcript)
    }
    rec.onerror = () => setListening(false)
    rec.onend = () => setListening(false)
    rec.start()
  }

  const load = useCallback(async () => {
    const [pRes, cRes, oRes] = await Promise.all([
      supabase.from('products').select('id, name, pack_size, selling_price').eq('active', true).order('name'),
      supabase.from('customers').select('id, name, type, state_code').order('name'),
      supabase.from('orders').select('id, created_at, status, notes, rejection_reason, salesman_id, customer_id, customers(name), order_lines(qty, rate, products(name))').order('created_at', { ascending: false }).limit(50),
    ])
    if (pRes.data) setProducts(pRes.data)
    if (cRes.data) {
      setCustomers(cRes.data)
      if (!customerId && cRes.data.length) setCustomerId(cRes.data[0].id)
    }
    if (oRes.data) {
      const all = oRes.data as unknown as OrderRow[]
      setOrders(user ? all.filter((o) => o.salesman_id === user.id) : all)
    }
    // finished-goods stock, informational
    const { data: fg } = await supabase
      .from('items')
      .select('id, name, stock_movements(qty)')
      .eq('type', 'finished')
    const s: Record<string, number> = {}
    for (const item of fg ?? []) {
      s[item.id] = (item.stock_movements as { qty: number }[] | null)?.reduce((a, m) => a + Number(m.qty), 0) ?? 0
    }
    const { data: prods } = await supabase.from('products').select('id, item_id').eq('active', true)
    const map: Record<string, number> = {}
    for (const p of prods ?? []) if (s[p.item_id] !== undefined) map[p.id] = s[p.item_id]
    setStock(map)
    setLoading(false)
  }, [customerId, user])

  useEffect(() => {
    load()
  }, [load])

  const syncOfflineOrders = useCallback(async () => {
    const current = readOfflineQueue()
    if (!current.length || syncing) return
    setSyncing(true)
    const remaining: OfflineOrder[] = []
    let syncedCount = 0
    for (const item of current) {
      try {
        await rpc('fn_submit_order', {
          p_customer: item.customerId,
          p_lines: item.lines,
          p_idempotency_key: item.idempotencyKey,
        })
        syncedCount++
      } catch {
        remaining.push(item)
      }
    }
    writeOfflineQueue(remaining)
    setOfflineQueue(remaining)
    if (syncedCount > 0) {
      setSuccess(`Synced ${syncedCount} offline order(s) to the factory.`)
      await load()
    }
    setSyncing(false)
  }, [load, syncing])

  useEffect(() => {
    const onOnline = () => {
      setOnline(true)
      syncOfflineOrders()
    }
    const onOffline = () => setOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [syncOfflineOrders])

  const setQty = (pid: string, d: number) => {
    setCart((c) => {
      const next = Math.max(0, (c[pid] ?? 0) + d)
      return { ...c, [pid]: next }
    })
  }
  const setExactQty = (pid: string, val: number) => {
    setCart((c) => ({ ...c, [pid]: Math.max(0, Math.floor(val || 0)) }))
  }

  const cartLines = products.filter((p) => (cart[p.id] ?? 0) > 0)
  const total = cartLines.reduce((a, p) => a + (cart[p.id] ?? 0) * Number(p.selling_price), 0)

  const submit = async () => {
    setError(null)
    setSuccess(null)
    if (!customerId) return setError('Pick a customer first')
    if (!cartLines.length) return setError('Add at least one product')
    setSubmitting(true)
    const key = crypto.randomUUID()
    const payloadLines = cartLines.map((p) => ({ product_id: p.id, qty: cart[p.id] }))
    const queueOffline = () => {
      const custName = customers.find((c) => c.id === customerId)?.name ?? 'Customer'
      const next = [
        ...readOfflineQueue(),
        { idempotencyKey: key, customerId, customerName: custName, lines: payloadLines, total, createdAt: new Date().toISOString() },
      ]
      writeOfflineQueue(next)
      setOfflineQueue(next)
      setCart({})
      setSuccess('Network offline: order saved locally and will sync automatically when online.')
      setTab('orders')
    }

    if (!online) {
      queueOffline()
      setSubmitting(false)
      return
    }

    try {
      await rpc('fn_submit_order', {
        p_customer: customerId,
        p_lines: payloadLines,
        p_idempotency_key: key,
      })
      setCart({})
      setSuccess('Order sent to the factory. Track its status under My Orders.')
      await load()
      setTab('orders')
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not submit order'
      if (/fetch|network|offline/i.test(msg)) {
        queueOffline()
      } else {
        setError(msg)
      }
    } finally {
      setSubmitting(false)
    }
  }

  // Customer-wise sales summary for this salesman (excluding rejected orders)
  const customerSales = Array.from(
    orders
      .filter((o) => o.status !== 'rejected')
      .reduce((acc, o) => {
        const name = o.customers?.name ?? 'Customer'
        const cur = acc.get(name) ?? { name, orderCount: 0, packets: 0, amount: 0 }
        cur.orderCount += 1
        for (const l of o.order_lines) {
          cur.packets += Number(l.qty)
          cur.amount += Number(l.qty) * Number(l.rate)
        }
        acc.set(name, cur)
        return acc
      }, new Map<string, { name: string; orderCount: number; packets: number; amount: number }>())
      .values(),
  ).sort((a, b) => b.amount - a.amount)

  const maxCustomerAmount = Math.max(1, ...customerSales.map((c) => c.amount))

  return (
    <div className="min-h-screen relative pb-28">
      <AppBackground accent="emerald" />
      <header className="bg-gradient-to-r from-emerald-800 via-emerald-800 to-teal-800 text-white px-4 py-3.5 sticky top-0 z-20 shadow-lg backdrop-blur-md">
        <div className="max-w-md mx-auto">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <img src={`${import.meta.env.BASE_URL}logo.png`} alt="Sri Sarvam Snacks" className="w-9 h-9 rounded-full object-contain bg-white/95 p-0.5 shrink-0" />
              <div>
                <p className="text-sm font-bold tracking-tight">{tr(lang, 'fieldOrders')}</p>
                <p className="text-xs text-emerald-200 flex items-center gap-1.5">
                  <span className={`w-1.5 h-1.5 rounded-full ${online ? 'bg-emerald-300 animate-pulse' : 'bg-amber-400'}`} />
                  {user?.full_name ?? 'Salesman'} · {online ? tr(lang, 'online') : tr(lang, 'offlineMode')}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleLang}
                className="px-2.5 py-1 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-semibold backdrop-blur transition-colors"
              >
                {lang === 'en' ? 'தமிழ்' : 'EN'}
              </button>
              <ChangePasswordButton className="hover:bg-white/15 rounded-xl" />
              <button type="button" onClick={() => signOut().then(() => window.location.reload())} aria-label="Sign out" title="Sign out" className="p-2 rounded-xl hover:bg-white/15 transition-colors">
                <LogOut className="w-5 h-5" />
              </button>
            </div>
          </div>
          <div className="flex mt-3 gap-1.5 p-1 rounded-xl bg-black/20">
            {([
              ['order', tr(lang, 'newOrder')],
              ['orders', `${tr(lang, 'myOrders')}${offlineQueue.length ? ` (${offlineQueue.length})` : ''}`],
              ['sales', tr(lang, 'customerSales')],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-all ${tab === id ? 'bg-white text-emerald-900 shadow-sm' : 'text-emerald-100 hover:bg-white/10'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="p-4 max-w-md mx-auto space-y-3">
        {!online && (
          <Alert kind="warn">
            <span className="inline-flex items-center gap-1.5"><WifiOff className="w-4 h-4" /> {tr(lang, 'offlineBanner')}</span>
          </Alert>
        )}
        {offlineQueue.length > 0 && (
          <Alert kind="info">
            <div className="flex items-center justify-between gap-2">
              <span>{offlineQueue.length} order(s) waiting to sync.</span>
              <button
                onClick={syncOfflineOrders}
                disabled={syncing || !online}
                className="px-2.5 py-1 rounded bg-blue-700 text-white text-xs font-medium disabled:opacity-50 inline-flex items-center gap-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} /> {tr(lang, 'syncNow')}
              </button>
            </div>
          </Alert>
        )}

        {tab === 'order' && (loading ? <Spinner /> : (
          <div className="space-y-4">
            {error && <Alert kind="error">{error}</Alert>}
            {success && <Alert kind="success">{success}</Alert>}

            <Card className="p-3 bg-emerald-50/70 border-emerald-200">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-semibold text-emerald-900 inline-flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5" /> {tr(lang, 'quickOrderTitle')}
                </span>
                <button
                  type="button"
                  onClick={startVoice}
                  className={`px-2 py-1 rounded text-xs font-medium inline-flex items-center gap-1 ${listening ? 'bg-red-600 text-white' : 'bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100'}`}
                >
                  <Mic className="w-3.5 h-3.5" /> {listening ? tr(lang, 'listening') : tr(lang, 'speak')}
                </button>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  applyQuickText(quickText)
                }}
                className="flex gap-2"
              >
                <input
                  value={quickText}
                  onChange={(e) => setQuickText(e.target.value)}
                  placeholder={tr(lang, 'quickOrderPlaceholder')}
                  className="flex-1 border border-emerald-300 rounded-lg px-2.5 py-1.5 text-sm bg-white"
                />
                <Button type="submit" className="px-3 py-1.5 text-xs">{tr(lang, 'applyToCart')}</Button>
              </form>
            </Card>

            <Card className="p-4">
              <label htmlFor="salesman-customer-select" className="block text-sm font-medium text-stone-700 mb-1">{tr(lang, 'customer')}</label>
              <select
                id="salesman-customer-select"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="w-full border border-stone-300 rounded-lg px-3 py-2.5 text-sm bg-white"
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.type}, {c.state_code === '33' ? 'TN' : c.state_code})
                  </option>
                ))}
              </select>
            </Card>

            {products.map((p) => (
              <TiltCard key={p.id} className="p-4" intensity={4}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-bold text-stone-900 text-sm">{itemLabel(p.name, lang)}</p>
                    <p className="text-xs text-stone-500 tabular-nums">Rs {money(p.selling_price)} / {tr(lang, 'packet')}</p>
                    <p className="text-xs mt-1 text-stone-500 tabular-nums">
                      {tr(lang, 'inStock')}: <span className="font-semibold text-emerald-700">{fmtQty(stock[p.id] ?? 0)} {tr(lang, 'packets')}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => setQty(p.id, -1)} aria-label={`Decrease quantity for ${p.name}`} className="w-9 h-9 rounded-xl border border-stone-300 bg-white flex items-center justify-center active:scale-95 transition-transform">
                      <Minus className="w-4 h-4" />
                    </button>
                    <input
                      type="number"
                      min="0"
                      aria-label={`Quantity for ${p.name}`}
                      value={cart[p.id] ?? 0}
                      onChange={(e) => setExactQty(p.id, Number(e.target.value))}
                      className="w-14 h-9 text-center font-bold tabular-nums border border-stone-300 rounded-xl bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                    <button type="button" onClick={() => setQty(p.id, 1)} aria-label={`Increase quantity for ${p.name}`} className="w-9 h-9 rounded-xl bg-emerald-700 text-white flex items-center justify-center active:scale-95 transition-transform shadow-sm">
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 mt-3 pt-2.5 border-t border-stone-100">
                  {[20, 50, 100].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setQty(p.id, preset)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold tabular-nums transition-colors"
                    >
                      +{preset}{preset === 20 ? ' (1 Box)' : ''}
                    </button>
                  ))}
                  {(cart[p.id] ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => setExactQty(p.id, 0)}
                      className="ml-auto px-2 py-1 rounded-lg text-xs font-medium text-stone-500 hover:text-red-600"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </TiltCard>
            ))}
          </div>
        ))}

        {tab === 'orders' && (loading ? <Spinner /> : (orders.length === 0 && offlineQueue.length === 0) ? <Empty text={tr(lang, 'noOrders')} /> : (
          <div className="space-y-3">
            {offlineQueue.map((oq) => (
              <Card key={oq.idempotencyKey} className="p-4 border-amber-300 bg-amber-50/50">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-sm text-stone-900">{oq.customerName}</p>
                  <Badge status="warn" label="Queued offline" />
                </div>
                <p className="text-xs text-stone-500 mt-1 tabular-nums">Rs {money(oq.total)} · pending sync</p>
              </Card>
            ))}
            {orders.map((o) => (
              <TiltCard key={o.id} className="p-4 space-y-2.5" intensity={3}>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-bold text-sm text-stone-900">{o.customers?.name ?? 'Customer'}</p>
                    <p className="text-[11px] text-stone-500">
                      {new Date(o.created_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                  <Badge status={o.status} />
                </div>
                <OrderStepper status={o.status} />
                <ul className="pt-1 text-sm text-stone-700 border-t border-stone-100">
                  {o.order_lines.map((l, i) => (
                    <li key={i} className="flex justify-between py-0.5 tabular-nums">
                      <span>{l.products?.name}</span>
                      <span className="font-semibold">x {fmtQty(l.qty)}</span>
                    </li>
                  ))}
                </ul>
                {o.rejection_reason && <p className="text-xs text-red-700 font-medium">Rejected: {o.rejection_reason}</p>}
              </TiltCard>
            ))}
          </div>
        ))}

        {tab === 'sales' && (loading ? <Spinner /> : customerSales.length === 0 ? <Empty text={tr(lang, 'noConfirmedOrders')} /> : (
          <div className="space-y-3">
            {customerSales.map((cs) => (
              <TiltCard key={cs.name} className="p-4 space-y-2" intensity={4}>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-bold text-sm text-stone-900">{cs.name}</p>
                    <p className="text-xs text-stone-500 tabular-nums">{cs.orderCount} order(s) · {fmtQty(cs.packets)} packets</p>
                  </div>
                  <p className="font-bold text-emerald-800 tabular-nums">Rs {money(cs.amount)}</p>
                </div>
                <ProgressMeter value={cs.amount} max={maxCustomerAmount} tone="emerald" />
              </TiltCard>
            ))}
          </div>
        ))}
      </main>

      {tab === 'order' && cartLines.length > 0 && (
        <div className="fixed bottom-0 inset-x-0 bg-white/90 backdrop-blur-xl border-t border-stone-200/90 p-4 shadow-[0_-10px_30px_-10px_rgba(15,23,42,0.12)] z-20">
          <div className="max-w-md mx-auto flex items-center justify-between gap-4">
            <div>
              <p className="text-xs text-stone-500 tabular-nums">{cartLines.length} · {tr(lang, 'totalLabel')}</p>
              <p className="font-extrabold text-xl text-stone-900 tabular-nums">Rs {money(total)}</p>
            </div>
            <Button onClick={submit} disabled={submitting} className="px-6 py-2.5">
              {submitting ? tr(lang, 'sending') : online ? tr(lang, 'submitOrder') : tr(lang, 'saveOffline')}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

export { ClipboardList }
