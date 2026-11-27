export interface ForensicsRunLine {
  planned_qty: number
  actual_qty: number
  variance_pct: number
  flagged: boolean
  items: {
    name: string
    base_unit: string
    avg_cost: number
    type?: string
  } | null
}

export interface ForensicsRunInput {
  run_no: string
  expected_output: number
  actual_good_output: number
  damaged_packets: number
  cost_per_packet: number
  products: {
    name: string
    pack_size?: string | null
    selling_price?: number | null
  } | null
  production_run_lines: ForensicsRunLine[]
}

export interface LossForensicsReport {
  packWeightKg: number
  expectedMassKg: number
  actualMassKg: number
  missingMassKg: number
  solidInputKg: number
  oilInputL: number
  yieldShortfallPackets: number
  packagingTearPackets: number
  processLossPackets: number
  pouchesIssued: number
  pouchDiscrepancy: number
  pouchMaterialCost: number
  packagingLossValue: number
  excessMaterialCost: number
  processLossValue: number
  totalForensicImpact: number
  lostPotentialRevenue: number
  excessMaterialDetails: { name: string; extraQty: number; unit: string; cost: number; variancePct: number }[]
  diagnoses: { kind: 'warn' | 'error' | 'ok'; title: string; detail: string }[]
}

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
const r3 = (v: number) => Math.round((v + Number.EPSILON) * 1000) / 1000

/** Parse pack_size strings like "200 g", "500g", "1 kg" into kg per packet. Defaults to 0.2 kg. */
export function parsePackWeightKg(packSize?: string | null): number {
  if (!packSize) return 0.2
  const m = packSize.toLowerCase().match(/(\d+(?:\.\d+)?)\s*(kg|g)\b/)
  if (!m) return 0.2
  const n = Number(m[1])
  return m[2] === 'kg' ? n : n / 1000
}

/**
 * Computes physical mass-balance and separates Packaging Tear Loss vs Process/Frying Loss
 * for a production run.
 */
export function analyzeLossForensics(run: ForensicsRunInput, tolerancePct = 3): LossForensicsReport {
  const packWeightKg = parsePackWeightKg(run.products?.pack_size)
  const expectedOutput = Number(run.expected_output)
  const goodOutput = Number(run.actual_good_output)
  const damaged = Number(run.damaged_packets ?? 0)
  const costPerPacket = Number(run.cost_per_packet ?? 0)
  const sellingPrice = Number(run.products?.selling_price ?? 50)

  const expectedMassKg = r3(expectedOutput * packWeightKg)
  const actualMassKg = r3(goodOutput * packWeightKg)
  const missingMassKg = r3(Math.max(0, expectedMassKg - actualMassKg))

  let solidInputKg = 0
  let oilInputL = 0
  let pouchesIssued = 0
  let pouchAvgCost = 0
  let excessMaterialCost = 0
  const excessMaterialDetails: LossForensicsReport['excessMaterialDetails'] = []

  for (const line of run.production_run_lines) {
    const name = line.items?.name ?? ''
    const unit = line.items?.base_unit ?? ''
    const avgCost = Number(line.items?.avg_cost ?? 0)
    const actual = Number(line.actual_qty)
    const planned = Number(line.planned_qty)
    const isPackaging = line.items?.type === 'packaging' || unit === 'pcs'

    if (unit === 'kg') solidInputKg = r3(solidInputKg + actual)
    else if (unit === 'g') solidInputKg = r3(solidInputKg + actual / 1000)
    else if (unit === 'l') oilInputL = r3(oilInputL + actual)
    else if (unit === 'ml') oilInputL = r3(oilInputL + actual / 1000)

    if (/pouch/i.test(name)) {
      pouchesIssued += actual
      pouchAvgCost = avgCost
    }

    if (!isPackaging && actual > planned && Number(line.variance_pct) > tolerancePct) {
      const extraQty = r3(actual - planned)
      const cost = r2(extraQty * avgCost)
      excessMaterialCost = r2(excessMaterialCost + cost)
      excessMaterialDetails.push({
        name,
        extraQty,
        unit,
        cost,
        variancePct: Number(line.variance_pct),
      })
    }
  }

  const yieldShortfallPackets = Math.max(0, r3(expectedOutput - goodOutput))
  const packagingTearPackets = Math.min(yieldShortfallPackets, damaged)
  const processLossPackets = Math.max(0, r3(yieldShortfallPackets - packagingTearPackets))

  const pouchDiscrepancy = pouchesIssued > 0 ? r3(pouchesIssued - (goodOutput + damaged)) : 0
  const pouchMaterialCost = r2(damaged * pouchAvgCost)
  const packagingLossValue = r2(packagingTearPackets * costPerPacket)
  const processLossValue = r2(processLossPackets * costPerPacket)
  const totalForensicImpact = r2(excessMaterialCost + packagingLossValue + processLossValue)
  const lostPotentialRevenue = r2(yieldShortfallPackets * sellingPrice)

  const diagnoses: LossForensicsReport['diagnoses'] = []
  const oilExcess = excessMaterialDetails.find((d) => /oil/i.test(d.name))

  if (oilExcess && processLossPackets > 0) {
    diagnoses.push({
      kind: 'error',
      title: 'Process / Frying Loss Detected',
      detail: `${oilExcess.extraQty} ${oilExcess.unit} excess ${oilExcess.name} (+${oilExcess.variancePct.toFixed(2)}% = Rs ${oilExcess.cost.toFixed(2)}) combined with ${processLossPackets} unfilled packet equivalents (Rs ${processLossValue.toFixed(2)}). Likely oil over-absorption, frying temperature drop, or burnt scrap.`,
    })
  } else if (processLossPackets > 0) {
    diagnoses.push({
      kind: 'warn',
      title: 'Unfilled Batch Output Shortfall',
      detail: `${processLossPackets} expected packets (Rs ${processLossValue.toFixed(2)}) never reached pouching — indicates dough/cooking scrap or moisture loss.`,
    })
  } else if (excessMaterialDetails.length > 0) {
    for (const ex of excessMaterialDetails) {
      diagnoses.push({
        kind: 'warn',
        title: `Excess ${ex.name} Consumption`,
        detail: `${ex.extraQty} ${ex.unit} over BOM (+${ex.variancePct.toFixed(2)}% = Rs ${ex.cost.toFixed(2)}).`,
      })
    }
  }

  if (damaged > 0) {
    diagnoses.push({
      kind: 'warn',
      title: 'Packaging Tear / Seal Loss',
      detail: `${damaged} damaged pouches used (Rs ${pouchMaterialCost.toFixed(2)} pouch material already inside run cost) and ${packagingTearPackets} packet(s) of lost good output (Rs ${packagingLossValue.toFixed(2)}).`,
    })
  }

  if (pouchDiscrepancy !== 0) {
    diagnoses.push({
      kind: 'error',
      title: 'Pouch Reconciliation Mismatch',
      detail: `${pouchesIssued} pouches issued vs ${goodOutput + damaged} accounted (${goodOutput} good + ${damaged} damaged) — ${Math.abs(pouchDiscrepancy)} pouch(es) unaccounted.`,
    })
  }

  if (diagnoses.length === 0) {
    diagnoses.push({
      kind: 'ok',
      title: 'Mass Balance Healthy',
      detail: 'Output yield and material usage are within tolerance with zero damaged pouches.',
    })
  }

  return {
    packWeightKg,
    expectedMassKg,
    actualMassKg,
    missingMassKg,
    solidInputKg,
    oilInputL,
    yieldShortfallPackets,
    packagingTearPackets,
    processLossPackets,
    pouchesIssued,
    pouchDiscrepancy,
    pouchMaterialCost,
    packagingLossValue,
    excessMaterialCost,
    processLossValue,
    totalForensicImpact,
    lostPotentialRevenue,
    excessMaterialDetails,
    diagnoses,
  }
}
