// Minimal standards-compliant QR Code encoder (Byte mode, EC Level L, Versions 1-6)

const EXP = new Uint8Array(512)
const LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i++) {
    EXP[i] = x
    LOG[x] = i
    x = x & 0x80 ? (x << 1) ^ 0x11d : x << 1
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]
}

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]
}

function rsGenerator(degree: number): number[] {
  let poly = [1]
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0)
    const factor = EXP[i]
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], factor)
    }
    poly = next
  }
  return poly
}

function rsEncode(data: number[], ecCount: number): number[] {
  const gen = rsGenerator(ecCount)
  const res = [...data, ...new Array<number>(ecCount).fill(0)]
  for (let i = 0; i < data.length; i++) {
    const coef = res[i]
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef)
      }
    }
  }
  return res.slice(data.length)
}

// Level L capacities: [version, totalDataBytes, ecBytesPerBlock, numBlocks, alignCenter]
const VERSIONS: [number, number, number, number, number[]][] = [
  [1, 19, 7, 1, []],
  [2, 34, 10, 1, [6, 18]],
  [3, 55, 15, 1, [6, 22]],
  [4, 80, 20, 1, [6, 26]],
  [5, 108, 26, 1, [6, 30]],
  [6, 136, 18, 2, [6, 34]],
]

function encodeData(text: string): { version: number; codewords: number[]; align: number[] } {
  const bytes = Array.from(new TextEncoder().encode(text))
  const spec = VERSIONS.find(([, cap]) => bytes.length + 2 <= cap)
  if (!spec) throw new Error('QR payload too long (max ~134 bytes)')
  const [version, dataCap, ecPerBlock, blocks, align] = spec

  const bits: number[] = []
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1)
  }

  pushBits(0b0100, 4) // Byte mode
  pushBits(bytes.length, 8)
  for (const b of bytes) pushBits(b, 8)
  const maxBits = dataCap * 8
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0)
  while (bits.length % 8 !== 0) bits.push(0)

  const dataBytes: number[] = []
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j]
    dataBytes.push(v)
  }
  const pad = [0xec, 0x11]
  for (let i = 0; dataBytes.length < dataCap; i++) dataBytes.push(pad[i % 2])

  const blockSize = Math.floor(dataCap / blocks)
  const dataBlocks: number[][] = []
  const ecBlocks: number[][] = []
  for (let b = 0; b < blocks; b++) {
    const slice = dataBytes.slice(b * blockSize, (b + 1) * blockSize)
    dataBlocks.push(slice)
    ecBlocks.push(rsEncode(slice, ecPerBlock))
  }

  const codewords: number[] = []
  for (let i = 0; i < blockSize; i++) for (const blk of dataBlocks) codewords.push(blk[i])
  for (let i = 0; i < ecPerBlock; i++) for (const blk of ecBlocks) codewords.push(blk[i])
  return { version, codewords, align }
}

function formatBits(mask: number): number {
  // EC Level L = 01
  const data = (0b01 << 3) | mask
  let rem = data << 10
  const poly = 0b10100110111
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= poly << (i - 10)
  }
  return ((data << 10) | rem) ^ 0b101010000010010
}

/** Generate a QR matrix (`true` = dark module) for `text`. */
export function buildQrMatrix(text: string): boolean[][] {
  const { version, codewords, align } = encodeData(text)
  const size = version * 4 + 17
  const grid: (boolean | null)[][] = Array.from({ length: size }, () => Array<boolean | null>(size).fill(null))
  const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false))

  const setFixed = (r: number, c: number, dark: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      grid[r][c] = dark
      reserved[r][c] = true
    }
  }

  const drawFinder = (tr: number, tc: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6
        const dark = inBox && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4))
        setFixed(tr + r, tc + c, dark)
      }
    }
  }
  drawFinder(0, 0)
  drawFinder(0, size - 7)
  drawFinder(size - 7, 0)

  // Alignment pattern (version >= 2)
  if (align.length >= 2) {
    const ar = align[align.length - 1]
    const ac = align[align.length - 1]
    for (let r = -2; r <= 2; r++) {
      for (let c = -2; c <= 2; c++) {
        setFixed(ar + r, ac + c, Math.abs(r) === 2 || Math.abs(c) === 2 || (r === 0 && c === 0))
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFixed(6, i, i % 2 === 0)
    setFixed(i, 6, i % 2 === 0)
  }
  // Dark module
  setFixed(4 * version + 9, 8, true)

  // Reserve format info cells
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) reserved[8][i] = true
    if (!reserved[i][8]) reserved[i][8] = true
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = true
    reserved[size - 1 - i][8] = true
  }

  // Place data bits in zig-zag
  const bitStream: number[] = []
  for (const cw of codewords) {
    for (let b = 7; b >= 0; b--) bitStream.push((cw >> b) & 1)
  }
  let bitIdx = 0
  let up = true
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--
    for (let step = 0; step < size; step++) {
      const r = up ? size - 1 - step : step
      for (const c of [col, col - 1]) {
        if (!reserved[r][c]) {
          grid[r][c] = bitIdx < bitStream.length ? bitStream[bitIdx++] === 1 : false
        }
      }
    }
    up = !up
  }

  // Apply mask 0 ((r + c) % 2 === 0) — simple, deterministic, reliable
  const mask = 0
  const out = grid.map((row, r) =>
    row.map((val, c) => {
      const base = Boolean(val)
      return !reserved[r][c] && (r + c) % 2 === 0 ? !base : base
    }),
  )

  const fmt = formatBits(mask)
  const fmtBit = (i: number) => ((fmt >> i) & 1) === 1
  const coords1 = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ]
  for (let i = 0; i < 15; i++) {
    const [r, c] = coords1[i]
    out[r][c] = fmtBit(14 - i)
  }
  for (let i = 0; i < 7; i++) out[size - 1 - i][8] = fmtBit(14 - i)
  for (let i = 7; i < 15; i++) out[8][size - 15 + i] = fmtBit(14 - i)
  return out
}

export function qrSvgDataUrl(text: string): string {
  const m = buildQrMatrix(text)
  const n = m.length
  const rects: string[] = []
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (m[r][c]) rects.push(`<rect x="${c + 2}" y="${r + 2}" width="1" height="1"/>`)
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 4} ${n + 4}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><g fill="#111">${rects.join('')}</g></svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}
