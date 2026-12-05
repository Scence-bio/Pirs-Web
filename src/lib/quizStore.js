import { QUIZZES } from '../data/quizzes'
import { loadCustomQuizzes, saveCustomQuizzes } from '../data/customQuizzes'
import { getDb, getFirebase, hasFirebase } from './firebase'
import { deleteImages, uploadQuestionImages } from './questionImages'

function localKey(userId) {
  return `pirs-quizzes-${userId}`
}

function loadLocalForUser(userId) {
  if (!userId) return loadCustomQuizzes()
  try {
    const raw = localStorage.getItem(localKey(userId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveLocalForUser(userId, list) {
  if (!userId) {
    saveCustomQuizzes(list)
    return
  }
  localStorage.setItem(localKey(userId), JSON.stringify(list))
}

function timeOf(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (value && typeof value.toMillis === 'function') return value.toMillis()
  return null
}

function docToQuiz(id, data) {
  return {
    id,
    custom: true,
    ownerId: data.ownerId,
    title: data.title,
    description: data.description || { ckb: '', ar: '', en: '' },
    timeLimit: data.timeLimit || 20,
    soundEnabled: data.soundEnabled !== false,
    codeOnly: data.codeOnly === true,
    shared: data.shared === true,
    questions: data.questions || [],
    updatedAt: data.updatedAt || 0,
    createdAt: timeOf(data.createdAt),
  }
}

export async function listUserQuizzes(user) {
  if (!user) return []
  if (hasFirebase && user.provider === 'firebase') {
    const { db } = await getFirebase()
    const { collection, getDocs, query, where } = await import('firebase/firestore')
    const q = query(collection(db, 'quizzes'), where('ownerId', '==', user.id))
    const snap = await getDocs(q)
    return snap.docs
      .map((d) => docToQuiz(d.id, d.data()))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  }
  return loadLocalForUser(user.id)
}

/** Quizzes an account has opened for every host, not only its owner. */
export async function listSharedQuizzes() {
  if (!hasFirebase) return []
  const db = await getDb()
  if (!db) return []
  const { collection, getDocs, query, where } = await import('firebase/firestore')
  const q = query(collection(db, 'quizzes'), where('shared', '==', true))
  const snap = await getDocs(q)
  return snap.docs
    .map((d) => docToQuiz(d.id, d.data()))
    .sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0))
}

/** Saves a quiz; with Firebase its new pictures are stored apart and the quiz returned keeps their ids. */
export async function saveUserQuiz(user, quiz) {
  if (!user) throw new Error('auth_required')
  if (hasFirebase && user.provider === 'firebase') {
    const { db } = await getFirebase()
    const { doc, getDoc, setDoc } = await import('firebase/firestore')
    const ref = doc(db, 'quizzes', quiz.id)
    const previous = await getDoc(ref).catch(() => null)
    const previousImages = (previous?.get('questions') || []).map((q) => q?.image)
    const questions = await uploadQuestionImages(quiz.questions, user.id)
    const now = Date.now()
    try {
      await setDoc(
        ref,
        {
          ownerId: user.id,
          title: quiz.title,
          description: quiz.description,
          timeLimit: quiz.timeLimit,
          soundEnabled: quiz.soundEnabled !== false,
          codeOnly: quiz.codeOnly === true,
          shared: quiz.shared === true,
          questions,
          updatedAt: now,
          ...(quiz.createdAt ? {} : { createdAt: now }),
        },
        { merge: true },
      )
    } catch (err) {
      await deleteImages(questions.filter((q, i) => q.image !== quiz.questions[i].image).map((q) => q.image))
      throw err
    }
    const keptImages = new Set(questions.map((q) => q.image))
    await deleteImages(previousImages.filter((id) => id && !keptImages.has(id)))
    return { ...quiz, questions }
  }
  const list = loadLocalForUser(user.id)
  const next = [quiz, ...list.filter((q) => q.id !== quiz.id)]
  saveLocalForUser(user.id, next)
  return quiz
}

export async function removeUserQuiz(user, id) {
  if (!user) throw new Error('auth_required')
  if (hasFirebase && user.provider === 'firebase') {
    const { db } = await getFirebase()
    const { doc, deleteDoc, getDoc } = await import('firebase/firestore')
    const ref = doc(db, 'quizzes', id)
    const snap = await getDoc(ref).catch(() => null)
    await deleteDoc(ref)
    await deleteImages((snap?.get('questions') || []).map((q) => q?.image))
    return
  }
  const next = loadLocalForUser(user.id).filter((q) => q.id !== id)
  saveLocalForUser(user.id, next)
}

export async function findQuiz(id, user) {
  const builtIn = QUIZZES.find((q) => q.id === id)
  if (builtIn) return builtIn
  if (hasFirebase) {
    const db = await getDb()
    if (db) {
      const { doc, getDoc } = await import('firebase/firestore')
      const snap = await getDoc(doc(db, 'quizzes', id)).catch(() => null)
      if (snap?.exists()) {
        const quiz = docToQuiz(snap.id, snap.data())
        if (quiz.shared || (user && quiz.ownerId === user.id)) return quiz
      }
    }
  }
  if (user) {
    const mine = await listUserQuizzes(user)
    const found = mine.find((q) => q.id === id)
    if (found) return found
  }
  return loadCustomQuizzes().find((q) => q.id === id) || null
}
