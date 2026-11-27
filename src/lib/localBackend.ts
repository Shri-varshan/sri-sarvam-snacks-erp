import type { AppUser, Role } from './supabase'
import { computeMovementHash } from './sha256'

const STORAGE_KEY = 'factoryiq_local_db_v1'
const SESSION_KEY = 'factoryiq_local_session_v1'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>

interface LocalDB {
  settings: Row[]
  app_users: (AppUser & { email: string; password: string })[]
  items: Row[]
  products: Row[]
  recipes: Row[]
  recipe_lines: Row[]
  suppliers: Row[]
  customers: Row[]
  purchases: Row[]
  purchase_lines: Row[]
  orders: Row[]
  order_lines: Row[]
  invoices: Row[]
  invoice_lines: Row[]
  dispatches: Row[]
  dispatch_lines: Row[]
  payments: Row[]
  production_runs: Row[]
  production_run_lines: Row[]
  stock_movements: Row[]
  credit_notes: Row[]
  counters: Row[]
  audit_log: Row[]
}

const ID = {
  users: {
    salesman_a: '10000000-0000-4000-8000-000000000001',
    salesman_b: '10000000-0000-4000-8000-000000000002',
    admin: '10000000-0000-4000-8000-000000000003',
    production: '10000000-0000-4000-8000-000000000004',
    auditor: '10000000-0000-4000-8000-000000000005',
    owner: '10000000-0000-4000-8000-000000000006',
  },
  items: {
    flour: '20000000-0000-4000-8000-000000000001',
    oil: '20000000-0000-4000-8000-000000000002',
    spice: '20000000-0000-4000-8000-000000000003',
    pouch: '20000000-0000-4000-8000-000000000004',
    carton: '20000000-0000-4000-8000-000000000005',
    murukku: '20000000-0000-4000-8000-000000000006',
    besan: '20000000-0000-4000-8000-000000000007',
    banana: '20000000-0000-4000-8000-000000000008',
    ghee: '20000000-0000-4000-8000-000000000009',
    cardamom: '20000000-0000-4000-8000-000000000010',
    pouch500: '20000000-0000-4000-8000-000000000011',
    sweetbox: '20000000-0000-4000-8000-000000000012',
    murukku500: '20000000-0000-4000-8000-000000000013',
    mixture: '20000000-0000-4000-8000-000000000014',
    chips: '20000000-0000-4000-8000-000000000015',
    mysorepak: '20000000-0000-4000-8000-000000000016',
  },
  product_murukku: '30000000-0000-4000-8000-000000000001',
  product_murukku500: '30000000-0000-4000-8000-000000000002',
  product_mixture: '30000000-0000-4000-8000-000000000003',
  product_chips: '30000000-0000-4000-8000-000000000004',
  product_mysorepak: '30000000-0000-4000-8000-000000000005',
  recipe_murukku: '40000000-0000-4000-8000-000000000001',
  recipe_murukku500: '40000000-0000-4000-8000-000000000002',
  recipe_mixture: '40000000-0000-4000-8000-000000000003',
  recipe_chips: '40000000-0000-4000-8000-000000000004',
  recipe_mysorepak: '40000000-0000-4000-8000-000000000005',
  supplier_sv: '50000000-0000-4000-8000-000000000001',
  supplier_kaveri: '50000000-0000-4000-8000-000000000002',
  supplier_thanjavur: '50000000-0000-4000-8000-000000000003',
  supplier_madurai: '50000000-0000-4000-8000-000000000004',
  customer_a: '60000000-0000-4000-8000-000000000001',
  customer_b: '60000000-0000-4000-8000-000000000002',
  customer_anbu: '60000000-0000-4000-8000-000000000003',
  customer_kaveri: '60000000-0000-4000-8000-000000000004',
  customer_metro: '60000000-0000-4000-8000-000000000005',
}

function createSeedDB(): LocalDB {
  const now = new Date().toISOString()
  return {
    settings: [
      {
        id: 1,
        company_name: 'Sri Sarvam Snacks',
        gstin: '33AABCS1429B1ZX',
        state_code: '33',
        variance_tolerance_pct: 3.0,
      },
    ],
    app_users: [
      { id: ID.users.salesman_a, username: 'salesman_a', full_name: 'Salesman A (TN)', role: 'salesman', email: 'salesman_a@sarvamsnacks.in', password: 'Sarvam@SalesTN#26', active: true, must_change_password: false, created_at: now },
      { id: ID.users.salesman_b, username: 'salesman_b', full_name: 'Salesman B (KA)', role: 'salesman', email: 'salesman_b@sarvamsnacks.in', password: 'Sarvam@SalesKA#26', active: true, must_change_password: false, created_at: now },
      { id: ID.users.admin, username: 'admin', full_name: 'Factory Admin', role: 'admin', email: 'admin@sarvamsnacks.in', password: 'Sarvam@Admin#26', active: true, must_change_password: false, created_at: now },
      { id: ID.users.production, username: 'production', full_name: 'Production Supervisor', role: 'production', email: 'production@sarvamsnacks.in', password: 'Sarvam@Kitchen#26', active: true, must_change_password: false, created_at: now },
      { id: ID.users.auditor, username: 'auditor', full_name: 'Chartered Accountant / Auditor', role: 'auditor', email: 'auditor@sarvamsnacks.in', password: 'Sarvam@Audit#26', active: true, must_change_password: false, created_at: now },
      { id: ID.users.owner, username: 'owner', full_name: 'Shop Owner', role: 'owner', email: 'owner@sarvamsnacks.in', password: 'Sarvam@Owner#26', active: true, must_change_password: false, created_at: now },
    ],
    items: [
      { id: ID.items.flour, name: 'Flour', type: 'raw', base_unit: 'kg', hsn: '1101', gst_rate: 5, reorder_level: 50, avg_cost: 42, created_at: now },
      { id: ID.items.oil, name: 'Cooking oil', type: 'raw', base_unit: 'l', hsn: '1511', gst_rate: 5, reorder_level: 10, avg_cost: 140, created_at: now },
      { id: ID.items.spice, name: 'Salt and spice mix', type: 'raw', base_unit: 'kg', hsn: '2103', gst_rate: 5, reorder_level: 2, avg_cost: 200, created_at: now },
      { id: ID.items.pouch, name: '200g pouch', type: 'packaging', base_unit: 'pcs', hsn: '3923', gst_rate: 18, reorder_level: 100, avg_cost: 2.5, created_at: now },
      { id: ID.items.carton, name: 'Carton (20 packets)', type: 'packaging', base_unit: 'pcs', hsn: '4819', gst_rate: 12, reorder_level: 10, avg_cost: 15, created_at: now },
      { id: ID.items.murukku, name: 'Murukku 200g', type: 'finished', base_unit: 'packet', hsn: '21069099', gst_rate: 5, reorder_level: 40, avg_cost: 30, created_at: now },
      { id: ID.items.besan, name: 'Besan (Gram Flour)', type: 'raw', base_unit: 'kg', hsn: '1106', gst_rate: 5, reorder_level: 30, avg_cost: 78, created_at: now },
      { id: ID.items.banana, name: 'Raw Nendran Banana', type: 'raw', base_unit: 'kg', hsn: '0803', gst_rate: 0, reorder_level: 25, avg_cost: 55, created_at: now },
      { id: ID.items.ghee, name: 'Pure Cow Ghee', type: 'raw', base_unit: 'l', hsn: '0405', gst_rate: 12, reorder_level: 8, avg_cost: 580, created_at: now },
      { id: ID.items.cardamom, name: 'Cardamom & Jaggery Mix', type: 'raw', base_unit: 'kg', hsn: '1701', gst_rate: 5, reorder_level: 5, avg_cost: 160, created_at: now },
      { id: ID.items.pouch500, name: '500g Zip Pouch', type: 'packaging', base_unit: 'pcs', hsn: '3923', gst_rate: 18, reorder_level: 80, avg_cost: 4.5, created_at: now },
      { id: ID.items.sweetbox, name: '250g Sweet Box', type: 'packaging', base_unit: 'pcs', hsn: '4819', gst_rate: 12, reorder_level: 60, avg_cost: 9, created_at: now },
      { id: ID.items.murukku500, name: 'Murukku 500g', type: 'finished', base_unit: 'packet', hsn: '21069099', gst_rate: 5, reorder_level: 20, avg_cost: 74, created_at: now },
      { id: ID.items.mixture, name: 'Madras Mixture 200g', type: 'finished', base_unit: 'packet', hsn: '21069099', gst_rate: 5, reorder_level: 30, avg_cost: 34, created_at: now },
      { id: ID.items.chips, name: 'Nendran Banana Chips 200g', type: 'finished', base_unit: 'packet', hsn: '21069099', gst_rate: 5, reorder_level: 25, avg_cost: 42, created_at: now },
      { id: ID.items.mysorepak, name: 'Ghee Mysore Pak 250g', type: 'finished', base_unit: 'packet', hsn: '21069099', gst_rate: 5, reorder_level: 15, avg_cost: 86, created_at: now },
    ],
    products: [
      { id: ID.product_murukku, name: 'Murukku 200g', item_id: ID.items.murukku, pack_size: '200 g', selling_price: 50.0, gst_rate: 5, hsn: '21069099', carton_size: 20, active: true },
      { id: ID.product_murukku500, name: 'Murukku 500g', item_id: ID.items.murukku500, pack_size: '500 g', selling_price: 120.0, gst_rate: 5, hsn: '21069099', carton_size: 10, active: true },
      { id: ID.product_mixture, name: 'Madras Mixture 200g', item_id: ID.items.mixture, pack_size: '200 g', selling_price: 55.0, gst_rate: 5, hsn: '21069099', carton_size: 20, active: true },
      { id: ID.product_chips, name: 'Nendran Banana Chips 200g', item_id: ID.items.chips, pack_size: '200 g', selling_price: 70.0, gst_rate: 5, hsn: '21069099', carton_size: 20, active: true },
      { id: ID.product_mysorepak, name: 'Ghee Mysore Pak 250g', item_id: ID.items.mysorepak, pack_size: '250 g', selling_price: 140.0, gst_rate: 5, hsn: '21069099', carton_size: 12, active: true },
    ],
    recipes: [
      { id: ID.recipe_murukku, product_id: ID.product_murukku, name: 'Murukku 200g standard batch', batch_output_qty: 200, output_unit: 'packet' },
      { id: ID.recipe_murukku500, product_id: ID.product_murukku500, name: 'Murukku 500g standard batch', batch_output_qty: 80, output_unit: 'packet' },
      { id: ID.recipe_mixture, product_id: ID.product_mixture, name: 'Madras Mixture 200g standard batch', batch_output_qty: 200, output_unit: 'packet' },
      { id: ID.recipe_chips, product_id: ID.product_chips, name: 'Nendran Banana Chips 200g standard batch', batch_output_qty: 150, output_unit: 'packet' },
      { id: ID.recipe_mysorepak, product_id: ID.product_mysorepak, name: 'Ghee Mysore Pak 250g standard batch', batch_output_qty: 100, output_unit: 'packet' },
    ],
    recipe_lines: [
      { id: crypto.randomUUID(), recipe_id: ID.recipe_murukku, item_id: ID.items.flour, qty_per_batch: 40 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_murukku, item_id: ID.items.oil, qty_per_batch: 10 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_murukku, item_id: ID.items.spice, qty_per_batch: 1.2 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_murukku, item_id: ID.items.pouch, qty_per_batch: 200 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_murukku, item_id: ID.items.carton, qty_per_batch: 10 },
      // Murukku 500g
      { id: crypto.randomUUID(), recipe_id: ID.recipe_murukku500, item_id: ID.items.flour, qty_per_batch: 40 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_murukku500, item_id: ID.items.oil, qty_per_batch: 10 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_murukku500, item_id: ID.items.spice, qty_per_batch: 1.2 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_murukku500, item_id: ID.items.pouch500, qty_per_batch: 80 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_murukku500, item_id: ID.items.carton, qty_per_batch: 8 },
      // Madras Mixture 200g
      { id: crypto.randomUUID(), recipe_id: ID.recipe_mixture, item_id: ID.items.besan, qty_per_batch: 28 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_mixture, item_id: ID.items.flour, qty_per_batch: 6 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_mixture, item_id: ID.items.oil, qty_per_batch: 11 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_mixture, item_id: ID.items.spice, qty_per_batch: 2 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_mixture, item_id: ID.items.pouch, qty_per_batch: 200 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_mixture, item_id: ID.items.carton, qty_per_batch: 10 },
      // Nendran Banana Chips 200g
      { id: crypto.randomUUID(), recipe_id: ID.recipe_chips, item_id: ID.items.banana, qty_per_batch: 45 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_chips, item_id: ID.items.oil, qty_per_batch: 9 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_chips, item_id: ID.items.spice, qty_per_batch: 0.8 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_chips, item_id: ID.items.pouch, qty_per_batch: 150 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_chips, item_id: ID.items.carton, qty_per_batch: 8 },
      // Ghee Mysore Pak 250g
      { id: crypto.randomUUID(), recipe_id: ID.recipe_mysorepak, item_id: ID.items.besan, qty_per_batch: 10 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_mysorepak, item_id: ID.items.ghee, qty_per_batch: 8 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_mysorepak, item_id: ID.items.cardamom, qty_per_batch: 12 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_mysorepak, item_id: ID.items.sweetbox, qty_per_batch: 100 },
      { id: crypto.randomUUID(), recipe_id: ID.recipe_mysorepak, item_id: ID.items.carton, qty_per_batch: 8 },
    ],
    suppliers: [
      { id: ID.supplier_sv, name: 'SV Traders', gstin: '33AAECS1234F1Z5', phone: '9876500011' },
      { id: ID.supplier_kaveri, name: 'Kaveri Agro Mills', gstin: '33AABCK4421M1Z8', phone: '9842211001' },
      { id: ID.supplier_thanjavur, name: 'Thanjavur Oil Depot', gstin: '33AAACT7812P1Z4', phone: '9842211002' },
      { id: ID.supplier_madurai, name: 'Madurai PackTech', gstin: '33AAACM9011K1Z1', phone: '9842211003' },
    ],
    customers: [
      { id: ID.customer_a, name: 'Retailer A', type: 'retailer', gstin: '33AABCR9876K1Z2', state_code: '33', phone: '9876500021' },
      { id: ID.customer_b, name: 'Distributor B', type: 'distributor', gstin: '29AADCB4567L1ZP', state_code: '29', phone: '9876500022' },
      { id: ID.customer_anbu, name: 'Anbu Super Market (Trichy)', type: 'retailer', gstin: '33AABCA5512H1Z9', state_code: '33', phone: '9843022101' },
      { id: ID.customer_kaveri, name: 'Kaveri Agencies (Madurai)', type: 'distributor', gstin: '33AAACK8841J1Z3', state_code: '33', phone: '9843022102' },
      { id: ID.customer_metro, name: 'Metro Wholesale Mart (Bengaluru)', type: 'distributor', gstin: '29AABCM7721E1Z7', state_code: '29', phone: '9845099201' },
    ],
    purchases: [],
    purchase_lines: [],
    orders: [],
    order_lines: [],
    invoices: [],
    invoice_lines: [],
    dispatches: [],
    dispatch_lines: [],
    payments: [],
    production_runs: [],
    production_run_lines: [],
    stock_movements: (() => {
      const baseMs = Date.now()
      const seedRows = [
        { item_id: ID.items.flour, qty: 100, rate: 42.0, notes: 'Benchmark opening stock' },
        { item_id: ID.items.oil, qty: 30, rate: 140.0, notes: 'Benchmark opening stock' },
        { item_id: ID.items.spice, qty: 5, rate: 200.0, notes: 'Benchmark opening stock' },
        { item_id: ID.items.pouch, qty: 500, rate: 2.5, notes: 'Benchmark opening stock' },
        { item_id: ID.items.carton, qty: 30, rate: 15.0, notes: 'Benchmark opening stock' },
        { item_id: ID.items.murukku, qty: 50, rate: 30.0, notes: 'Benchmark opening stock (standard cost 30.00)' },
        { item_id: ID.items.besan, qty: 80, rate: 78.0, notes: 'Sri Sarvam Snacks opening catalog stock' },
        { item_id: ID.items.banana, qty: 60, rate: 55.0, notes: 'Sri Sarvam Snacks opening catalog stock' },
        { item_id: ID.items.ghee, qty: 15, rate: 580.0, notes: 'Sri Sarvam Snacks opening catalog stock' },
        { item_id: ID.items.cardamom, qty: 12, rate: 160.0, notes: 'Sri Sarvam Snacks opening catalog stock' },
        { item_id: ID.items.pouch500, qty: 250, rate: 4.5, notes: 'Sri Sarvam Snacks opening catalog stock' },
        { item_id: ID.items.sweetbox, qty: 200, rate: 9.0, notes: 'Sri Sarvam Snacks opening catalog stock' },
        { item_id: ID.items.murukku500, qty: 30, rate: 74.0, notes: 'Sri Sarvam Snacks opening catalog stock' },
        { item_id: ID.items.mixture, qty: 60, rate: 34.0, notes: 'Sri Sarvam Snacks opening catalog stock' },
        { item_id: ID.items.chips, qty: 45, rate: 42.0, notes: 'Sri Sarvam Snacks opening catalog stock' },
        { item_id: ID.items.mysorepak, qty: 25, rate: 86.0, notes: 'Sri Sarvam Snacks opening catalog stock' },
      ]
      let prev = 'GENESIS'
      return seedRows.map((s, idx) => {
        const created_at = new Date(baseMs + idx).toISOString()
        const row = {
          id: crypto.randomUUID(),
          item_id: s.item_id,
          qty: s.qty,
          rate: s.rate,
          movement_type: 'opening',
          source_type: 'opening',
          source_id: null,
          batch_no: null,
          expiry_date: null,
          notes: s.notes,
          created_by: null,
          created_at,
          prev_hash: prev,
          row_hash: '',
        }
        row.row_hash = computeMovementHash(row)
        prev = row.row_hash
        return row
      })
    })(),
    credit_notes: [],
    counters: [],
    audit_log: [],
  }
}

function loadDB(): LocalDB {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as LocalDB
      if (!parsed.credit_notes) parsed.credit_notes = []
      // Backfill hash chain if upgrading from pre-hash local storage
      if (parsed.stock_movements.some((m) => !m.row_hash)) {
        let prev = 'GENESIS'
        for (const m of parsed.stock_movements) {
          m.prev_hash = prev
          m.row_hash = computeMovementHash(m as Parameters<typeof computeMovementHash>[0])
          prev = m.row_hash
        }
        saveDB(parsed)
      }
      return parsed
    }
  } catch {
    // ignore storage corruption and re-seed
  }
  const seed = createSeedDB()
  saveDB(seed)
  return seed
}

function saveDB(db: LocalDB) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db))
}

export function resetLocalDemoDB() {
  const seed = createSeedDB()
  saveDB(seed)
}

function getSessionUserId(): string | null {
  return localStorage.getItem(SESSION_KEY)
}

function getCurrentAppUser(db: LocalDB): AppUser | null {
  const uid = getSessionUserId()
  if (!uid) return null
  const u = db.app_users.find((x) => x.id === uid)
  if (!u) return null
  return { id: u.id, username: u.username, full_name: u.full_name, role: u.role as Role }
}

function roundNum(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals)
  return Math.round((val + Number.EPSILON) * factor) / factor
}

function parseJsonArg<T = unknown>(val: unknown): T {
  if (typeof val === 'string') return JSON.parse(val) as T
  return val as T
}

// Foreign-key relation graph matching the SQL schema
type RelDef = { table: keyof LocalDB; kind: 'one' | 'many'; fk: string }
const RELATIONS: Record<string, Record<string, RelDef>> = {
  items: {
    stock_movements: { table: 'stock_movements', kind: 'many', fk: 'item_id' },
  },
  products: {
    items: { table: 'items', kind: 'one', fk: 'item_id' },
  },
  orders: {
    customers: { table: 'customers', kind: 'one', fk: 'customer_id' },
    app_users: { table: 'app_users', kind: 'one', fk: 'salesman_id' },
    order_lines: { table: 'order_lines', kind: 'many', fk: 'order_id' },
  },
  order_lines: {
    products: { table: 'products', kind: 'one', fk: 'product_id' },
    orders: { table: 'orders', kind: 'one', fk: 'order_id' },
  },
  invoices: {
    customers: { table: 'customers', kind: 'one', fk: 'customer_id' },
    dispatches: { table: 'dispatches', kind: 'many', fk: 'invoice_id' },
    payments: { table: 'payments', kind: 'many', fk: 'invoice_id' },
    invoice_lines: { table: 'invoice_lines', kind: 'many', fk: 'invoice_id' },
    credit_notes: { table: 'credit_notes', kind: 'many', fk: 'invoice_id' },
  },
  invoice_lines: {
    products: { table: 'products', kind: 'one', fk: 'product_id' },
    invoices: { table: 'invoices', kind: 'one', fk: 'invoice_id' },
  },
  purchases: {
    suppliers: { table: 'suppliers', kind: 'one', fk: 'supplier_id' },
    purchase_lines: { table: 'purchase_lines', kind: 'many', fk: 'purchase_id' },
  },
  purchase_lines: {
    items: { table: 'items', kind: 'one', fk: 'item_id' },
  },
  stock_movements: {
    items: { table: 'items', kind: 'one', fk: 'item_id' },
  },
  production_runs: {
    products: { table: 'products', kind: 'one', fk: 'product_id' },
    production_run_lines: { table: 'production_run_lines', kind: 'many', fk: 'run_id' },
  },
  production_run_lines: {
    items: { table: 'items', kind: 'one', fk: 'item_id' },
    production_runs: { table: 'production_runs', kind: 'one', fk: 'run_id' },
  },
  payments: {
    customers: { table: 'customers', kind: 'one', fk: 'customer_id' },
    invoices: { table: 'invoices', kind: 'one', fk: 'invoice_id' },
  },
  audit_log: {
    app_users: { table: 'app_users', kind: 'one', fk: 'user_id' },
  },
}

interface SelectField {
  raw: string
  rel?: string
  inner?: boolean
  subSelect?: string
}

function splitTopLevelComma(str: string): string[] {
  const parts: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of str) {
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      if (cur.trim()) parts.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  if (cur.trim()) parts.push(cur.trim())
  return parts
}

function parseSelect(sel: string): SelectField[] {
  return splitTopLevelComma(sel).map((part) => {
    const idx = part.indexOf('(')
    if (idx === -1) return { raw: part }
    const header = part.slice(0, idx).trim()
    const subSelect = part.slice(idx + 1, part.lastIndexOf(')')).trim()
    const [rel, mod] = header.split('!')
    return { raw: part, rel, inner: mod === 'inner', subSelect }
  })
}

function resolveRelations(db: LocalDB, table: string, row: Row, fields: SelectField[]): { full: Row; projected: Row; innerExclude: boolean } {
  const includeAll = fields.some((f) => f.raw === '*')
  const projected: Row = includeAll ? { ...row } : {}
  const full: Row = { ...row }
  let innerExclude = false

  for (const f of fields) {
    if (f.raw === '*') continue
    if (!f.rel) {
      projected[f.raw] = row[f.raw]
      continue
    }
    const relDef = RELATIONS[table]?.[f.rel]
    if (!relDef) {
      projected[f.rel] = null
      full[f.rel] = null
      continue
    }
    const targetRows = db[relDef.table] as Row[]
    const subFields = parseSelect(f.subSelect || '*')
    if (relDef.kind === 'one') {
      const match = targetRows.find((r) => r.id === row[relDef.fk])
      if (!match) {
        projected[f.rel] = null
        full[f.rel] = null
        if (f.inner) innerExclude = true
      } else {
        const sub = resolveRelations(db, relDef.table, match, subFields)
        projected[f.rel] = sub.projected
        full[f.rel] = sub.full
        if (sub.innerExclude) innerExclude = true
      }
    } else {
      const matches = targetRows.filter((r) => r[relDef.fk] === row.id)
      const resolved = matches.map((m) => resolveRelations(db, relDef.table, m, subFields)).filter((x) => !x.innerExclude)
      if (f.inner && resolved.length === 0) innerExclude = true
      projected[f.rel] = resolved.map((x) => x.projected)
      full[f.rel] = resolved.map((x) => x.full)
    }
  }
  return { full, projected, innerExclude }
}

function getNestedValue(obj: Row, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc == null || typeof acc !== 'object') return undefined
    return (acc as Row)[key]
  }, obj)
}

interface QueryResult {
  data: Row | Row[] | null
  error: { message: string } | null
  count: number | null
}

class LocalQueryBuilder {
  private table: keyof LocalDB
  private selectExpr = '*'
  private countMode: 'exact' | null = null
  private headOnly = false
  private filters: ((row: Row) => boolean)[] = []
  private orders: { col: string; ascending: boolean }[] = []
  private limitN: number | null = null
  private singleMode: 'none' | 'maybe' | 'single' = 'none'

  constructor(table: keyof LocalDB) {
    this.table = table
  }

  select(columns = '*', opts?: { count?: 'exact'; head?: boolean }) {
    this.selectExpr = columns
    if (opts?.count) this.countMode = opts.count
    if (opts?.head) this.headOnly = opts.head
    return this
  }

  eq(col: string, val: unknown) {
    this.filters.push((row) => getNestedValue(row, col) === val)
    return this
  }

  neq(col: string, val: unknown) {
    this.filters.push((row) => getNestedValue(row, col) !== val)
    return this
  }

  gte(col: string, val: unknown) {
    this.filters.push((row) => {
      const v = getNestedValue(row, col)
      return v != null && String(v) >= String(val)
    })
    return this
  }

  lte(col: string, val: unknown) {
    this.filters.push((row) => {
      const v = getNestedValue(row, col)
      return v != null && String(v) <= String(val)
    })
    return this
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.orders.push({ col, ascending: opts?.ascending ?? true })
    return this
  }

  limit(n: number) {
    this.limitN = n
    return this
  }

  maybeSingle() {
    this.singleMode = 'maybe'
    return this.exec()
  }

  single() {
    this.singleMode = 'single'
    return this.exec()
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ) {
    return this.exec().then(onfulfilled, onrejected)
  }

  private async exec(): Promise<QueryResult> {
    const db = loadDB()
    const currentUser = getCurrentAppUser(db)
    let rawRows = (db[this.table] as Row[]) ?? []
    if (currentUser?.role === 'salesman') {
      if (this.table === 'orders') {
        rawRows = rawRows.filter((o) => o.salesman_id === currentUser.id)
      } else if (this.table === 'order_lines') {
        const ownOrderIds = new Set(db.orders.filter((o) => o.salesman_id === currentUser.id).map((o) => o.id))
        rawRows = rawRows.filter((ol) => ownOrderIds.has(ol.order_id))
      }
    }
    const fields = parseSelect(this.selectExpr)

    let resolved = rawRows
      .map((r) => resolveRelations(db, this.table, r, fields))
      .filter((x) => !x.innerExclude)

    for (const fn of this.filters) {
      resolved = resolved.filter((x) => fn(x.full))
    }

    for (let i = this.orders.length - 1; i >= 0; i--) {
      const { col, ascending } = this.orders[i]
      resolved.sort((a, b) => {
        const av = getNestedValue(a.full, col)
        const bv = getNestedValue(b.full, col)
        if (av === bv) return 0
        if (av == null) return 1
        if (bv == null) return -1
        const cmp = av < bv ? -1 : 1
        return ascending ? cmp : -cmp
      })
    }

    const totalCount = resolved.length
    if (this.limitN !== null) {
      resolved = resolved.slice(0, this.limitN)
    }

    const projected = resolved.map((x) => x.projected)

    if (this.headOnly) {
      return { data: null, error: null, count: this.countMode === 'exact' ? totalCount : null }
    }
    if (this.singleMode === 'maybe') {
      return { data: projected[0] ?? null, error: null, count: this.countMode === 'exact' ? totalCount : null }
    }
    if (this.singleMode === 'single') {
      if (!projected[0]) return { data: null, error: { message: 'Row not found' }, count: 0 }
      return { data: projected[0], error: null, count: this.countMode === 'exact' ? totalCount : null }
    }
    return { data: projected, error: null, count: this.countMode === 'exact' ? totalCount : null }
  }
}

// ============ SERVER-SIDE BUSINESS LOGIC EMULATION ============

function stockBalance(db: LocalDB, itemId: string): number {
  return db.stock_movements
    .filter((m) => m.item_id === itemId)
    .reduce((acc, m) => acc + Number(m.qty), 0)
}

function addStock(
  db: LocalDB,
  itemId: string,
  qty: number,
  rate: number,
  movementType: string,
  sourceType: string,
  sourceId: string | null,
  userId: string | null,
  batchNo: string | null = null,
  expiryDate: string | null = null,
) {
  const item = db.items.find((i) => i.id === itemId)
  if (!item) throw new Error('Item not found')
  if (qty > 0) {
    const qtyOnHand = stockBalance(db, itemId)
    const curAvg = Number(item.avg_cost ?? 0)
    if (curAvg === 0 || qtyOnHand <= 0) {
      item.avg_cost = roundNum(rate, 4)
    } else {
      item.avg_cost = roundNum((qtyOnHand * curAvg + qty * rate) / (qtyOnHand + qty), 4)
    }
  }
  const lastMove = db.stock_movements[db.stock_movements.length - 1]
  const prevHash = String(lastMove?.row_hash ?? 'GENESIS')
  const lastTs = lastMove?.created_at ? new Date(String(lastMove.created_at)).getTime() : 0
  const createdAt = new Date(Math.max(Date.now(), lastTs + 1)).toISOString()
  const row = {
    id: crypto.randomUUID(),
    item_id: itemId,
    qty,
    rate,
    movement_type: movementType,
    source_type: sourceType,
    source_id: sourceId,
    batch_no: batchNo,
    expiry_date: expiryDate,
    notes: null,
    created_by: userId,
    created_at: createdAt,
    prev_hash: prevHash,
    row_hash: '',
  }
  row.row_hash = computeMovementHash(row)
  db.stock_movements.push(row)
}

function executeRpc(fn: string, args: Row): unknown {
  const db = loadDB()
  const user = getCurrentAppUser(db)
  if (!user || user.active === false) throw new Error('Not authenticated')
  const role = user.role

  switch (fn) {
    case 'fn_stock_balance': {
      return stockBalance(db, args.p_item)
    }

    case 'fn_record_purchase': {
      if (!['admin', 'production', 'owner'].includes(role)) {
        throw new Error('Only admin or production staff can record purchases')
      }
      const lines = parseJsonArg<{ item_id: string; qty: number; rate: number }[]>(args.p_lines)
      if (!lines || lines.length === 0) throw new Error('Purchase must have at least one line')
      const purchaseId = crypto.randomUUID()
      const now = new Date().toISOString()
      let total = 0
      for (const l of lines) {
        const qty = Number(l.qty)
        const rate = Number(l.rate)
        if (!qty || qty <= 0) throw new Error('Quantity must be positive')
        if (isNaN(rate) || rate < 0) throw new Error('Rate must not be negative')
        const amount = roundNum(qty * rate, 2)
        total = roundNum(total + amount, 2)
        db.purchase_lines.push({
          id: crypto.randomUUID(),
          purchase_id: purchaseId,
          item_id: l.item_id,
          qty,
          rate,
          amount,
        })
        addStock(db, l.item_id, qty, rate, 'purchase', 'purchase', purchaseId, user.id)
      }
      db.purchases.push({
        id: purchaseId,
        purchase_date: now.slice(0, 10),
        supplier_id: args.p_supplier ?? null,
        bill_no: args.p_bill_no ?? null,
        notes: args.p_notes ?? null,
        total_amount: total,
        created_by: user.id,
        created_at: now,
      })
      db.audit_log.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        action: 'create',
        entity: 'purchase',
        entity_id: purchaseId,
        details: { total },
        created_at: now,
      })
      saveDB(db)
      return purchaseId
    }

    case 'fn_create_production_run': {
      if (!['admin', 'production', 'owner'].includes(role)) {
        throw new Error('Only production staff or admin can record production runs')
      }
      const actualOutput = Number(args.p_actual_output)
      if (isNaN(actualOutput) || actualOutput < 0) throw new Error('Actual output must not be negative')
      const batchCount = args.p_batch_count != null ? Number(args.p_batch_count) : 1
      if (!batchCount || batchCount <= 0) throw new Error('Batch count must be positive')
      const expiryDate: string | null = args.p_expiry_date ? String(args.p_expiry_date) : null
      const recipe = db.recipes.find((r) => r.product_id === args.p_product)
      if (!recipe) throw new Error('No BOM (recipe) defined for this product')
      const tolerance = Number(db.settings[0]?.variance_tolerance_pct ?? 3)
      const runDate = String(args.p_run_date || new Date().toISOString().slice(0, 10))
      const yr = runDate.slice(0, 4)
      const seq =
        db.production_runs
          .filter((r) => String(r.run_no).startsWith(`RUN-${yr}-`))
          .reduce((mx, r) => Math.max(mx, parseInt(String(r.run_no).split('-').pop() || '0', 10)), 0) + 1
      const padSeq4 = String(seq).padStart(4, '0')
      const padSeq3 = String(seq).padStart(3, '0')
      const runNo = `RUN-${yr}-${padSeq4}`
      const batchNo = args.p_batch_no || `BATCH-${runDate.replace(/-/g, '')}-${padSeq3}`
      const runId = crypto.randomUUID()
      const now = new Date().toISOString()

      const actuals = parseJsonArg<{ item_id: string; actual_qty: number }[]>(args.p_actuals) ?? []
      const recipeLines = db.recipe_lines.filter((rl) => rl.recipe_id === recipe.id)

      // Validate raw/packaging stock cover before issuing
      for (const rl of recipeLines) {
        const actualQty = actuals
          .filter((a) => a.item_id === rl.item_id)
          .reduce((sum, a) => sum + Number(a.actual_qty), 0)
        if (actualQty < 0) throw new Error('Actual material quantity must not be negative')
        const item = db.items.find((i) => i.id === rl.item_id)
        const have = stockBalance(db, rl.item_id)
        if (have < actualQty) {
          throw new Error(
            `Insufficient raw/packaging stock for ${item?.name ?? 'item'}: need ${actualQty} ${item?.base_unit ?? ''}, only ${have} ${item?.base_unit ?? ''} available`,
          )
        }
      }

      let materialCost = 0

      for (const rl of recipeLines) {
        const actualQty = actuals
          .filter((a) => a.item_id === rl.item_id)
          .reduce((sum, a) => sum + Number(a.actual_qty), 0)
        const planned = roundNum(Number(rl.qty_per_batch) * batchCount, 3)
        const varQty = actualQty - planned
        const varPct = planned === 0 ? 0 : roundNum(((actualQty - planned) / planned) * 100, 2)
        const flagged = Math.abs(varPct) > tolerance
        db.production_run_lines.push({
          id: crypto.randomUUID(),
          run_id: runId,
          item_id: rl.item_id,
          planned_qty: planned,
          actual_qty: actualQty,
          variance_qty: varQty,
          variance_pct: varPct,
          flagged,
        })
        const item = db.items.find((i) => i.id === rl.item_id)
        const avgCost = Number(item?.avg_cost ?? 0)
        materialCost = roundNum(materialCost + roundNum(actualQty * avgCost, 2), 2)
        addStock(db, rl.item_id, -actualQty, avgCost, 'production_issue', 'production_run', runId, user.id, batchNo, null)
      }

      const labour = Number(args.p_labour ?? 0)
      const powerGas = Number(args.p_power_gas ?? 0)
      const other = Number(args.p_other ?? 0)
      const totalCost = roundNum(materialCost + labour + powerGas + other, 2)
      const costPerPacket = actualOutput > 0 ? roundNum(totalCost / actualOutput, 2) : 0
      const prod = db.products.find((p) => p.id === args.p_product)
      if (!prod) throw new Error('Product not found')
      addStock(db, prod.item_id, actualOutput, costPerPacket, 'production_receipt', 'production_run', runId, user.id, batchNo, expiryDate)

      db.production_runs.push({
        id: runId,
        run_no: runNo,
        batch_no: batchNo,
        batch_count: batchCount,
        expiry_date: expiryDate,
        product_id: args.p_product,
        recipe_id: recipe.id,
        run_date: runDate,
        expected_output: roundNum(Number(recipe.batch_output_qty) * batchCount, 3),
        actual_good_output: actualOutput,
        damaged_packets: Number(args.p_damaged ?? 0),
        cartons_used: Number(args.p_cartons ?? 0),
        labour_cost: labour,
        power_gas_cost: powerGas,
        other_cost: other,
        material_cost: materialCost,
        total_cost: totalCost,
        cost_per_packet: costPerPacket,
        status: 'completed',
        version: 1,
        created_by: user.id,
        created_at: now,
      })
      db.audit_log.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        action: 'create',
        entity: 'production_run',
        entity_id: runId,
        details: { run_no: runNo, batch_count: batchCount, good_output: actualOutput, cost_per_packet: costPerPacket },
        created_at: now,
      })
      saveDB(db)
      return runId
    }

    case 'fn_submit_order': {
      const existing = db.orders.find((o) => o.idempotency_key === args.p_idempotency_key)
      if (existing) return existing.id
      if (!['salesman', 'admin', 'owner'].includes(role)) {
        throw new Error('Only salesmen can submit orders')
      }
      const lines = parseJsonArg<{ product_id: string; qty: number }[]>(args.p_lines)
      if (!lines || lines.length === 0) throw new Error('Order must have at least one line')
      const orderId = crypto.randomUUID()
      const now = new Date().toISOString()

      for (const l of lines) {
        const qty = Number(l.qty)
        if (!qty || qty <= 0) throw new Error('Quantity must be positive')
        const prod = db.products.find((p) => p.id === l.product_id)
        if (!prod) throw new Error('Unknown product')
        db.order_lines.push({
          id: crypto.randomUUID(),
          order_id: orderId,
          product_id: l.product_id,
          qty,
          rate: Number(prod.selling_price),
        })
      }
      db.orders.push({
        id: orderId,
        idempotency_key: args.p_idempotency_key,
        salesman_id: user.id,
        customer_id: args.p_customer,
        status: 'submitted',
        version: 1,
        notes: args.p_notes ?? null,
        rejection_reason: null,
        created_at: now,
      })
      db.audit_log.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        action: 'create',
        entity: 'order',
        entity_id: orderId,
        details: { customer_id: args.p_customer, lines: lines.length },
        created_at: now,
      })
      saveDB(db)
      return orderId
    }

    case 'fn_update_order': {
      if (!['admin', 'owner'].includes(role)) throw new Error('Only admin can edit orders')
      const order = db.orders.find((o) => o.id === args.p_order)
      if (!order) throw new Error('Order not found')
      if (order.status !== 'submitted') throw new Error('Only submitted orders can be edited')
      const lines = parseJsonArg<{ id: string; qty: number; rate: number }[]>(args.p_lines)
      if (!lines || lines.length === 0) throw new Error('Order must have at least one line')
      const before = db.order_lines
        .filter((ol) => ol.order_id === order.id)
        .map((ol) => ({ id: ol.id, product_id: ol.product_id, qty: ol.qty, rate: ol.rate }))
      for (const l of lines) {
        const qty = Number(l.qty)
        const rate = Number(l.rate)
        if (!qty || qty <= 0) throw new Error('Quantity must be positive')
        if (isNaN(rate) || rate < 0) throw new Error('Rate must not be negative')
        const ol = db.order_lines.find((x) => x.id === l.id && x.order_id === order.id)
        if (!ol) throw new Error(`Order line ${l.id} not found on order`)
        ol.qty = qty
        ol.rate = rate
      }
      order.version += 1
      db.audit_log.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        action: 'update',
        entity: 'order',
        entity_id: order.id,
        details: { before, after: lines },
        created_at: new Date().toISOString(),
      })
      saveDB(db)
      return null
    }

    case 'fn_approve_order': {
      if (!['admin', 'owner'].includes(role)) throw new Error('Only admin can approve orders')
      const order = db.orders.find((o) => o.id === args.p_order)
      if (!order) throw new Error('Order not found')
      if (order.status !== 'submitted') throw new Error('Only submitted orders can be approved')
      const lines = db.order_lines.filter((ol) => ol.order_id === order.id)
      for (const ol of lines) {
        const prod = db.products.find((p) => p.id === ol.product_id)
        const have = stockBalance(db, prod!.item_id)
        const need = Number(ol.qty)
        if (have < need) {
          const short = need - have
          throw new Error(`Insufficient stock: need ${need} packets, only ${have} available. Shortage: ${short} packets`)
        }
      }
      order.status = 'approved'
      order.version += 1
      db.audit_log.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        action: 'approve',
        entity: 'order',
        entity_id: order.id,
        details: { status: 'approved' },
        created_at: new Date().toISOString(),
      })
      saveDB(db)
      return null
    }

    case 'fn_reject_order': {
      if (!['admin', 'owner'].includes(role)) throw new Error('Only admin can reject orders')
      const order = db.orders.find((o) => o.id === args.p_order && o.status === 'submitted')
      if (!order) throw new Error('Order not found or not in submitted state')
      order.status = 'rejected'
      order.rejection_reason = args.p_reason
      order.version += 1
      db.audit_log.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        action: 'reject',
        entity: 'order',
        entity_id: order.id,
        details: { reason: args.p_reason },
        created_at: new Date().toISOString(),
      })
      saveDB(db)
      return null
    }

    case 'fn_create_invoice': {
      if (!['admin', 'owner'].includes(role)) throw new Error('Only admin can raise invoices')
      const order = db.orders.find((o) => o.id === args.p_order)
      if (!order) throw new Error('Order not found')
      const customer = db.customers.find((c) => c.id === order.customer_id)
      if (!customer) throw new Error('Customer not found')
      if (!['approved', 'invoiced'].includes(order.status)) {
        throw new Error('Order must be approved before invoicing')
      }
      if (db.invoices.some((i) => i.order_id === order.id && i.status !== 'cancelled')) {
        throw new Error('An active invoice already exists for this order')
      }

      const d = new Date()
      const m = d.getMonth() + 1
      const y = d.getFullYear()
      const fy = m >= 4 ? `${y}-${String(y + 1).slice(2)}` : `${y - 1}-${String(y).slice(2)}`
      let counter = db.counters.find((c) => c.fy === fy)
      if (!counter) {
        counter = { fy, last_invoice: 0 }
        db.counters.push(counter)
      }
      counter.last_invoice += 1
      const invoiceNo = `${fy}/${String(counter.last_invoice).padStart(4, '0')}`
      const isLocal = customer.state_code === db.settings[0].state_code
      const invoiceId = crypto.randomUUID()
      const now = new Date().toISOString()

      let taxable = 0
      let cgst = 0
      let sgst = 0
      let igst = 0
      const orderLines = db.order_lines.filter((ol) => ol.order_id === order.id)
      for (const ol of orderLines) {
        const prod = db.products.find((p) => p.id === ol.product_id)!
        const taxableLine = roundNum(Number(ol.qty) * Number(ol.rate), 2)
        const tax = roundNum((taxableLine * Number(prod.gst_rate)) / 100, 2)
        const lineCgst = isLocal ? roundNum(tax / 2, 2) : 0
        const lineSgst = isLocal ? roundNum(tax / 2, 2) : 0
        const lineIgst = isLocal ? 0 : tax
        taxable = roundNum(taxable + taxableLine, 2)
        cgst = roundNum(cgst + lineCgst, 2)
        sgst = roundNum(sgst + lineSgst, 2)
        igst = roundNum(igst + lineIgst, 2)
        db.invoice_lines.push({
          id: crypto.randomUUID(),
          invoice_id: invoiceId,
          product_id: ol.product_id,
          hsn: prod.hsn,
          qty: Number(ol.qty),
          rate: Number(ol.rate),
          taxable: taxableLine,
          cgst: lineCgst,
          sgst: lineSgst,
          igst: lineIgst,
        })
      }

      const total = roundNum(taxable + cgst + sgst + igst, 2)
      db.invoices.push({
        id: invoiceId,
        invoice_no: invoiceNo,
        fy,
        order_id: order.id,
        customer_id: order.customer_id,
        place_of_supply: customer.state_code,
        taxable,
        cgst,
        sgst,
        igst,
        total,
        status: 'issued',
        created_by: user.id,
        created_at: now,
      })
      order.status = 'invoiced'
      db.audit_log.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        action: 'create',
        entity: 'invoice',
        entity_id: invoiceId,
        details: { invoice_no: invoiceNo, order_id: order.id },
        created_at: now,
      })
      saveDB(db)
      return invoiceId
    }

    case 'fn_record_dispatch': {
      if (!['admin', 'owner'].includes(role)) throw new Error('Only admin can record dispatch')
      const inv = db.invoices.find((i) => i.id === args.p_invoice)
      if (!inv) throw new Error('Invoice not found')
      if (inv.status === 'cancelled') throw new Error('Cannot dispatch a cancelled invoice')
      const invLines = db.invoice_lines.filter((il) => il.invoice_id === inv.id)
      const lines =
        parseJsonArg<{ product_id: string; qty: number }[]>(args.p_lines) ??
        invLines.map((il) => ({ product_id: il.product_id, qty: il.qty }))
      const dispatchId = crypto.randomUUID()
      const now = new Date().toISOString()

      for (const rec of lines) {
        const invLine = invLines.find((il) => il.product_id === rec.product_id)
        if (!invLine) throw new Error(`Product ${rec.product_id} is not on this invoice`)
        const qty = Number(rec.qty)
        if (!qty || qty <= 0) throw new Error('Dispatch quantity must be positive')
        const existingDispatches = db.dispatches.filter((d) => d.invoice_id === inv.id).map((d) => d.id)
        const alreadyDispatched = db.dispatch_lines
          .filter((dl) => existingDispatches.includes(dl.dispatch_id) && dl.product_id === rec.product_id)
          .reduce((a, dl) => a + Number(dl.qty), 0)
        if (alreadyDispatched + qty > Number(invLine.qty)) {
          throw new Error(`Cannot dispatch more than invoiced (invoiced ${invLine.qty}, already dispatched ${alreadyDispatched})`)
        }
        const prod = db.products.find((p) => p.id === rec.product_id)!
        const item = db.items.find((i) => i.id === prod.item_id)!
        addStock(db, item.id, -qty, Number(item.avg_cost), 'sale_dispatch', 'dispatch', dispatchId, user.id)
        db.dispatch_lines.push({
          id: crypto.randomUUID(),
          dispatch_id: dispatchId,
          product_id: rec.product_id,
          qty,
        })
      }

      db.dispatches.push({
        id: dispatchId,
        invoice_id: inv.id,
        dispatch_date: now.slice(0, 10),
        created_by: user.id,
        created_at: now,
      })
      inv.status = 'dispatched'
      db.audit_log.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        action: 'dispatch',
        entity: 'invoice',
        entity_id: inv.id,
        details: { dispatch_id: dispatchId, invoice_no: inv.invoice_no },
        created_at: now,
      })
      saveDB(db)
      return dispatchId
    }

    case 'fn_record_payment': {
      if (!['admin', 'owner'].includes(role)) throw new Error('Only admin can record payments')
      const amount = Number(args.p_amount)
      if (!amount || amount <= 0) throw new Error('Payment must be positive')
      const inv = db.invoices.find((i) => i.id === args.p_invoice)
      if (!inv) throw new Error('Invoice not found')
      const paid = db.payments
        .filter((p) => p.invoice_id === inv.id)
        .reduce((a, p) => a + Number(p.amount), 0)
      if (paid + amount > Number(inv.total)) {
        throw new Error(`Payment exceeds invoice total (total ${inv.total}, already received ${paid})`)
      }
      const payId = crypto.randomUUID()
      const now = new Date().toISOString()
      db.payments.push({
        id: payId,
        invoice_id: inv.id,
        customer_id: inv.customer_id,
        amount: roundNum(amount, 2),
        mode: args.p_mode || 'cash',
        payment_date: now.slice(0, 10),
        notes: args.p_notes ?? null,
        created_by: user.id,
        created_at: now,
      })
      db.audit_log.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        action: 'create',
        entity: 'payment',
        entity_id: payId,
        details: { invoice_no: inv.invoice_no, amount: roundNum(amount, 2), mode: args.p_mode || 'cash' },
        created_at: now,
      })
      saveDB(db)
      return payId
    }

    case 'fn_cancel_invoice': {
      if (!['admin', 'owner'].includes(role)) throw new Error('Only admin can cancel invoices')
      const inv = db.invoices.find((i) => i.id === args.p_invoice)
      if (!inv) throw new Error('Invoice not found')
      if (inv.status === 'cancelled') throw new Error('Invoice is already cancelled')
      const paid = db.payments
        .filter((p) => p.invoice_id === inv.id)
        .reduce((a, p) => a + Number(p.amount), 0)
      if (paid > 0) {
        throw new Error(`Cannot cancel an invoice with recorded payments (Rs ${paid} received)`)
      }
      const seq = db.credit_notes.length + 1
      const cnNo = `CN-${inv.fy}/${String(seq).padStart(4, '0')}`
      const cnId = crypto.randomUUID()
      const now = new Date().toISOString()
      const reason = String(args.p_reason || '').trim() || 'Cancelled via credit note'

      db.credit_notes.push({
        id: cnId,
        credit_note_no: cnNo,
        invoice_id: inv.id,
        customer_id: inv.customer_id,
        reason,
        total: Number(inv.total),
        created_by: user.id,
        created_at: now,
      })

      const dispIds = db.dispatches.filter((d) => d.invoice_id === inv.id).map((d) => d.id)
      const dispLines = db.dispatch_lines.filter((dl) => dispIds.includes(dl.dispatch_id))
      const qtyByProd = new Map<string, number>()
      for (const dl of dispLines) {
        qtyByProd.set(dl.product_id, (qtyByProd.get(dl.product_id) ?? 0) + Number(dl.qty))
      }
      for (const [pid, qty] of qtyByProd.entries()) {
        const prod = db.products.find((p) => p.id === pid)!
        const item = db.items.find((i) => i.id === prod.item_id)!
        addStock(db, item.id, qty, Number(item.avg_cost), 'credit_note_return', 'credit_note', cnId, user.id)
      }

      inv.status = 'cancelled'
      db.audit_log.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        action: 'cancel',
        entity: 'invoice',
        entity_id: inv.id,
        details: { credit_note_no: cnNo, reason },
        created_at: now,
      })
      saveDB(db)
      return cnId
    }

    case 'fn_ledger_integrity': {
      return db.items
        .map((i) => ({ item_name: i.name, balance: stockBalance(db, i.id) }))
        .sort((a, b) => a.item_name.localeCompare(b.item_name))
    }

    case 'fn_update_settings': {
      if (!['admin', 'owner'].includes(role)) throw new Error('Only admin or owner can update shop settings')
      const tol = Number(args.p_tolerance)
      if (isNaN(tol) || tol < 0 || tol > 50) throw new Error('Variance tolerance must be between 0 and 50')
      const s = db.settings[0]
      if (String(args.p_company_name || '').trim()) s.company_name = String(args.p_company_name).trim()
      if (String(args.p_gstin || '').trim()) s.gstin = String(args.p_gstin).trim()
      if (String(args.p_state_code || '').trim()) s.state_code = String(args.p_state_code).trim()
      s.variance_tolerance_pct = tol
      db.audit_log.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        action: 'update',
        entity: 'settings',
        entity_id: null,
        details: { company_name: s.company_name, gstin: s.gstin, state_code: s.state_code, tolerance: tol },
        created_at: new Date().toISOString(),
      })
      saveDB(db)
      return null
    }

    case 'fn_create_staff': {
      if (!['owner', 'admin'].includes(role)) throw new Error('Only owner or admin can create staff accounts')
      const staffRole = String(args.p_role || '') as Role
      if (!['salesman', 'admin', 'production', 'auditor', 'owner'].includes(staffRole)) {
        throw new Error(`Invalid role: ${staffRole}`)
      }
      if (['owner', 'admin'].includes(staffRole) && role !== 'owner') {
        throw new Error('Only the owner can create admin or owner accounts')
      }
      const uname = String(args.p_username || '').trim().toLowerCase()
      const fullName = String(args.p_full_name || '').trim()
      const email = String(args.p_email || '').trim().toLowerCase() || `${uname}@sarvamsnacks.in`
      const tempPw = String(args.p_temp_password || '')
      if (!/^[a-z0-9_]{3,30}$/.test(uname)) {
        throw new Error('Staff ID must be 3-30 lowercase letters, numbers, or underscores')
      }
      if (!fullName) throw new Error('Full name is required')
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Valid email address is required')
      if (tempPw.length < 8) throw new Error('Temporary password must be at least 8 characters')
      if (db.app_users.some((x) => x.username === uname)) throw new Error(`Staff ID "${uname}" is already in use`)
      if (db.app_users.some((x) => x.email.toLowerCase() === email)) throw new Error(`Email "${email}" is already registered`)

      const uid = crypto.randomUUID()
      const now = new Date().toISOString()
      db.app_users.push({
        id: uid,
        username: uname,
        full_name: fullName,
        role: staffRole,
        email,
        password: tempPw,
        active: true,
        must_change_password: true,
        created_at: now,
      })
      db.audit_log.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        action: 'create_staff',
        entity: 'app_users',
        entity_id: uid,
        details: { username: uname, role: staffRole, email },
        created_at: now,
      })
      saveDB(db)
      return uid
    }

    case 'fn_reset_staff_password': {
      if (!['owner', 'admin'].includes(role)) throw new Error('Only owner or admin can reset passwords')
      const target = db.app_users.find((x) => x.id === args.p_user_id)
      if (!target) throw new Error('Staff account not found')
      if (['owner', 'admin'].includes(target.role) && role !== 'owner' && target.id !== user.id) {
        throw new Error('Only the owner can reset admin or owner passwords')
      }
      const tempPw = String(args.p_temp_password || '')
      if (tempPw.length < 8) throw new Error('Temporary password must be at least 8 characters')
      target.password = tempPw
      target.must_change_password = true
      db.audit_log.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        action: 'reset_password',
        entity: 'app_users',
        entity_id: target.id,
        details: { username: target.username },
        created_at: new Date().toISOString(),
      })
      saveDB(db)
      return null
    }

    case 'fn_toggle_staff_active': {
      if (!['owner', 'admin'].includes(role)) throw new Error('Only owner or admin can enable or disable staff accounts')
      const target = db.app_users.find((x) => x.id === args.p_user_id)
      if (!target) throw new Error('Staff account not found')
      if (target.id === user.id) throw new Error('You cannot deactivate your own active session')
      if (['owner', 'admin'].includes(target.role) && role !== 'owner') {
        throw new Error('Only the owner can modify admin or owner accounts')
      }
      const active = Boolean(args.p_active)
      target.active = active
      db.audit_log.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        action: active ? 'enable_staff' : 'disable_staff',
        entity: 'app_users',
        entity_id: target.id,
        details: { username: target.username },
        created_at: new Date().toISOString(),
      })
      saveDB(db)
      return null
    }

    case 'fn_clear_must_change_password': {
      const me = db.app_users.find((x) => x.id === user.id)
      if (me) me.must_change_password = false
      saveDB(db)
      return null
    }

    default:
      throw new Error(`Unknown RPC function: ${fn}`)
  }
}

export const localSupabase = {
  auth: {
    async getUser() {
      const db = loadDB()
      const uid = getSessionUserId()
      if (!uid) return { data: { user: null }, error: null }
      const u = db.app_users.find((x) => x.id === uid)
      if (!u || u.active === false) return { data: { user: null }, error: null }
      return { data: { user: { id: u.id, email: u.email } }, error: null }
    },
    async signInWithPassword({ email, password }: { email: string; password: string }) {
      const db = loadDB()
      const u = db.app_users.find((x) => x.email.toLowerCase() === email.toLowerCase() && x.password === password)
      if (!u) {
        return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } }
      }
      if (u.active === false) {
        return { data: { user: null, session: null }, error: { message: 'User is banned' } }
      }
      localStorage.setItem(SESSION_KEY, u.id)
      return { data: { user: { id: u.id, email: u.email }, session: { access_token: 'local' } }, error: null }
    },
    async updateUser({ password }: { password?: string }) {
      const db = loadDB()
      const uid = getSessionUserId()
      if (!uid) return { data: { user: null }, error: { message: 'Not authenticated' } }
      const u = db.app_users.find((x) => x.id === uid)
      if (!u) return { data: { user: null }, error: { message: 'User not found' } }
      if (password) {
        if (password.length < 8) return { data: { user: null }, error: { message: 'Password must be at least 8 characters' } }
        u.password = password
      }
      saveDB(db)
      return { data: { user: { id: u.id, email: u.email } }, error: null }
    },
    async signOut() {
      localStorage.removeItem(SESSION_KEY)
      return { error: null }
    },
  },
  from(table: keyof LocalDB) {
    return new LocalQueryBuilder(table)
  },
  async rpc(fn: string, args: Row = {}) {
    try {
      const data = executeRpc(fn, args)
      return { data, error: null }
    } catch (e) {
      return { data: null, error: { message: e instanceof Error ? e.message : 'RPC failed' } }
    }
  },
}
