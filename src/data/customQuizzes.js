import { QUIZZES } from './quizzes'

const STORAGE_KEY = 'pirs-custom-quizzes-v1'

export function loadCustomQuizzes() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveCustomQuizzes(list) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
}

export function addCustomQuiz(quiz) {
  const list = loadCustomQuizzes()
  const next = [quiz, ...list]
  saveCustomQuizzes(next)
  return next
}

export function deleteCustomQuiz(id) {
  const next = loadCustomQuizzes().filter((q) => q.id !== id)
  saveCustomQuizzes(next)
  return next
}

export function findQuiz(id) {
  return QUIZZES.find((q) => q.id === id) || loadCustomQuizzes().find((q) => q.id === id) || null
}

function clampTime(sec, fallback = 20) {
  const n = Number(sec)
  if (!Number.isFinite(n)) return fallback
  return Math.min(60, Math.max(5, Math.round(n)))
}

/** Build a quiz object from the create form (single language → all locales). */
export function buildQuizFromForm({
  id,
  title,
  description,
  timeLimit,
  questions,
  soundEnabled = true,
  codeOnly = false,
  shared = false,
  createdAt,
}) {
  const quizId = id || `custom-${Date.now().toString(36)}`
  const t = title.trim()
  const d = (description || '').trim()
  const defaultTime = clampTime(timeLimit, 20)
  const builtQuestions = questions.map((q) => {
    const text = q.text.trim()
    const options = q.options.map((o) => o.trim())
    return {
      text: { ckb: text, ar: text, en: text },
      options: { ckb: options, ar: options, en: options },
      correct: Number(q.correct),
      // A question without a time of its own takes the quiz's.
      timeLimit: q.timeLimit == null ? defaultTime : clampTime(q.timeLimit, defaultTime),
      ...(q.image ? { image: q.image } : {}),
    }
  })
  return {
    id: quizId,
    custom: true,
    ...(createdAt ? { createdAt } : {}),
    shared: shared === true,
    title: { ckb: t, ar: t, en: t },
    description: {
      ckb: d || t,
      ar: d || t,
      en: d || t,
    },
    // Fallback for older clients / display; each question has its own timer
    timeLimit: builtQuestions[0]?.timeLimit ?? defaultTime,
    soundEnabled: soundEnabled !== false,
    codeOnly: codeOnly === true,
    questions: builtQuestions,
  }
}
