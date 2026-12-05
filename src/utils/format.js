export function localize(field, locale) {
  if (!field) return ''
  if (typeof field === 'string') return field
  if (Array.isArray(field)) return field
  return field[locale] || field.ckb || field.en || field.ar || ''
}

/** Convert Eastern/Persian digits and strip non-digits for PIN entry. */
export function normalizeDigits(value, maxLen = 6) {
  const map = {
    '٠': '0',
    '١': '1',
    '٢': '2',
    '٣': '3',
    '٤': '4',
    '٥': '5',
    '٦': '6',
    '٧': '7',
    '٨': '8',
    '٩': '9',
    '۰': '0',
    '۱': '1',
    '۲': '2',
    '۳': '3',
    '۴': '4',
    '۵': '5',
    '۶': '6',
    '۷': '7',
    '۸': '8',
    '۹': '9',
  }
  return String(value || '')
    .replace(/[٠-٩۰-۹]/g, (d) => map[d] || d)
    .replace(/\D/g, '')
    .slice(0, maxLen)
}

// Hebrew and Arabic script (Kurdish included) with their presentation forms.
const RTL_LETTER = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/
const LETTER = /\p{L}/u

/**
 * The direction of text a teacher or player typed, whatever the page's
 * language. On a Kurdish page an English question would otherwise show its
 * question mark at the wrong end ("?Which organelle"). Any Kurdish or Arabic
 * letter makes it right to left, Latin letters alone left to right; text
 * without letters (numbers, emoji) is left to the page.
 */
export function textDir(text) {
  const value = String(text ?? '')
  if (RTL_LETTER.test(value)) return 'rtl'
  return LETTER.test(value) ? 'ltr' : undefined
}

/** The avatar letter for a name: a whole character, so a leading emoji stays intact. */
export function initialOf(name) {
  return Array.from(String(name ?? '').trim())[0]?.toUpperCase() || '?'
}

export const NICKNAME_MAX = 16

/**
 * A game nickname from a longer name: whole words while they fit, so
 * "Mahmood Khidir Faqe Rasul" becomes "Mahmood Khidir", not "Mahmood Khidir F".
 */
export function shortNickname(name, max = NICKNAME_MAX) {
  const clean = String(name ?? '').trim().replace(/\s+/g, ' ')
  if (Array.from(clean).length <= max) return clean
  let out = ''
  for (const word of clean.split(' ')) {
    const next = out ? `${out} ${word}` : word
    if (Array.from(next).length > max) break
    out = next
  }
  return out || Array.from(clean).slice(0, max).join('').trim()
}

const CKB_MONTHS = [
  'کانوونی دووەم',
  'شوبات',
  'ئازار',
  'نیسان',
  'ئایار',
  'حوزەیران',
  'تەمووز',
  'ئاب',
  'ئەیلوول',
  'تشرینی یەکەم',
  'تشرینی دووەم',
  'کانوونی یەکەم',
]

/** A calendar date in the page's language: "٥ی کانوونی یەکەمی ٢٠٢٦", "5 December 2026". */
export function formatDate(ms, locale) {
  const date = new Date(ms)
  if (!Number.isFinite(date.getTime())) return ''
  if (locale === 'ckb') {
    const day = toEasternDigits(date.getDate(), locale)
    const year = toEasternDigits(date.getFullYear(), locale)
    return `${day}ی ${CKB_MONTHS[date.getMonth()]}ی ${year}`
  }
  const tag = locale === 'ar' ? 'ar-IQ' : 'en-GB'
  return new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'long', year: 'numeric' }).format(date)
}

export function toEasternDigits(value, locale) {
  if (locale === 'en') return String(value)
  const eastern = '٠١٢٣٤٥٦٧٨٩'
  return String(value).replace(/\d/g, (d) => eastern[Number(d)])
}

export function joinUrlForPin(pin) {
  const base = `${window.location.origin}${import.meta.env.BASE_URL || '/'}`
  const url = new URL(base.endsWith('/') ? base : `${base}/`)
  url.searchParams.set('pin', String(pin))
  return url.toString()
}
