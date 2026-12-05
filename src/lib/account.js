/**
 * Account settings: the name, the password, and deleting the account with
 * everything it owns. Loaded with the account page only.
 */
import { cloudRooms } from './cloudRooms'
import { getAuthClient, hasFirebase, rememberAccount } from './firebase'
import {
  localChangePassword,
  localCheckPassword,
  localDeleteAccount,
  localUpdateName,
} from './localAuth'
import { listUserQuizzes, removeUserQuiz } from './quizStore'

export const DISPLAY_NAME_MAX = 32
export const PASSWORD_MIN = 6

const fail = (code) => Object.assign(new Error(code), { code })

/** What went wrong, as one of the reasons the account page can explain. */
export function accountError(err) {
  switch (err?.code) {
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
    case 'wrong_password':
      return 'wrong_password'
    case 'auth/user-mismatch':
      return 'wrong_account'
    case 'auth/weak-password':
    case 'weak_password':
      return 'weak_password'
    case 'auth/too-many-requests':
      return 'too_many'
    case 'auth/network-request-failed':
      return 'network'
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'cancelled'
    case 'auth/popup-blocked':
      return 'popup_blocked'
    default:
      return 'failed'
  }
}

let tools = null

/**
 * Auth and its functions, fetched when the page opens: a Google sign-in window
 * must open straight from the click, and Safari blocks one opened after a wait.
 */
export function loadAccountTools() {
  if (!hasFirebase) return Promise.resolve(null)
  if (!tools) {
    tools = Promise.all([getAuthClient(), import('firebase/auth')]).then(async ([auth, am]) => {
      await auth.authStateReady()
      return { auth, am }
    })
    tools.catch(() => {
      tools = null
    })
  }
  return tools
}

async function signedInUser() {
  const ready = await loadAccountTools()
  if (!ready?.auth.currentUser) throw fail('failed')
  return ready
}

export function cleanDisplayName(raw) {
  return Array.from(String(raw ?? '').trim().replace(/\s+/g, ' '))
    .slice(0, DISPLAY_NAME_MAX)
    .join('')
    .trim()
}

export async function saveDisplayName(user, raw) {
  const name = cleanDisplayName(raw)
  if (!name) throw fail('empty')
  if (user.provider !== 'firebase') {
    if (!localUpdateName(name).ok) throw fail('failed')
    return name
  }
  const { auth, am } = await signedInUser()
  await am.updateProfile(auth.currentUser, { displayName: name })
  return name
}

export async function changePassword(user, current, next) {
  if (String(next).length < PASSWORD_MIN) throw fail('weak_password')
  if (user.provider !== 'firebase') {
    const res = await localChangePassword(current, next)
    if (!res.ok) throw fail(res.error)
    return
  }
  const { auth, am } = await signedInUser()
  const account = auth.currentUser
  await am.reauthenticateWithCredential(account, am.EmailAuthProvider.credential(account.email, current))
  await am.updatePassword(account, next)
}

/**
 * Signs in once more, as deleting an account needs a fresh sign-in. With
 * Google this opens its window, so call it first thing in the click.
 */
export function confirmIdentity(ready, user, password) {
  if (user.provider !== 'firebase') {
    return localCheckPassword(password).then((res) => {
      if (!res.ok) throw fail(res.error)
    })
  }
  if (!ready?.auth.currentUser) return Promise.reject(fail('failed'))
  const { auth, am } = ready
  const account = auth.currentUser
  if (user.methods?.includes('password')) {
    const credential = am.EmailAuthProvider.credential(account.email, String(password ?? ''))
    return am.reauthenticateWithCredential(account, credential)
  }
  const provider = new am.GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account', login_hint: account.email || '' })
  return am.reauthenticateWithPopup(account, provider)
}

/**
 * Deletes the rooms the account hosts and its quizzes with their pictures,
 * then the account itself. Call after confirmIdentity. If something fails on
 * the way, the account stays and trying again finishes the job.
 */
export async function deleteAccount(ready, user) {
  if (user.provider === 'firebase') await cloudRooms.deleteHostedRooms()
  const quizzes = await listUserQuizzes(user)
  for (const quiz of quizzes) {
    await removeUserQuiz(user, quiz.id)
  }
  if (user.provider !== 'firebase') {
    localDeleteAccount()
    return
  }
  await ready.am.deleteUser(ready.auth.currentUser)
  rememberAccount(false)
}

/** How much the account has made: quizzes, their questions and pictures. */
export async function quizTotals(user) {
  const quizzes = await listUserQuizzes(user)
  return {
    quizzes: quizzes.length,
    questions: quizzes.reduce((sum, q) => sum + (q.questions?.length || 0), 0),
    pictures: quizzes.reduce((sum, q) => sum + (q.questions || []).filter((x) => x?.image).length, 0),
  }
}
