/**
 * The page has "settled" once it has done what the person came for first:
 * a player is in the room with the first picture ready, or a page with
 * nothing to wait for has painted. Webfonts and the offline copy wait for it,
 * so on a weak line they never slow a join down.
 */

let settled = false
const waiting = new Set()

export function markSettled() {
  if (settled) return
  settled = true
  // Each waiting entry removes itself, so a timeout that fires later does nothing.
  ;[...waiting].forEach((run) => run())
}

/** Runs `fn` once the page has settled, or after `timeout` ms at the latest. */
export function afterSettled(fn, timeout = 20000) {
  if (settled) {
    fn()
    return
  }
  let id = 0
  const run = () => {
    if (!waiting.delete(run)) return
    clearTimeout(id)
    fn()
  }
  waiting.add(run)
  id = setTimeout(run, timeout)
}
