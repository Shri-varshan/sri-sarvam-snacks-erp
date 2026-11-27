import test from 'node:test'
import assert from 'node:assert/strict'
import esbuild from 'esbuild'

function loadBundle(entryPoint) {
  const out = esbuild.buildSync({
    entryPoints: [entryPoint],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
  })
  const mod = { exports: {} }
  new Function('exports', 'require', 'module', out.outputFiles[0].text)(mod.exports, (id) => {
    throw new Error(`Unexpected external require: ${id}`)
  }, mod)
  return mod.exports
}

function setupFreshLocalBackend() {
  const store = {}
  globalThis.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v) },
    removeItem: (k) => { delete store[k] },
  }
  const { localSupabase, resetLocalDemoDB } = loadBundle('src/lib/localBackend.ts')
  resetLocalDemoDB()
  return localSupabase
}

const PASSWORDS = {
  owner: 'Sarvam@Owner#26',
  admin: 'Sarvam@Admin#26',
  production: 'Sarvam@Kitchen#26',
  salesman_a: 'Sarvam@SalesTN#26',
  salesman_b: 'Sarvam@SalesKA#26',
  auditor: 'Sarvam@Audit#26',
}

async function loginAs(sb, username) {
  const res = await sb.auth.signInWithPassword({ email: `${username}@sarvamsnacks.in`, password: PASSWORDS[username] })
  assert.equal(res.error, null)
  return res.data.user
}

test('unit conversions convert kg/g and l/ml accurately and reject mismatches', () => {
  const { convertUnit, compatibleUnits } = loadBundle('src/lib/units.ts')
  assert.deepEqual(compatibleUnits('kg'), ['kg', 'g'])
  assert.deepEqual(compatibleUnits('l'), ['l', 'ml'])
  assert.equal(convertUnit(500, 'g', 'kg'), 0.5)
  assert.equal(convertUnit(1.25, 'kg', 'g'), 1250)
  assert.equal(convertUnit(10500, 'ml', 'l'), 10.5)
  assert.throws(() => convertUnit(1, 'kg', 'l'), /Incompatible units/)
})

test('full benchmark scenario: stock ledger, weighted avg cost, variance flags, CGST/SGST, and shortage check', async () => {
  const sb = setupFreshLocalBackend()
  await loginAs(sb, 'owner')

  const { data: items } = await sb.from('items').select('id, name, avg_cost')
  const { data: prod } = await sb.from('products').select('id').eq('name', 'Murukku 200g').maybeSingle()
  const { data: custA } = await sb.from('customers').select('id').eq('name', 'Retailer A').maybeSingle()
  const { data: custB } = await sb.from('customers').select('id').eq('name', 'Distributor B').maybeSingle()
  const itemId = (n) => items.find((i) => i.name === n).id

  // 1. Purchase 60 kg Flour @ 45 => weighted avg (100*42 + 60*45)/160 = 43.125
  const pur = await sb.rpc('fn_record_purchase', {
    p_supplier: null,
    p_bill_no: 'TEST-001',
    p_notes: null,
    p_lines: [{ item_id: itemId('Flour'), qty: 60, rate: 45 }],
  })
  assert.equal(pur.error, null)
  const { data: flourAfter } = await sb.from('items').select('avg_cost').eq('id', itemId('Flour')).single()
  assert.equal(flourAfter.avg_cost, 43.125)

  // 2-3. Production run: 188 good, 6 damaged, 9 cartons, overheads 1200 + 600
  const run = await sb.rpc('fn_create_production_run', {
    p_product: prod.id,
    p_run_date: '2026-11-26',
    p_actual_output: 188,
    p_damaged: 6,
    p_cartons: 9,
    p_labour: 1200,
    p_power_gas: 600,
    p_other: 0,
    p_actuals: [
      { item_id: itemId('Flour'), actual_qty: 40 },
      { item_id: itemId('Cooking oil'), actual_qty: 10.5 },
      { item_id: itemId('Salt and spice mix'), actual_qty: 1.2 },
      { item_id: itemId('200g pouch'), actual_qty: 194 },
      { item_id: itemId('Carton (20 packets)'), actual_qty: 9 },
    ],
  })
  assert.equal(run.error, null)

  const { data: runRow } = await sb.from('production_runs').select('*, production_run_lines(*, items(name))').eq('id', run.data).single()
  assert.equal(runRow.material_cost, 4055)
  assert.equal(runRow.total_cost, 5855)
  assert.equal(runRow.cost_per_packet, 31.14)

  const byName = Object.fromEntries(runRow.production_run_lines.map((l) => [l.items.name, l]))
  assert.equal(byName['Cooking oil'].variance_pct, 5)
  assert.equal(byName['Cooking oil'].flagged, true)
  assert.equal(byName['200g pouch'].variance_pct, -3)
  assert.equal(byName['200g pouch'].flagged, false) // exact 3% is NOT flagged
  assert.equal(byName['Flour'].flagged, false)

  // 4-5. Retailer A order (idempotent), approve, invoice (CGST+SGST), dispatch, partial payment
  await loginAs(sb, 'salesman_a')
  const oA1 = await sb.rpc('fn_submit_order', { p_customer: custA.id, p_lines: [{ product_id: prod.id, qty: 150 }], p_idempotency_key: 'idem-a' })
  const oA2 = await sb.rpc('fn_submit_order', { p_customer: custA.id, p_lines: [{ product_id: prod.id, qty: 150 }], p_idempotency_key: 'idem-a' })
  assert.equal(oA1.data, oA2.data)

  await loginAs(sb, 'admin')
  assert.equal((await sb.rpc('fn_approve_order', { p_order: oA1.data })).error, null)
  const invA = await sb.rpc('fn_create_invoice', { p_order: oA1.data })
  assert.equal(invA.error, null)
  const { data: invRow } = await sb.from('invoices').select('*').eq('id', invA.data).single()
  assert.equal(invRow.taxable, 7500)
  assert.equal(invRow.cgst, 187.5)
  assert.equal(invRow.sgst, 187.5)
  assert.equal(invRow.igst, 0)
  assert.equal(invRow.total, 7875)

  assert.equal((await sb.rpc('fn_record_dispatch', { p_invoice: invA.data })).error, null)
  assert.equal((await sb.rpc('fn_record_payment', { p_invoice: invA.data, p_amount: 4000, p_mode: 'upi' })).error, null)

  // 6. Distributor B shortage block
  await loginAs(sb, 'salesman_b')
  const oB = await sb.rpc('fn_submit_order', { p_customer: custB.id, p_lines: [{ product_id: prod.id, qty: 120 }], p_idempotency_key: 'idem-b' })
  await loginAs(sb, 'admin')
  const appB = await sb.rpc('fn_approve_order', { p_order: oB.data })
  assert.match(appB.error.message, /Shortage: 32 packets/)

  // Verify final closing balances
  const { data: moves } = await sb.from('stock_movements').select('item_id, qty')
  const bal = (n) => moves.filter((m) => m.item_id === itemId(n)).reduce((a, m) => a + Number(m.qty), 0)
  assert.equal(bal('Flour'), 120)
  assert.equal(bal('Cooking oil'), 19.5)
  assert.equal(bal('Salt and spice mix'), 3.8)
  assert.equal(bal('200g pouch'), 306)
  assert.equal(bal('Carton (20 packets)'), 21)
  assert.equal(bal('Murukku 200g'), 88)
})

test('inter-state IGST calculation, admin order edit, batch scaling, and credit note return', async () => {
  const sb = setupFreshLocalBackend()
  await loginAs(sb, 'production')

  const { data: items } = await sb.from('items').select('id, name')
  const { data: prod } = await sb.from('products').select('id').eq('name', 'Murukku 200g').maybeSingle()
  const { data: custB } = await sb.from('customers').select('id').eq('name', 'Distributor B').maybeSingle()
  const itemId = (n) => items.find((i) => i.name === n).id

  // 2x batch scaled production run (expected 400 packets, actual 400)
  const run2 = await sb.rpc('fn_create_production_run', {
    p_product: prod.id,
    p_run_date: '2026-11-26',
    p_actual_output: 400,
    p_damaged: 0,
    p_cartons: 20,
    p_labour: 2000,
    p_power_gas: 1000,
    p_other: 0,
    p_batch_count: 2,
    p_expiry_date: '2027-02-26',
    p_actuals: [
      { item_id: itemId('Flour'), actual_qty: 80 },
      { item_id: itemId('Cooking oil'), actual_qty: 20 },
      { item_id: itemId('Salt and spice mix'), actual_qty: 2.4 },
      { item_id: itemId('200g pouch'), actual_qty: 400 },
      { item_id: itemId('Carton (20 packets)'), actual_qty: 20 },
    ],
  })
  assert.equal(run2.error, null)
  const { data: runRow } = await sb.from('production_runs').select('expected_output, batch_count, expiry_date').eq('id', run2.data).single()
  assert.equal(runRow.expected_output, 400)
  assert.equal(runRow.batch_count, 2)
  assert.equal(runRow.expiry_date, '2027-02-26')

  // Salesman places order, Admin edits qty/rate, approves, invoices (IGST), dispatches, then cancels via credit note
  await loginAs(sb, 'salesman_b')
  const oRes = await sb.rpc('fn_submit_order', { p_customer: custB.id, p_lines: [{ product_id: prod.id, qty: 100 }], p_idempotency_key: 'igst-1' })

  await loginAs(sb, 'admin')
  const { data: ol } = await sb.from('order_lines').select('id').eq('order_id', oRes.data).single()
  const editRes = await sb.rpc('fn_update_order', { p_order: oRes.data, p_lines: [{ id: ol.id, qty: 120, rate: 50 }] })
  assert.equal(editRes.error, null)

  assert.equal((await sb.rpc('fn_approve_order', { p_order: oRes.data })).error, null)
  const invRes = await sb.rpc('fn_create_invoice', { p_order: oRes.data })
  const { data: inv } = await sb.from('invoices').select('*').eq('id', invRes.data).single()
  assert.equal(inv.taxable, 6000)
  assert.equal(inv.cgst, 0)
  assert.equal(inv.sgst, 0)
  assert.equal(inv.igst, 300)
  assert.equal(inv.total, 6300)

  assert.equal((await sb.rpc('fn_record_dispatch', { p_invoice: inv.id })).error, null)
  assert.equal(await sb.rpc('fn_stock_balance', { p_item: itemId('Murukku 200g') }).then((r) => r.data), 330) // 50 + 400 - 120

  const cnRes = await sb.rpc('fn_cancel_invoice', { p_invoice: inv.id, p_reason: 'Customer cancelled' })
  assert.equal(cnRes.error, null)
  assert.equal(await sb.rpc('fn_stock_balance', { p_item: itemId('Murukku 200g') }).then((r) => r.data), 450) // stock returned!
})

test('role-based access control blocks unauthorized actions', async () => {
  const sb = setupFreshLocalBackend()
  const { data: prod } = await sb.from('products').select('id').eq('name', 'Murukku 200g').maybeSingle()
  const { data: custA } = await sb.from('customers').select('id').eq('name', 'Retailer A').maybeSingle()

  await loginAs(sb, 'salesman_a')
  const oRes = await sb.rpc('fn_submit_order', { p_customer: custA.id, p_lines: [{ product_id: prod.id, qty: 10 }], p_idempotency_key: 'rbac-1' })
  const appErr = await sb.rpc('fn_approve_order', { p_order: oRes.data })
  assert.match(appErr.error.message, /Only admin/)

  await loginAs(sb, 'auditor')
  const purErr = await sb.rpc('fn_record_purchase', { p_supplier: null, p_bill_no: null, p_notes: null, p_lines: [] })
  assert.match(purErr.error.message, /Only admin or production/)
})

test('cryptographic SHA-256 ledger hash chain detects tampering', async () => {
  const store = {}
  globalThis.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v) },
    removeItem: (k) => { delete store[k] },
  }
  const { localSupabase, resetLocalDemoDB } = loadBundle('src/lib/localBackend.ts')
  const { computeMovementHash } = loadBundle('src/lib/sha256.ts')
  resetLocalDemoDB()

  await loginAs(localSupabase, 'production')
  const { data: items } = await localSupabase.from('items').select('id, name')
  const flourId = items.find((i) => i.name === 'Flour').id
  await localSupabase.rpc('fn_record_purchase', {
    p_supplier: null,
    p_bill_no: 'HASH-1',
    p_notes: null,
    p_lines: [{ item_id: flourId, qty: 10, rate: 45 }],
  })

  const { data: moves } = await localSupabase
    .from('stock_movements')
    .select('id, item_id, qty, rate, movement_type, source_type, source_id, created_at, prev_hash, row_hash')
    .order('created_at')

  assert.equal(moves.length, 17)
  let prev = 'GENESIS'
  for (const m of moves) {
    assert.equal(m.prev_hash, prev)
    assert.equal(m.row_hash, computeMovementHash({ ...m, prev_hash: prev }))
    prev = m.row_hash
  }

  // Simulate silent DB tampering on row #2
  const rawDb = JSON.parse(store.factoryiq_local_db_v1)
  rawDb.stock_movements[1].qty = 999
  store.factoryiq_local_db_v1 = JSON.stringify(rawDb)

  const { data: tamperedMoves } = await localSupabase
    .from('stock_movements')
    .select('id, item_id, qty, rate, movement_type, source_type, source_id, created_at, prev_hash, row_hash')
    .order('created_at')
  const recomputed = computeMovementHash({ ...tamperedMoves[1], prev_hash: tamperedMoves[1].prev_hash })
  assert.notEqual(tamperedMoves[1].row_hash, recomputed)
})

test('quick order parser handles natural voice/text orders and QR encoder builds valid matrix', () => {
  const { parseQuickOrder } = loadBundle('src/lib/quickOrder.ts')
  const { buildQrMatrix, qrSvgDataUrl } = loadBundle('src/lib/qr.ts')

  const customers = [
    { id: 'c1', name: 'Retailer A' },
    { id: 'c2', name: 'Distributor B' },
    { id: 'c3', name: 'Anbu Super Market (Trichy)' },
  ]
  const products = [
    { id: 'p1', name: 'Murukku 200g' },
    { id: 'p2', name: 'Murukku 500g' },
    { id: 'p3', name: 'Ghee Mysore Pak 250g' },
  ]

  const r1 = parseQuickOrder('150 murukku for Retailer A', customers, products)
  assert.equal(r1.customerId, 'c1')
  assert.deepEqual(r1.items, [{ productId: 'p1', productName: 'Murukku 200g', qty: 150 }])

  const r2 = parseQuickOrder('30 murukku 500g for Anbu Super Market', customers, products)
  assert.equal(r2.customerId, 'c3')
  assert.deepEqual(r2.items, [{ productId: 'p2', productName: 'Murukku 500g', qty: 30 }])

  const r3 = parseQuickOrder('40 mysore pak for Distributor B', customers, products)
  assert.equal(r3.customerId, 'c2')
  assert.deepEqual(r3.items, [{ productId: 'p3', productName: 'Ghee Mysore Pak 250g', qty: 40 }])

  const m = buildQrMatrix('FIQ|2026-27/0001|33AABCS1429B1ZX|33AABCR9876K1Z2|7875.00|33|abcdef1234')
  assert.ok(m.length >= 29 && m.length === m[0].length)
  assert.equal(m[0][0], true) // top-left finder corner
  assert.equal(m[0][m.length - 1], true) // top-right finder corner
  assert.equal(m[m.length - 1][0], true) // bottom-left finder corner
  assert.match(qrSvgDataUrl('FIQ|TEST'), /^data:image\/svg\+xml;utf8,/)
})

test('mass-balance and loss forensics separates packaging tear vs process/frying loss', () => {
  const { analyzeLossForensics, parsePackWeightKg } = loadBundle('src/lib/lossForensics.ts')
  assert.equal(parsePackWeightKg('200 g'), 0.2)
  assert.equal(parsePackWeightKg('500g'), 0.5)
  assert.equal(parsePackWeightKg('1 kg'), 1)

  const report = analyzeLossForensics({
    run_no: 'RUN-2026-0001',
    expected_output: 200,
    actual_good_output: 188,
    damaged_packets: 6,
    cost_per_packet: 31.14,
    products: { name: 'Murukku 200g', pack_size: '200 g', selling_price: 50 },
    production_run_lines: [
      { planned_qty: 40, actual_qty: 40, variance_pct: 0, flagged: false, items: { name: 'Flour', base_unit: 'kg', avg_cost: 43.125, type: 'raw' } },
      { planned_qty: 10, actual_qty: 10.5, variance_pct: 5, flagged: true, items: { name: 'Cooking oil', base_unit: 'l', avg_cost: 140, type: 'raw' } },
      { planned_qty: 1.2, actual_qty: 1.2, variance_pct: 0, flagged: false, items: { name: 'Salt and spice mix', base_unit: 'kg', avg_cost: 200, type: 'raw' } },
      { planned_qty: 200, actual_qty: 194, variance_pct: -3, flagged: false, items: { name: '200g pouch', base_unit: 'pcs', avg_cost: 2.5, type: 'packaging' } },
      { planned_qty: 10, actual_qty: 9, variance_pct: -10, flagged: true, items: { name: 'Carton (20 packets)', base_unit: 'pcs', avg_cost: 15, type: 'packaging' } },
    ],
  })

  assert.equal(report.actualMassKg, 37.6)
  assert.equal(report.expectedMassKg, 40)
  assert.equal(report.missingMassKg, 2.4)
  assert.equal(report.solidInputKg, 41.2)
  assert.equal(report.oilInputL, 10.5)
  assert.equal(report.yieldShortfallPackets, 12)
  assert.equal(report.packagingTearPackets, 6)
  assert.equal(report.processLossPackets, 6)
  assert.equal(report.pouchMaterialCost, 15)
  assert.equal(report.packagingLossValue, 186.84)
  assert.equal(report.excessMaterialCost, 70)
  assert.equal(report.processLossValue, 186.84)
  assert.equal(report.totalForensicImpact, 443.68)
  assert.equal(report.pouchDiscrepancy, 0)
  assert.ok(report.diagnoses.some((d) => d.title === 'Process / Frying Loss Detected'))
  assert.ok(report.diagnoses.some((d) => d.title === 'Packaging Tear / Seal Loss'))
})

test('production run blocks negative raw stock, full audit trail logs every step, and salesman RLS isolates orders', async () => {
  const sb = setupFreshLocalBackend()
  const { data: items } = await sb.from('items').select('id, name')
  const { data: prod } = await sb.from('products').select('id').eq('name', 'Murukku 200g').maybeSingle()
  const { data: custA } = await sb.from('customers').select('id').eq('name', 'Retailer A').maybeSingle()
  const { data: custB } = await sb.from('customers').select('id').eq('name', 'Distributor B').maybeSingle()
  const itemId = (n) => items.find((i) => i.name === n).id

  // 1. Negative raw stock guard: try issuing 500 kg Flour when only 100 kg available
  await loginAs(sb, 'production')
  const overRun = await sb.rpc('fn_create_production_run', {
    p_product: prod.id,
    p_run_date: '2026-11-27',
    p_actual_output: 200,
    p_damaged: 0,
    p_cartons: 10,
    p_labour: 1000,
    p_power_gas: 500,
    p_other: 0,
    p_actuals: [
      { item_id: itemId('Flour'), actual_qty: 500 },
      { item_id: itemId('Cooking oil'), actual_qty: 10 },
      { item_id: itemId('Salt and spice mix'), actual_qty: 1.2 },
      { item_id: itemId('200g pouch'), actual_qty: 200 },
      { item_id: itemId('Carton (20 packets)'), actual_qty: 10 },
    ],
  })
  assert.match(overRun.error.message, /Insufficient raw\/packaging stock for Flour/)

  // 2. Salesman A vs Salesman B RLS isolation
  await loginAs(sb, 'salesman_a')
  await sb.rpc('fn_submit_order', { p_customer: custA.id, p_lines: [{ product_id: prod.id, qty: 20 }], p_idempotency_key: 'rls-a' })
  await loginAs(sb, 'salesman_b')
  await sb.rpc('fn_submit_order', { p_customer: custB.id, p_lines: [{ product_id: prod.id, qty: 30 }], p_idempotency_key: 'rls-b' })

  const { data: bOrders } = await sb.from('orders').select('id, salesman_id')
  assert.equal(bOrders.length, 1)
  const { data: bLines } = await sb.from('order_lines').select('id, qty')
  assert.equal(bLines.length, 1)
  assert.equal(bLines[0].qty, 30)

  // 3. Complete audit trail across submit, approve, invoice, dispatch, payment
  await loginAs(sb, 'admin')
  const { data: allOrders } = await sb.from('orders').select('id').order('created_at')
  const firstOrderId = allOrders[0].id
  await sb.rpc('fn_approve_order', { p_order: firstOrderId })
  const invRes = await sb.rpc('fn_create_invoice', { p_order: firstOrderId })
  await sb.rpc('fn_record_dispatch', { p_invoice: invRes.data })
  await sb.rpc('fn_record_payment', { p_invoice: invRes.data, p_amount: 500, p_mode: 'cash' })

  await loginAs(sb, 'auditor')
  const { data: logs } = await sb.from('audit_log').select('action, entity, app_users(username)').order('created_at')
  const keys = logs.map((l) => `${l.action}:${l.entity}:${l.app_users.username}`)
  assert.ok(keys.includes('create:order:salesman_a'))
  assert.ok(keys.includes('create:order:salesman_b'))
  assert.ok(keys.includes('approve:order:admin'))
  assert.ok(keys.includes('create:invoice:admin'))
  assert.ok(keys.includes('dispatch:invoice:admin'))
  assert.ok(keys.includes('create:payment:admin'))
})

test('staff provisioning issues temp credentials, requires password change, and enforces disable/RBAC', async () => {
  const sb = setupFreshLocalBackend()

  // Salesman cannot provision staff
  await loginAs(sb, 'salesman_a')
  const blocked = await sb.rpc('fn_create_staff', {
    p_username: 'ravi_tn', p_full_name: 'Ravi TN', p_role: 'salesman', p_email: 'ravi_tn@sarvamsnacks.in', p_temp_password: 'TempPass@123',
  })
  assert.match(blocked.error.message, /Only owner or admin/)

  // Admin cannot create owner/admin
  await loginAs(sb, 'admin')
  const adminBlocked = await sb.rpc('fn_create_staff', {
    p_username: 'new_admin', p_full_name: 'New Admin', p_role: 'admin', p_email: 'new_admin@sarvamsnacks.in', p_temp_password: 'TempPass@123',
  })
  assert.match(adminBlocked.error.message, /Only the owner/)

  // Owner creates a new field salesman
  await loginAs(sb, 'owner')
  const created = await sb.rpc('fn_create_staff', {
    p_username: 'ravi_tn', p_full_name: 'Ravi (Trichy)', p_role: 'salesman', p_email: 'ravi_tn@sarvamsnacks.in', p_temp_password: 'TempPass@123',
  })
  assert.equal(created.error, null)
  const newUid = created.data

  // New staff signs in with temp password and sees must_change_password = true
  const loginRes = await sb.auth.signInWithPassword({ email: 'ravi_tn@sarvamsnacks.in', password: 'TempPass@123' })
  assert.equal(loginRes.error, null)
  const { data: prof1 } = await sb.from('app_users').select('must_change_password, active').eq('id', newUid).maybeSingle()
  assert.equal(prof1.must_change_password, true)

  // Staff sets private password and clears temp flag
  const upRes = await sb.auth.updateUser({ password: 'RaviPrivate#99' })
  assert.equal(upRes.error, null)
  await sb.rpc('fn_clear_must_change_password', {})
  const { data: prof2 } = await sb.from('app_users').select('must_change_password').eq('id', newUid).maybeSingle()
  assert.equal(prof2.must_change_password, false)

  // Owner disables staff member and verifies login is blocked
  await loginAs(sb, 'owner')
  await sb.rpc('fn_toggle_staff_active', { p_user_id: newUid, p_active: false })
  const denied = await sb.auth.signInWithPassword({ email: 'ravi_tn@sarvamsnacks.in', password: 'RaviPrivate#99' })
  assert.ok(denied.error !== null)
})

test('hard run: multi-product batches, overpayment/over-dispatch guards, settings update & full hash-chain integrity', async () => {
  const sb = setupFreshLocalBackend()
  const { computeMovementHash } = loadBundle('src/lib/sha256.ts')

  // 1. Update shop settings cleanly as owner and block salesman
  await loginAs(sb, 'salesman_a')
  const deniedSet = await sb.rpc('fn_update_settings', {
    p_company_name: 'Hacked', p_gstin: '33', p_state_code: '33', p_tolerance: 3,
  })
  assert.match(deniedSet.error.message, /Only admin or owner/)

  await loginAs(sb, 'owner')
  const okSet = await sb.rpc('fn_update_settings', {
    p_company_name: 'Sri Sarvam Snacks', p_gstin: '33AABCS1429B1ZX', p_state_code: '33', p_tolerance: 4.5,
  })
  assert.equal(okSet.error, null)
  const { data: cfg } = await sb.from('settings').select('*').eq('id', 1).maybeSingle()
  assert.equal(cfg.variance_tolerance_pct, 4.5)

  // 2. Run two different South Indian snack products in production
  const { data: items } = await sb.from('items').select('id, name')
  const { data: prods } = await sb.from('products').select('id, name')
  const { data: customers } = await sb.from('customers').select('id, name')
  const prodId = (n) => prods.find((p) => p.name === n).id
  const itemId = (n) => items.find((i) => i.name === n).id
  const custId = (n) => customers.find((c) => c.name === n).id

  await loginAs(sb, 'production')
  const runMysore = await sb.rpc('fn_create_production_run', {
    p_product: prodId('Ghee Mysore Pak 250g'),
    p_run_date: '2026-11-27',
    p_actual_output: 100,
    p_damaged: 0,
    p_cartons: 8,
    p_labour: 900,
    p_power_gas: 400,
    p_other: 100,
    p_actuals: [
      { item_id: itemId('Besan (Gram Flour)'), actual_qty: 10 },
      { item_id: itemId('Pure Cow Ghee'), actual_qty: 8 },
      { item_id: itemId('Cardamom & Jaggery Mix'), actual_qty: 12 },
      { item_id: itemId('250g Sweet Box'), actual_qty: 100 },
      { item_id: itemId('Carton (20 packets)'), actual_qty: 8 },
    ],
  })
  assert.equal(runMysore.error, null)

  // 3. Multi-line order for Anbu Super Market (Trichy) + over-dispatch guard + overpayment guard
  await loginAs(sb, 'salesman_a')
  const ordRes = await sb.rpc('fn_submit_order', {
    p_customer: custId('Anbu Super Market (Trichy)'),
    p_lines: [
      { product_id: prodId('Ghee Mysore Pak 250g'), qty: 20 },
      { product_id: prodId('Madras Mixture 200g'), qty: 30 },
    ],
    p_idempotency_key: 'hard-multi-sku-1',
  })
  assert.equal(ordRes.error, null)

  await loginAs(sb, 'admin')
  assert.equal((await sb.rpc('fn_approve_order', { p_order: ordRes.data })).error, null)
  const invRes = await sb.rpc('fn_create_invoice', { p_order: ordRes.data })
  assert.equal(invRes.error, null)
  const invId = invRes.data

  // Try over-dispatching beyond invoice qty (should reject)
  const overDisp = await sb.rpc('fn_record_dispatch', {
    p_invoice: invId,
    p_lines: [{ product_id: prodId('Ghee Mysore Pak 250g'), qty: 999 }],
  })
  assert.ok(overDisp.error !== null)

  // Dispatch exact invoice qty cleanly
  assert.equal((await sb.rpc('fn_record_dispatch', { p_invoice: invId })).error, null)

  // Try overpaying beyond invoice total
  const { data: invRow } = await sb.from('invoices').select('total').eq('id', invId).maybeSingle()
  const overPay = await sb.rpc('fn_record_payment', {
    p_invoice: invId,
    p_amount: Number(invRow.total) + 50,
    p_mode: 'upi',
  })
  assert.match(overPay.error.message, /exceeds/)

  // Exact payment succeeds; cancelling paid invoice must fail
  assert.equal((await sb.rpc('fn_record_payment', { p_invoice: invId, p_amount: Number(invRow.total), p_mode: 'upi' })).error, null)
  const cancelPaid = await sb.rpc('fn_cancel_invoice', { p_invoice: invId, p_reason: 'test' })
  assert.match(cancelPaid.error.message, /recorded payments/)

  // 4. Verify complete SHA-256 chain integrity across all movements created in this stress run
  await loginAs(sb, 'auditor')
  const { data: allMoves } = await sb.from('stock_movements').select('*').order('created_at')
  assert.ok(allMoves.length >= 20)
  let prev = 'GENESIS'
  for (const m of allMoves) {
    assert.equal(m.prev_hash, prev)
    assert.equal(m.row_hash, computeMovementHash(m))
    prev = m.row_hash
  }
})
