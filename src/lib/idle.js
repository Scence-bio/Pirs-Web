/** Runs `fn` when the browser is idle, or after `timeout` ms at the latest; returns a cancel function. */
export function idle(fn, timeout = 2000) {
  if (typeof window === 'undefined') return () => {}
  if ('requestIdleCallback' in window) {
    const id = window.requestIdleCallback(fn, { timeout })
    return () => window.cancelIdleCallback?.(id)
  }
  const id = window.setTimeout(fn, Math.min(timeout, 400))
  return () => window.clearTimeout(id)
}
