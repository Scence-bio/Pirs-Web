import { Navigate, useNavigate } from 'react-router-dom'
import { useLocale } from '../i18n/LocaleContext'
import { useGame } from '../context/GameContext'
import { localize } from '../utils/format'
import GameLoading from '../components/GameLoading'
import Leaderboard from '../components/Leaderboard'
import UserText from '../components/UserText'
import LangSwitch from '../components/LangSwitch'

export default function ResultsPage() {
  const { t, locale } = useLocale()
  const { session, room, leaveGame } = useGame()
  const navigate = useNavigate()

  if (!session) return <Navigate to="/" replace />
  if (!room) return <GameLoading />

  return (
    <div className="results-screen">
      <header className="game-top">
        <span className="brand-name">{t.brand}</span>
        <LangSwitch />
      </header>
      <div className="results-main">
        <p className="eyebrow">
          <UserText text={localize(room.quiz.title, locale)} />
        </p>
        <h1>{t.finalTitle}</h1>
        <Leaderboard players={room.players} meId={session.role === 'player' ? session.playerId : null} />
        <button
          type="button"
          className="btn btn-host"
          onClick={() => {
            leaveGame()
            navigate('/')
          }}
        >
          {t.playAgain}
        </button>
      </div>
    </div>
  )
}
