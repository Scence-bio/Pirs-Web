/**
 * QR codes for join links: byte mode, error correction level M (about 15 %
 * of the code can be lost), versions 1 to 10, so up to 213 bytes.
 * The steps follow Project Nayuki's QR Code generator (MIT licence).
 */

const MAX_VERSION = 10
// Level M, by version (index 0 unused).
const ECC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26]
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5]
// The format bits of level M are 00.
const LEVEL_BITS = 0

function rawDataModules(ver) {
  let result = (16 * ver + 128) * ver + 64
  if (ver >= 2) {
    const align = Math.floor(ver / 7) + 2
    result -= (25 * align - 10) * align - 55
    if (ver >= 7) result -= 36
  }
  return result
}

const dataCodewords = (ver) => Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[ver] * BLOCKS[ver]

function gfMultiply(x, y) {
  let z = 0
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d)
    z ^= ((y >>> i) & 1) * x
  }
  return z
}

function rsDivisor(degree) {
  const result = new Array(degree).fill(0)
  result[degree - 1] = 1
  let root = 1
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j], root)
      if (j + 1 < degree) result[j] ^= result[j + 1]
    }
    root = gfMultiply(root, 0x02)
  }
  return result
}

function rsRemainder(data, divisor) {
  const result = divisor.map(() => 0)
  for (const byte of data) {
    const factor = byte ^ result.shift()
    result.push(0)
    divisor.forEach((coef, i) => {
      result[i] ^= gfMultiply(coef, factor)
    })
  }
  return result
}

/** Mode, length, data, terminator and padding, in the smallest version that holds them. */
function dataBytes(bytes) {
  let ver = 1
  while (ver <= MAX_VERSION && 4 + (ver < 10 ? 8 : 16) + bytes.length * 8 > dataCodewords(ver) * 8) ver++
  if (ver > MAX_VERSION) throw new Error('qr_too_long')
  const bits = []
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1)
  }
  push(0b0100, 4)
  push(bytes.length, ver < 10 ? 8 : 16)
  bytes.forEach((byte) => push(byte, 8))
  const capacity = dataCodewords(ver) * 8
  push(0, Math.min(4, capacity - bits.length))
  push(0, (8 - (bits.length % 8)) % 8)
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8)
  const data = []
  for (let i = 0; i < bits.length; i += 8) {
    data.push(bits.slice(i, i + 8).reduce((byte, bit) => (byte << 1) | bit, 0))
  }
  return { ver, data }
}

/** Splits the data into blocks, adds Reed-Solomon codewords and interleaves them. */
function withEcc(ver, data) {
  const blocks = BLOCKS[ver]
  const eccLen = ECC_PER_BLOCK[ver]
  const raw = Math.floor(rawDataModules(ver) / 8)
  const shortBlocks = blocks - (raw % blocks)
  const shortLen = Math.floor(raw / blocks)
  const divisor = rsDivisor(eccLen)
  const all = []
  for (let i = 0, k = 0; i < blocks; i++) {
    const block = data.slice(k, k + shortLen - eccLen + (i < shortBlocks ? 0 : 1))
    k += block.length
    const ecc = rsRemainder(block, divisor)
    if (i < shortBlocks) block.push(0)
    all.push(block.concat(ecc))
  }
  const result = []
  for (let i = 0; i < all[0].length; i++) {
    all.forEach((block, j) => {
      // The padding byte of a short block is not sent.
      if (i !== shortLen - eccLen || j >= shortBlocks) result.push(block[i])
    })
  }
  return result
}

function alignmentPositions(ver, size) {
  if (ver === 1) return []
  const count = Math.floor(ver / 7) + 2
  const step = Math.ceil((ver * 4 + 4) / (count * 2 - 2)) * 2
  const result = [6]
  for (let pos = size - 7; result.length < count; pos -= step) result.splice(1, 0, pos)
  return result
}

function drawFormat(set, size, mask) {
  const data = (LEVEL_BITS << 3) | mask
  let rem = data
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  const bits = ((data << 10) | rem) ^ 0x5412
  const bit = (i) => ((bits >>> i) & 1) === 1
  for (let i = 0; i <= 5; i++) set(8, i, bit(i))
  set(8, 7, bit(6))
  set(8, 8, bit(7))
  set(7, 8, bit(8))
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i))
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i))
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i))
  set(8, size - 8, true)
}

function drawVersion(set, size, ver) {
  let rem = ver
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
  const bits = (ver << 12) | rem
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) === 1
    const a = size - 11 + (i % 3)
    const b = Math.floor(i / 3)
    set(a, b, dark)
    set(b, a, dark)
  }
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

function applyMask(modules, fixed, mask) {
  const invert = MASKS[mask]
  modules.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (!fixed[y][x] && invert(x, y)) row[x] = !dark
    })
  })
}

/** The standard's penalty score; the mask with the lowest one reads best. */
function penalty(modules) {
  const size = modules.length
  let result = 0
  const addRun = (run, history) => {
    // The quiet zone counts as a light run before the first module.
    if (history[0] === 0) run += size
    history.pop()
    history.unshift(run)
  }
  const finderLike = (h) => {
    const n = h[1]
    const core = n > 0 && h[2] === n && h[3] === n * 3 && h[4] === n && h[5] === n
    return (core && h[0] >= n * 4 && h[6] >= n ? 1 : 0) + (core && h[6] >= n * 4 && h[0] >= n ? 1 : 0)
  }
  const scanLine = (at) => {
    let color = false
    let run = 0
    const history = [0, 0, 0, 0, 0, 0, 0]
    for (let i = 0; i < size; i++) {
      if (at(i) === color) {
        run++
        if (run === 5) result += 3
        else if (run > 5) result++
      } else {
        addRun(run, history)
        if (!color) result += finderLike(history) * 40
        color = at(i)
        run = 1
      }
    }
    if (color) {
      addRun(run, history)
      run = 0
    }
    addRun(run + size, history)
    result += finderLike(history) * 40
  }
  for (let y = 0; y < size; y++) scanLine((x) => modules[y][x])
  for (let x = 0; x < size; x++) scanLine((y) => modules[y][x])
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const c = modules[y][x]
      if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) result += 3
    }
  }
  const dark = modules.reduce((sum, row) => sum + row.filter(Boolean).length, 0)
  const total = size * size
  result += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10
  return result
}

/**
 * The QR code of `text` as rows of booleans (true is dark), without the quiet
 * zone. `mask` is for tests; by default the best of the eight is used.
 */
export function qrMatrix(text, mask) {
  const { ver, data } = dataBytes(Array.from(new TextEncoder().encode(text)))
  const codewords = withEcc(ver, data)
  const size = ver * 4 + 17
  const modules = Array.from({ length: size }, () => new Array(size).fill(false))
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false))
  const set = (x, y, dark) => {
    modules[y][x] = dark
    fixed[y][x] = true
  }

  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0)
    set(i, 6, i % 2 === 0)
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx
        const y = cy + dy
        const ring = Math.max(Math.abs(dx), Math.abs(dy))
        if (x >= 0 && y >= 0 && x < size && y < size) set(x, y, ring !== 2 && ring !== 4)
      }
    }
  }
  const align = alignmentPositions(ver, size)
  const last = align.length - 1
  align.forEach((ay, i) => {
    align.forEach((ax, j) => {
      // The three corners already hold finder patterns.
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
      }
    })
  })
  // Reserve the format area before the data goes in; the real bits follow the mask choice.
  drawFormat(set, size, 0)
  if (ver >= 7) drawVersion(set, size, ver)

  let bit = 0
  const totalBits = codewords.length * 8
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    const upward = ((right + 1) & 2) === 0
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step
      for (let j = 0; j < 2; j++) {
        const x = right - j
        if (!fixed[y][x] && bit < totalBits) {
          modules[y][x] = ((codewords[bit >>> 3] >>> (7 - (bit & 7))) & 1) === 1
          bit++
        }
      }
    }
  }

  let chosen = mask
  if (chosen === undefined) {
    let best = Infinity
    for (let m = 0; m < 8; m++) {
      applyMask(modules, fixed, m)
      drawFormat(set, size, m)
      const score = penalty(modules)
      if (score < best) {
        best = score
        chosen = m
      }
      applyMask(modules, fixed, m)
    }
  }
  applyMask(modules, fixed, chosen)
  drawFormat(set, size, chosen)
  return modules
}

/** An SVG path of the dark modules, moved in by a quiet zone of `margin` modules. */
export function qrPath(matrix, margin = 4) {
  let d = ''
  matrix.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue
      let end = x
      while (end < row.length && row[end]) end++
      d += `M${x + margin} ${y + margin}h${end - x}v1h${x - end}z`
      x = end
    }
  })
  return d
}
