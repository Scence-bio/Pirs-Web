/**
 * How much this device and its connection can take, judged once at start-up.
 * Slow lines get the game first and decoration later; data saver gets no
 * webfonts and smaller pictures; small phones lose effects that cost frames.
 */

const connection =
  typeof navigator !== 'undefined'
    ? navigator.connection || navigator.mozConnection || navigator.webkitConnection || null
    : null

// Below about 100 KB/s a 200 KB download takes seconds, so it must wait its turn.
const SLOW_BYTES_PER_MS = 100

/**
 * Throughput of this page's own files, from Resource Timing, which every
 * browser has (the Network Information API is missing on iPhones). Files from
 * a cache or the service worker carry no transfer size and are left out.
 */
function measuredBytesPerMs() {
  try {
    const net = performance
      .getEntriesByType('resource')
      .filter((e) => e.transferSize > 0 && e.encodedBodySize > 4000 && e.responseEnd > 0)
    if (!net.length) return null
    const start = Math.min(...net.map((e) => e.requestStart || e.startTime))
    const end = Math.max(...net.map((e) => e.responseEnd))
    const bytes = net.reduce((sum, e) => sum + e.transferSize, 0)
    return end - start > 20 ? bytes / (end - start) : null
  } catch {
    return null
  }
}

function judge() {
  const saveData = Boolean(connection?.saveData)
  const type = connection?.effectiveType || ''
  const measured = measuredBytesPerMs()
  const slowNetwork =
    saveData ||
    type === 'slow-2g' ||
    type === '2g' ||
    type === '3g' ||
    (Number.isFinite(connection?.downlink) && connection.downlink > 0 && connection.downlink < 1) ||
    (measured !== null && measured < SLOW_BYTES_PER_MS)
  const memory = typeof navigator !== 'undefined' ? navigator.deviceMemory : undefined
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined
  const reducedMotion =
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  // deviceMemory exists on Android and Chrome only; iPhones are never marked weak by guesswork.
  const weakDevice = (Number.isFinite(memory) && memory <= 2) || (memory <= 4 && cores <= 4)
  return { saveData, slowNetwork, weakDevice: Boolean(weakDevice), lite: Boolean(weakDevice || reducedMotion) }
}

let judged = null

/** { saveData, slowNetwork, weakDevice, lite } for this page. */
export function conditions() {
  if (!judged) judged = judge()
  return judged
}

/** Marks the page so CSS can drop costly effects on weak devices. */
export function markDeviceClass() {
  if (typeof document === 'undefined') return
  const { lite, slowNetwork } = conditions()
  document.documentElement.classList.toggle('lite', lite)
  document.documentElement.classList.toggle('slow-net', slowNetwork)
}
