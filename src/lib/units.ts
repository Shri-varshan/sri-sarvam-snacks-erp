export type StockUnit = 'kg' | 'g' | 'l' | 'ml' | 'pcs' | 'packet'

const MASS_TO_G: Record<string, number> = { kg: 1000, g: 1 }
const VOL_TO_ML: Record<string, number> = { l: 1000, ml: 1 }

/** Returns the compatible entry units for a given item base_unit. */
export function compatibleUnits(baseUnit: string): StockUnit[] {
  if (baseUnit === 'kg' || baseUnit === 'g') return ['kg', 'g']
  if (baseUnit === 'l' || baseUnit === 'ml') return ['l', 'ml']
  return [baseUnit as StockUnit]
}

/** Convert a quantity from `fromUnit` into `toUnit`, rounded to 3 decimals. */
export function convertUnit(qty: number, fromUnit: string, toUnit: string): number {
  if (fromUnit === toUnit) return Math.round((qty + Number.EPSILON) * 1000) / 1000
  if (fromUnit in MASS_TO_G && toUnit in MASS_TO_G) {
    const val = (qty * MASS_TO_G[fromUnit]) / MASS_TO_G[toUnit]
    return Math.round((val + Number.EPSILON) * 1000) / 1000
  }
  if (fromUnit in VOL_TO_ML && toUnit in VOL_TO_ML) {
    const val = (qty * VOL_TO_ML[fromUnit]) / VOL_TO_ML[toUnit]
    return Math.round((val + Number.EPSILON) * 1000) / 1000
  }
  throw new Error(`Incompatible units: cannot convert ${fromUnit} to ${toUnit}`)
}
