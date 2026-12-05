import { useLayoutEffect, useRef } from 'react'
import { useLocale } from '../i18n/LocaleContext'
import { toEasternDigits } from '../utils/format'
import UserText from './UserText'

export default function Leaderboard({ players, title, meId = null }) {
  const { t, locale } = useLocale()
  const sorted = [...players].sort((a, b) => b.score - a.score)
  const listRef = useRef(null)
  const meRef = useRef(null)

  // During a game a long list scrolls inside the board; a player's own row is
  // brought into it. The page itself never moves.
  useLayoutEffect(() => {
    const list = listRef.current
    const row = meRef.current
    if (!list || !row || list.scrollHeight <= list.clientHeight) return
    const above = row.offsetTop < list.scrollTop
    const below = row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight
    if (above || below) list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2
  }, [meId, sorted.length])

  // Equal points share a place: 1, 1, 3.
  const rankAt = (i) => sorted.findIndex((p) => p.score === sorted[i].score) + 1

  return (
    <div className="leaderboard">
      {title && <h2>{title}</h2>}
      <ol className="lb-list" ref={listRef}>
        {sorted.map((p, i) => {
          const rank = rankAt(i)
          const mine = meId !== null && p.id === meId
          return (
            <li
              key={p.id}
              ref={mine ? meRef : undefined}
              className={`lb-row rank-${rank}${mine ? ' me' : ''}`}
            >
              <span className="lb-rank">{toEasternDigits(rank, locale)}</span>
              <span className="lb-name">
                <UserText text={p.name} />
              </span>
              <span className="lb-score">
                {toEasternDigits(p.score, locale)} {t.points}
              </span>
            </li>
          )
        })}
      </ol>
      {sorted.length === 0 && <p className="muted">{t.noPlayers}</p>}
    </div>
  )
}
