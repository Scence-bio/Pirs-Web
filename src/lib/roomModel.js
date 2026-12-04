import { clampQuestionTime, questionTimeLimit, scoreAnswer } from '../data/quizzes'

/** Rooms and everything under them carry `expireAt`; a TTL policy removes them. */
export const ROOM_TTL_MS = 24 * 60 * 60 * 1000

/**
 * After a question's time runs out the host waits this long before revealing,
 * so answers tapped in the last moment still arrive. The Firestore rules accept
 * answers for 2000 ms past the limit; keep this delay below that.
 */
export const REVEAL_DELAY_MS = 1500

export const NAME_MAX = 16

/** 128 random bits as hex: seat keys, clock ids and picture ids. */
export function randomKey() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

const KEY_PATTERN = /^[0-9a-f]{32}$/

export const isKey = (value) => typeof value === 'string' && KEY_PATTERN.test(value)

export function makePin() {
  const buf = new Uint32Array(1)
  crypto.getRandomValues(buf)
  return String(100000 + (buf[0] % 900000))
}

/** Trim and cut by characters, so an emoji is never split in half. */
export function cleanName(name) {
  return Array.from(String(name || '').trim()).slice(0, NAME_MAX).join('').trim()
}

/**
 * A seat's id comes from the nickname, so the same name can only be held once
 * per room. The prefix keeps ids like "." or "__x__" valid in Firestore.
 */
export function playerIdForName(name) {
  return `p_${encodeURIComponent(cleanName(name).toLowerCase())}`
}

/** The quiz as players receive it: no correct answers. */
export function publicQuiz(quiz) {
  const questions = (quiz.questions || []).map((q, i) => ({
    text: q.text,
    options: q.options,
    timeLimit: questionTimeLimit(quiz, i),
    // Only the picture's id: every room update reaches every player, so the
    // picture itself is fetched once per device (see questionImages.js).
    ...(isKey(q.image) ? { image: q.image } : {}),
  }))
  return {
    id: String(quiz.id || ''),
    title: quiz.title || '',
    timeLimit: clampQuestionTime(quiz.timeLimit ?? questions[0]?.timeLimit ?? 20),
    questions,
  }
}

export function answerKey(quiz) {
  return (quiz.questions || []).map((q) => Number(q.correct))
}

/** Put the known correct answers (an array or an index-keyed map) back for display. */
export function withCorrect(quiz, correctByIndex) {
  if (!quiz || !correctByIndex) return quiz
  return {
    ...quiz,
    questions: quiz.questions.map((q, i) => {
      const correct = correctByIndex[i]
      return Number.isInteger(correct) ? { ...q, correct } : q
    }),
  }
}

/** Points earned in one round, keyed by player id. */
export function roundPoints(quiz, qi, correct, answers) {
  const limit = questionTimeLimit(quiz, qi)
  const points = {}
  for (const [playerId, ans] of Object.entries(answers || {})) {
    if (!ans || ans.choice !== correct) continue
    const timeMs = Number.isFinite(ans.timeMs) ? ans.timeMs : limit * 1000
    points[playerId] = scoreAnswer(timeMs, limit)
  }
  return points
}
