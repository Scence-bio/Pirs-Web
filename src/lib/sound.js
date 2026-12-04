/** Lightweight Web Audio cues — no asset files. */

import { idle } from './idle'

let ctx = null
let unlocked = false

function getCtx() {
  if (typeof window === 'undefined') return null
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) return null
  if (!ctx) ctx = new AC()
  return ctx
}

/**
 * Makes the audio context ahead of time, while nothing is waiting on the page.
 * Making one can hold the page for a moment (a third of a second on some
 * computers), which must not land on the tap that starts a question or answers
 * it. It stays silent until a tap unlocks it.
 */
export function prepareAudio() {
  getCtx()
}

/**
 * Turns the sound on. Browsers let it start only inside a tap or key press;
 * asked at any other time, it waits for the next one.
 */
export async function unlockAudio() {
  const c = getCtx()
  if (!c) return false
  try {
    // Safari also has 'interrupted': a call, or another app took the sound.
    if (c.state !== 'running') await c.resume()
    unlocked = c.state === 'running'
  } catch {
    unlocked = false
  }
  return unlocked
}

const GESTURES = ['touchend', 'mousedown', 'keydown', 'click']

/**
 * For game screens that want sound: the context is made while the page is
 * idle, and any tap or key press turns the sound on while it is still off.
 * A player who joined from a link may not have tapped anything yet, and
 * Safari stops the sound after a call. Only a context that already exists is
 * resumed, so no tap waits for one to be made. Returns a function that stops.
 */
export function readyAudio() {
  const cancel = idle(prepareAudio)
  const onGesture = (e) => {
    if (!e.isTrusted || !ctx || (unlocked && ctx.state === 'running')) return
    unlockAudio()
  }
  for (const type of GESTURES) document.addEventListener(type, onGesture, { capture: true, passive: true })
  return () => {
    cancel()
    for (const type of GESTURES) document.removeEventListener(type, onGesture, { capture: true })
  }
}

/**
 * Plays a cue now. While the browser still holds the sound back, the cue is
 * dropped: played at the next tap it would come seconds late.
 */
export function playNow(cue) {
  const asked = performance.now()
  unlockAudio().then((on) => {
    if (on && performance.now() - asked < 500) cue()
  })
}

function tone({ freq = 880, duration = 0.06, type = 'sine', gain = 0.08, when = 0 }) {
  if (!unlocked) return
  const c = getCtx()
  if (!c) return
  if (c.state !== 'running') {
    // Scheduled now, it would sound whenever the context runs again.
    c.resume().catch(() => {})
    return
  }
  const t0 = c.currentTime + when
  const osc = c.createOscillator()
  const g = c.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, t0)
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration)
  osc.connect(g)
  g.connect(c.destination)
  osc.start(t0)
  osc.stop(t0 + duration + 0.02)
}

export function playTick(urgent = false) {
  if (urgent) {
    tone({ freq: 980, duration: 0.05, type: 'square', gain: 0.07 })
    tone({ freq: 1240, duration: 0.04, type: 'square', gain: 0.05, when: 0.05 })
  } else {
    tone({ freq: 720, duration: 0.045, type: 'sine', gain: 0.05 })
  }
}

export function playQuestionStart() {
  tone({ freq: 523.25, duration: 0.08, type: 'triangle', gain: 0.07 })
  tone({ freq: 659.25, duration: 0.1, type: 'triangle', gain: 0.07, when: 0.09 })
  tone({ freq: 783.99, duration: 0.12, type: 'triangle', gain: 0.06, when: 0.18 })
}

export function playTimesUp() {
  tone({ freq: 400, duration: 0.12, type: 'sawtooth', gain: 0.06 })
  tone({ freq: 280, duration: 0.18, type: 'sawtooth', gain: 0.05, when: 0.1 })
}

export function playCorrect() {
  tone({ freq: 660, duration: 0.08, type: 'sine', gain: 0.07 })
  tone({ freq: 880, duration: 0.12, type: 'sine', gain: 0.07, when: 0.08 })
}

export function playWrong() {
  tone({ freq: 220, duration: 0.16, type: 'triangle', gain: 0.06 })
}
