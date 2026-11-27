export interface QuickOrderMatch {
  customerId: string | null
  customerName: string | null
  items: { productId: string; productName: string; qty: number }[]
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Parses natural text / voice-typed order strings such as:
 * - "150 murukku for Retailer A"
 * - "Retailer A 150 murukku 200g"
 * - "Distributor B 120"
 */
export function parseQuickOrder(
  text: string,
  customers: { id: string; name: string }[],
  products: { id: string; name: string }[],
): QuickOrderMatch {
  const cleaned = norm(text)
  if (!cleaned) return { customerId: null, customerName: null, items: [] }

  // 1. Match customer (longest normalized name match first)
  let matchedCustomer: { id: string; name: string } | null = null
  const sortedCustomers = [...customers].sort((a, b) => b.name.length - a.name.length)
  for (const c of sortedCustomers) {
    const cn = norm(c.name)
    if (cn && cleaned.includes(cn)) {
      matchedCustomer = c
      break
    }
  }
  // Fallback: match customer name ignoring parenthetical location e.g. "(Trichy)" or highest multi-token overlap
  if (!matchedCustomer) {
    let bestCustScore = 0
    for (const c of sortedCustomers) {
      const baseName = norm(c.name.replace(/\([^)]*\)/g, ' '))
      if (baseName && cleaned.includes(baseName)) {
        matchedCustomer = c
        break
      }
      const tokens = baseName.split(' ').filter((t) => t.length >= 3)
      const hits = tokens.filter((t) => cleaned.includes(t)).length
      if (hits > bestCustScore && hits >= Math.min(2, tokens.length)) {
        bestCustScore = hits
        matchedCustomer = c
      }
    }
  }

  // Strip matched customer name (including base name without city) so numbers inside customer names aren't parsed as qty
  const baseMatched = matchedCustomer ? norm(matchedCustomer.name.replace(/\([^)]*\)/g, ' ')) : ''
  const withoutCustomer = matchedCustomer
    ? cleaned.replace(norm(matchedCustomer.name), ' ').replace(baseMatched, ' ').trim()
    : cleaned

  // 2. Find `<qty> <product phrase>` pairs, ignoring pack-size numbers like "200g" or "500g"
  const items: { productId: string; productName: string; qty: number }[] = []
  const allNums = [...withoutCustomer.matchAll(/(\d+(?:\.\d+)?)/g)]
  const numMatches = allNums.filter((m) => {
    const start = (m.index ?? 0) + m[0].length
    const tail = withoutCustomer.slice(start)
    const head = withoutCustomer.slice(0, m.index ?? 0)
    if (/^\s*g\b/i.test(tail)) return false
    if (/^(200|250|500)$/.test(m[1]) && /\b(murukku|mixture|chips|mysore|pak)\s*$/i.test(head)) return false
    return true
  })

  if (numMatches.length === 0) {
    return {
      customerId: matchedCustomer?.id ?? null,
      customerName: matchedCustomer?.name ?? null,
      items: [],
    }
  }

  for (let i = 0; i < numMatches.length; i++) {
    const m = numMatches[i]
    const qty = Math.floor(Number(m[1]))
    if (!qty || qty <= 0) continue

    // Look in the window after this number (up to the next qty number) or before this number
    const start = (m.index ?? 0) + m[0].length
    const end = i + 1 < numMatches.length ? (numMatches[i + 1].index ?? withoutCustomer.length) : withoutCustomer.length
    const afterChunk = withoutCustomer.slice(start, end).trim()
    const prevEnd = i > 0 ? ((numMatches[i - 1].index ?? 0) + numMatches[i - 1][0].length) : 0
    const beforeChunk = withoutCustomer.slice(prevEnd, m.index ?? 0).trim()
    const searchText = `${afterChunk} ${beforeChunk}`

    let matchedProd: { id: string; name: string } | null = null
    let bestScore = 0
    for (const p of products) {
      const words = norm(p.name).split(' ').filter((w) => w.length >= 2)
      const score = words.reduce((acc, w) => acc + (searchText.includes(w) ? (/^\d+g?$/.test(w) ? 2 : 1) : 0), 0)
      if (score > bestScore) {
        bestScore = score
        matchedProd = p
      }
    }

    if (!matchedProd && products.length === 1) {
      matchedProd = products[0]
    }

    if (matchedProd) {
      const existing = items.find((x) => x.productId === matchedProd!.id)
      if (existing) existing.qty += qty
      else items.push({ productId: matchedProd.id, productName: matchedProd.name, qty })
    }
  }

  return {
    customerId: matchedCustomer?.id ?? null,
    customerName: matchedCustomer?.name ?? null,
    items,
  }
}
