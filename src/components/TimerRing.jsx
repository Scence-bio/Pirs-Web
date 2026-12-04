import { useEffect, useRef, useState } from 'react'
import { toEasternDigits } from '../utils/format'
import { useLocale } from '../i18n/LocaleContext'
import { playTick, playTimesUp } from '../lib/sound'
import { isClockSettled, onClockSettled, serverNow } from '../lib/serverClock'

/**
 * Seconds left in a question, by the server's clock, so every device shows
 * the same number. It wakes once per second when the number changes (not on
 * every frame), which also keeps it running in a background tab: a host who
 * switches tabs still has the answer revealed on time.
 */
export default function TimerRing({ startedAt, timeLimit, onExpire, sound = false }) {
  const { locale } = useLocale()
  const [seconds, setSeconds] = useState(timeLimit)
  const onExpireRef = useRef(onExpire)
  const soundRef = useRef(sound)
  onExpireRef.current = onExpire
  soundRef.current = sound

  useEffect(() => {
    if (!startedAt) {
      setSeconds(timeLimit)
      return undefined
    }

    const limitMs = timeLimit * 1000
    let timer = 0
    let stopWaiting = () => {}
    let shown = null
    let expired = false

    const tick = () => {
      timer = 0
      const remain = limitMs - (serverNow() - startedAt)
      const whole = Math.max(0, Math.ceil(remain / 1000))

      if (whole !== shown) {
        if (shown !== null && soundRef.current) {
          if (whole > 0) playTick(whole <= 5)
          else playTimesUp()
        }
        shown = whole
        setSeconds(whole)
      }

      if (remain > 0) {
        // Until the number on screen changes, plus a little so it has changed.
        timer = window.setTimeout(tick, remain - (whole - 1) * 1000 + 5)
        return
      }
      // Before this device knows the server's clock, the end may still move.
      if (!isClockSettled()) {
        stopWaiting = onClockSettled(tick)
        return
      }
      if (!expired) {
        expired = true
        onExpireRef.current?.()
      }
    }

    tick()
    return () => {
      clearTimeout(timer)
      stopWaiting()
    }
  }, [startedAt, timeLimit])

  const pct = Math.max(0, Math.min(100, (seconds / timeLimit) * 100))
  const urgent = seconds <= 5

  return (
    <div
      className={`timer-ring ${urgent ? 'urgent' : ''}`}
      style={{ '--pct': `${pct}%` }}
      // A timer is read when asked; announced, it would speak over the question every second.
      role="timer"
    >
      <span>{toEasternDigits(seconds, locale)}</span>
    </div>
  )
}
