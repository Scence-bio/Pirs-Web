import { useEffect, useState } from 'react'
import { getFirebase } from './firebase'
import { isKey, randomKey } from './roomModel'

/**
 * Question pictures. Cloud Storage needs a billing account, so each picture is
 * shrunk on the device and stored once in Firestore as a data URL:
 *
 *   images/{id}   { ownerId, src, createdAt }   written by the quiz owner, never changed
 *
 * Quizzes and rooms keep only the id, and each device fetches a picture once.
 * Without Firebase (accounts kept on the device) the data URL stays in the quiz.
 */

const MAX_SIDE = 1024
const MIN_SIDE = 480
// The Firestore rules accept up to 400000 characters; a photo usually ends near 150000.
const MAX_CHARS = 260000
const QUALITIES = [0.78, 0.66, 0.54]
const LOAD_TRIES = 3
const RETRY_MS = 1500

const DATA_PATTERN = /^data:image\/(?:webp|jpeg|png);base64,/

export const isImageId = isKey
export const isImageData = (value) => typeof value === 'string' && DATA_PATTERN.test(value)

function canvasOf(width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

/** Halves large pictures step by step: one big jump turns fine lines grainy in some browsers. */
function scaled(img, width, height) {
  let source = img
  let w = img.naturalWidth
  let h = img.naturalHeight
  while (w >= width * 2 && h >= height * 2) {
    const step = canvasOf(Math.round(w / 2), Math.round(h / 2))
    step.getContext('2d').drawImage(source, 0, 0, step.width, step.height)
    source = step
    w = step.width
    h = step.height
  }
  const out = canvasOf(width, height)
  const ctx = out.getContext('2d')
  // Transparent parts turn white, so dark drawings stay readable on the dark game screen.
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, width, height)
  return out
}

function encode(canvas, quality) {
  const webp = canvas.toDataURL('image/webp', quality)
  // A browser that cannot write WebP returns a PNG instead.
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', quality)
}

/** A chosen file as a data URL of at most MAX_SIDE pixels a side and MAX_CHARS characters. */
export async function prepareImage(file) {
  if (!file || (file.type && !file.type.startsWith('image/'))) throw new Error('not_image')
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    // load, not decode(): Chrome holds decode() back while the tab is hidden.
    await new Promise((resolve, reject) => {
      img.onload = resolve
      img.onerror = () => reject(new Error('not_image'))
      img.src = url
    })
    const { naturalWidth: width, naturalHeight: height } = img
    if (!width || !height) throw new Error('not_image')
    for (let side = MAX_SIDE; side >= MIN_SIDE; side = Math.floor(side * 0.75)) {
      const scale = Math.min(1, side / Math.max(width, height))
      const canvas = scaled(img, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)))
      for (const quality of QUALITIES) {
        const data = encode(canvas, quality)
        if (data.length <= MAX_CHARS) return data
      }
    }
    throw new Error('image_too_big')
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function firestore() {
  const [{ db }, f] = await Promise.all([getFirebase(), import('firebase/firestore')])
  return { db, f }
}

/** Pictures this page has fetched or stored, by id. */
const loads = new Map()

/**
 * Stores the new pictures of a quiz (data URLs) and returns its questions with
 * ids in their place. If one upload fails, the stored ones are removed again.
 */
export async function uploadQuestionImages(questions, ownerId) {
  const fresh = questions.map((q) => (isImageData(q.image) ? q.image : null))
  if (!fresh.some(Boolean)) return questions
  const { db, f } = await firestore()
  const ids = fresh.map((src) => (src ? randomKey() : null))
  const results = await Promise.allSettled(
    ids.map(
      (id, i) =>
        id &&
        f.setDoc(f.doc(db, 'images', id), {
          ownerId,
          src: fresh[i],
          createdAt: f.serverTimestamp(),
        }),
    ),
  )
  const failed = results.find((r) => r.status === 'rejected')
  if (failed) {
    await deleteImages(ids.filter((id, i) => id && results[i].status === 'fulfilled'))
    throw failed.reason
  }
  ids.forEach((id, i) => {
    if (id) loads.set(id, Promise.resolve(fresh[i]))
  })
  return questions.map((q, i) => (ids[i] ? { ...q, image: ids[i] } : q))
}

/** Removes stored pictures; ones already gone or not the user's are skipped. */
export async function deleteImages(refs) {
  const ids = [...new Set(refs.filter(isImageId))]
  if (!ids.length) return
  const { db, f } = await firestore()
  await Promise.allSettled(ids.map((id) => f.deleteDoc(f.doc(db, 'images', id))))
  ids.forEach((id) => loads.delete(id))
}

async function fetchImage(id, tries) {
  try {
    const { db, f } = await firestore()
    const snap = await f.getDoc(f.doc(db, 'images', id))
    const src = snap.exists() ? snap.get('src') : null
    return isImageData(src) ? src : null
  } catch (err) {
    if (tries <= 1) throw err
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
    return fetchImage(id, tries - 1)
  }
}

/** A question's picture as a data URL, or null if it has none or it cannot be loaded. */
export function loadImage(ref) {
  if (isImageData(ref)) return Promise.resolve(ref)
  if (!isImageId(ref)) return Promise.resolve(null)
  let load = loads.get(ref)
  if (!load) {
    load = fetchImage(ref, LOAD_TRIES).catch((err) => {
      // Forgotten, so the next question that needs it tries again.
      loads.delete(ref)
      console.warn('[image]', err.message)
      return null
    })
    loads.set(ref, load)
  }
  return load
}

export function prefetchImages(refs) {
  refs.forEach((ref) => {
    if (isImageId(ref)) loadImage(ref)
  })
}

/** { src, state } for a question's picture; state is none, loading, ready or failed. */
export function useQuestionImage(ref) {
  const [loaded, setLoaded] = useState({ ref: null, src: null })

  useEffect(() => {
    if (!isImageId(ref)) return undefined
    let live = true
    loadImage(ref).then((src) => {
      if (live) setLoaded({ ref, src })
    })
    return () => {
      live = false
    }
  }, [ref])

  if (isImageData(ref)) return { src: ref, state: 'ready' }
  if (!isImageId(ref)) return { src: null, state: 'none' }
  if (loaded.ref !== ref) return { src: null, state: 'loading' }
  return loaded.src ? { src: loaded.src, state: 'ready' } : { src: null, state: 'failed' }
}
