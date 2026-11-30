import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useGame } from '../context/GameContext'
import { useLocale } from '../i18n/LocaleContext'

const OFFER_EXIT_AFTER_MS = 6000

/** Shown while a saved game reconnects; offers a way out if that takes long. */
export default function GameLoading() {
  const { t } = useLocale()
  const { leaveGame } = useGame()
  const navigate = useNavigate()
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    const id = window.setTimeout(() => setSlow(true), OFFER_EXIT_AFTER_MS)
    return () => clearTimeout(id)
  }, [])

  return (
    <div className="game-loading" role="status" aria-live="polite">
      <div className="route-fallback" />
      {slow && (
        <button
          type="button"
          className="linkish"
          onClick={() => {
            leaveGame()
            navigate('/', { replace: true })
          }}
        >
          {t.backHome}
        </button>
      )}
    </div>
  )
}
