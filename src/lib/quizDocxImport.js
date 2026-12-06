import { strFromU8, unzipSync } from 'fflate'
import { translations } from '../i18n/translations.js'

/*
 * Reads multiple-choice questions out of a Word file: the copies Pirs exports
 * and the ways teachers usually type them.
 *
 * A question is a numbered line ("1.", "١-", "Q2/", "س٣:") or an item of a
 * numbered Word list. Its answers start with a letter (A-F, أ ب ج د or
 * ا ب پ ت), one per line or several on one line, or sit one level deeper in a
 * Word list, or fill the cells of a small table under it. A table whose rows
 * read question | answers... | correct letter is a question bank.
 *
 * The correct answer is the one with a ✓ (or ✔ ☑ √ *) beside it, else the
 * one an "Answer: B" line under the question or a key such as "1-b 2-c"
 * names, else the one answer set apart by bold, underline, colour or
 * highlight. A picture belongs to the question it sits under.
 */

export const DOCX_MAX_BYTES = 50 * 1024 * 1024
const PART_MAX_BYTES = 40 * 1024 * 1024
const PARTS_MAX_BYTES = 80 * 1024 * 1024
const PICTURE_MAX_BYTES = 25 * 1024 * 1024
const MAX_OPTIONS = 4
const OPTION_MAX_CHARS = 100
const TITLE_MAX_CHARS = 80
const DESCRIPTION_MAX_CHARS = 140

const W_NS = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
])
const R_NS = new Set([
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://purl.oclc.org/ooxml/officeDocument/relationships',
])
const M_NS = new Set([
  'http://schemas.openxmlformats.org/officeDocument/2006/math',
  'http://purl.oclc.org/ooxml/officeDocument/math',
])
const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
const DC_NS = 'http://purl.org/dc/elements/1.1/'

const PICTURE_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jpe: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  webp: 'image/webp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  svg: 'image/svg+xml',
  emf: 'image/emf',
  wmf: 'image/wmf',
}

// Direction marks, isolates and soft hyphens steer how text is drawn and are
// never part of the words; the zero-width joiners of Kurdish spelling stay.
const INVISIBLE = /[\u00AD\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g
const SPACES = /[\s\u200B]+/g
const LETTER = /\p{L}/u
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u
const BLANK_LINE = /^[\s_.…\-–—]*$/

const NUM = '[0-9٠-٩۰-۹]{1,3}'
const NUMBER_CELL = /^[\s([]*[0-9٠-٩۰-۹]{1,3}[\s.)\]\-–—ـ:/]*$/

/** Latin digits for a number written in Latin, Arabic-Indic or Persian digits. */
function latinDigits(value) {
  return String(value).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
}

// The letters an answer may start with, by place. Arabic lists run أ ب ج د,
// Kurdish ones often ا ب پ ت, so ج is third in one and fifth in the other:
// answers keep the order they are written in, and the letter only names them.
const OPTION_PLACES = [
  ['a', 'أ', 'ا', 'إ', 'آ', 'ئ'],
  ['b', 'ب'],
  ['c', 'ج', 'پ'],
  ['d', 'د', 'ت'],
  ['e', 'ه', 'ھ', 'ە'],
  ['f', 'و', 'چ'],
]
const OPTION_LETTERS = 'a-fA-Fأاإآئبپتجدهھەوچ'
const FIRST_LETTERS = new Set(OPTION_PLACES[0])

// A letter and then ")", "-", "." or ":" and a space ("." and ":" need the
// space, so "e.g." and "a.m." stay words). Brackets may face either way:
// right-to-left typing stores them mirrored.
const LABEL = `[(\\[)\\]]?([${OPTION_LETTERS}])\\s?(?:[()\\[\\]]\\s*|[-–—ـ]\\s*|[.:/،](?:\\s+|$))`
const OPTION_HEAD = new RegExp(`^${LABEL}`)
const SEPARATOR = '[)\\].\\-–—ـ:/،]'
const QUESTION_WORDS = ['question', 'q', 'السؤال', 'سؤال', 'س', 'پرسیاری', 'پرسیار', 'پ']
const QUESTION_HEAD = new RegExp(
  `^(?:(?:${QUESTION_WORDS.join('|')})\\s*[.:]?\\s*(${NUM})\\s*(?:${SEPARATOR}\\s*|\\s+|$)` +
    `|[(\\[]?(${NUM})\\s*${SEPARATOR}(?![0-9٠-٩۰-۹])\\s*)`,
  'i',
)

// A ✓ before or after an answer marks it correct; a ✗ beside a wrong one is
// dropped. √, * and × count only when set apart by a space or brackets, so
// "√4" and "5×3" keep their signs.
const DINGBATS = '✓✔☑✅✗✘☒❌'
const SIGNS = '√*×'
const CORRECT_MARKS = new Set(['✓', '✔', '☑', '✅', '√', '*'])
const LEADING_MARK = new RegExp(
  `^[\\s(\\[]*(?:([${DINGBATS}])\\uFE0F?[)\\]]?\\s*|([${SIGNS}])[)\\]]?(?:\\s+|$|(?=${LABEL})))`,
)
const TRAILING_MARK = new RegExp(
  `(?:\\s*[(\\[]?([${DINGBATS}])\\uFE0F?[)\\]]?|\\s+[(\\[]?([${SIGNS}])[)\\]]?|[(\\[]([${SIGNS}])[)\\]])\\s*$`,
)
const markOf = (match) => match && (match[1] || match[2] || match[3])

/** Text compared without case, vowel marks, tatweel or the forms of alef, yeh, kaf and heh. */
function fold(text) {
  return clean(text)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[ىي]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ھ/g, 'ه')
}

/** One line as the form wants it: single spaces, no invisible marks. */
function clean(text) {
  return String(text ?? '').normalize('NFC').replace(INVISIBLE, '').replace(SPACES, ' ').trim()
}

function cut(text, max) {
  const chars = Array.from(text)
  return chars.length > max ? chars.slice(0, max).join('').trim() : text
}

const words = (list) => list.map(fold).join('|')
const ANSWER_LINE = new RegExp(
  `^(?:${words([
    'correct answer', 'right answer', 'the answer', 'answer', 'ans', 'key', 'correct',
    'وەڵامی ڕاست', 'وەڵامی دروست', 'وەڵام', 'وەلام',
    'الجواب الصحيح', 'الإجابة الصحيحة', 'الجواب', 'الإجابة', 'إجابة', 'الحل',
  ])})\\s*[:：=\\-–—/]\\s*(.*)$`,
)
const KEY_HEAD = new RegExp(
  `^(?:${words(['answer key', 'answers', 'key', 'وەڵامەکان', 'وەڵامە ڕاستەکان', 'الإجابات', 'الأجوبة', 'الحلول'])})\\s*[:：\\-–—]?\\s*`,
)
const KEY_PAIR = new RegExp(`(${NUM})\\s*[-–.):=/]?\\s*([${OPTION_LETTERS}])(?![\\p{L}\\p{M}])[\\s,،;]*`, 'uy')
const ANSWER_TOKEN = new RegExp(`^[(\\[]?(?:[${OPTION_LETTERS}]|[1-6١-٦۱-۶])[)\\].]?$`)
const HEADER_WORDS = new Set([
  'question', 'questions', 'q', 'no', 'no.', '#', 'answer', 'answers', 'correct answer', 'key',
  'option', 'options', 'choice', 'choices',
  'پرسیار', 'پرسیارەکان', 'وەڵام', 'وەڵامەکان', 'وەڵامی ڕاست', 'ژ', 'ژمارە',
  'السؤال', 'الأسئلة', 'سؤال', 'الجواب', 'الإجابة', 'الإجابة الصحيحة', 'ت', 'رقم', 'الخيارات',
].map(fold))

/* ---------- Characters ---------- */

const SUPERSCRIPT = {
  0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹',
  '+': '⁺', '-': '⁻', '−': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ',
}
const SUBSCRIPT = {
  0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉',
  '+': '₊', '-': '₋', '−': '₋', '=': '₌', '(': '₍', ')': '₎',
}

/** CO2 with a lowered 2 reads CO₂; text without small forms keeps its letters. */
function raised(text, table, fallback = (plain) => plain) {
  const chars = Array.from(text)
  if (chars.length && chars.every((char) => table[char])) return chars.map((char) => table[char]).join('')
  return fallback(text)
}

// Old files set Greek letters and signs in the Symbol font: "a" there is α.
const SYMBOL_UPPER = 'ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ'
const SYMBOL_LOWER = 'αβχδεφγηιϕκλμνοπθρστυϖωξψζ'
const SYMBOL_SIGNS = {
  0x22: '∀', 0x24: '∃', 0x27: '∋', 0x2d: '−', 0x40: '≅', 0x5c: '∴', 0x5e: '⊥', 0x7e: '∼',
  0xa2: '′', 0xa3: '≤', 0xa5: '∞', 0xab: '↔', 0xac: '←', 0xad: '↑', 0xae: '→', 0xaf: '↓',
  0xb0: '°', 0xb1: '±', 0xb2: '″', 0xb3: '≥', 0xb4: '×', 0xb5: '∝', 0xb6: '∂', 0xb7: '•',
  0xb8: '÷', 0xb9: '≠', 0xba: '≡', 0xbb: '≈', 0xc5: '⊕', 0xc6: '∅', 0xc7: '∩', 0xc8: '∪',
  0xce: '∈', 0xd6: '√', 0xd7: '⋅', 0xe5: '∑', 0xf2: '∫',
}
const SYMBOL_FONTS = /^(symbol|wingdings|wingdings 2|wingdings 3|webdings)$/i

/** A character of a symbol font as what it shows; check marks matter, other dingbats are decoration. */
function symbolText(font, code) {
  const name = String(font || '').trim().toLowerCase()
  const low = code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code
  if (name === 'symbol') {
    if (low >= 0x41 && low <= 0x5a) return SYMBOL_UPPER[low - 0x41]
    if (low >= 0x61 && low <= 0x7a) return SYMBOL_LOWER[low - 0x61]
    if (SYMBOL_SIGNS[low]) return SYMBOL_SIGNS[low]
    return low >= 0x20 && low < 0x7f ? String.fromCharCode(low) : ''
  }
  if (name === 'wingdings') return low === 0xfc || low === 0xfe ? '✓' : low === 0xfb || low === 0xfd ? '✗' : ''
  if (name === 'wingdings 2') return low === 0x50 || low === 0x52 ? '✓' : low === 0x4f || low === 0x53 ? '✗' : ''
  if (SYMBOL_FONTS.test(name)) return ''
  return code >= 0xe000 && code <= 0xf8ff ? '' : String.fromCodePoint(code)
}

/* ---------- XML ---------- */

function parseXml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('docx_unreadable')
  return doc
}

const isW = (node, name) => node?.nodeType === 1 && node.localName === name && W_NS.has(node.namespaceURI)
const isM = (node, name) => node?.nodeType === 1 && node.localName === name && M_NS.has(node.namespaceURI)
const isFallback = (node) => node.namespaceURI === MC_NS && node.localName === 'Fallback'
const firstChoice = (node) => Array.from(node.children).find((child) => child.localName === 'Choice')

function wChild(el, name) {
  for (const child of el?.children || []) if (isW(child, name)) return child
  return null
}

function wAttr(el, name) {
  if (!el) return null
  for (const attribute of el.attributes) {
    if (attribute.localName === name && (!attribute.namespaceURI || W_NS.has(attribute.namespaceURI))) return attribute.value
  }
  return null
}

function rAttr(el, name) {
  for (const attribute of el.attributes) {
    if (attribute.localName === name && R_NS.has(attribute.namespaceURI)) return attribute.value
  }
  return null
}

function mAttr(el, name) {
  if (!el) return null
  for (const attribute of el.attributes) {
    if (attribute.localName === name && M_NS.has(attribute.namespaceURI)) return attribute.value
  }
  return null
}

/** A toggle such as w:b: present and not switched off. */
function isOn(el) {
  if (!el) return false
  const value = wAttr(el, 'val')
  return value == null || !['0', 'false', 'off', 'none'].includes(value.toLowerCase())
}

function hasAncestor(node, stop, test) {
  for (let el = node.parentElement; el && el !== stop; el = el.parentElement) if (test(el)) return true
  return false
}

const inTextBox = (el) => el.localName === 'txbx' || el.localName === 'textbox' || el.localName === 'txbxContent'

/** Relationship ids of the pictures inside el, leaving out text boxes and Office's fallback copies. */
function pictureIds(el) {
  const ids = []
  for (const name of ['blip', 'imagedata']) {
    for (const found of el.getElementsByTagNameNS('*', name)) {
      if (hasAncestor(found, el, (node) => isFallback(node) || inTextBox(node))) continue
      const id = name === 'blip' ? rAttr(found, 'embed') : rAttr(found, 'id')
      if (id) ids.push(id)
    }
  }
  return ids
}

/* ---------- Package ---------- */

function unpack(bytes, wanted, limit, total = Infinity) {
  let used = 0
  try {
    return unzipSync(bytes, {
      filter: (file) => {
        if (!wanted(file.name) || file.originalSize > limit || used + file.originalSize > total) return false
        used += file.originalSize
        return true
      },
    })
  } catch {
    throw new Error('docx_unreadable')
  }
}

function partPath(base, target) {
  let path = target
  try {
    path = decodeURIComponent(target)
  } catch {
    // A malformed escape is kept as written.
  }
  if (path.startsWith('/')) return path.slice(1)
  const parts = base.split('/').slice(0, -1)
  for (const piece of path.split('/')) {
    if (piece === '..') parts.pop()
    else if (piece && piece !== '.') parts.push(piece)
  }
  return parts.join('/')
}

/** Relationship id -> { type, external, path } for one part. */
function readRels(files, part) {
  const slash = part.lastIndexOf('/')
  const data = files[`${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`]
  const map = new Map()
  if (!data) return map
  for (const rel of parseXml(strFromU8(data)).getElementsByTagName('*')) {
    if (rel.localName !== 'Relationship') continue
    map.set(rel.getAttribute('Id'), {
      type: rel.getAttribute('Type') || '',
      external: rel.getAttribute('TargetMode') === 'External',
      path: partPath(part, rel.getAttribute('Target') || ''),
    })
  }
  return map
}

/**
 * numId -> ilvl -> { format, start }: the list format ("decimal",
 * "lowerLetter", "bullet"...) and the value its counting starts from.
 */
function readNumbering(files, path) {
  const lists = new Map()
  if (!path || !files[path]) return lists
  const all = Array.from(parseXml(strFromU8(files[path])).getElementsByTagName('*'))
  const startOf = (el) => {
    const value = Number.parseInt(wAttr(el, 'val'), 10)
    return Number.isNaN(value) ? 1 : value
  }
  const levelOf = (lvl) => ({ format: wAttr(wChild(lvl, 'numFmt'), 'val') || 'decimal', start: startOf(wChild(lvl, 'start')) })
  const abstract = new Map()
  for (const el of all) {
    if (!isW(el, 'abstractNum')) continue
    const levels = new Map()
    for (const level of el.children) {
      if (isW(level, 'lvl')) levels.set(wAttr(level, 'ilvl') || '0', levelOf(level))
    }
    abstract.set(wAttr(el, 'abstractNumId'), levels)
  }
  for (const el of all) {
    if (!isW(el, 'num')) continue
    const levels = new Map(abstract.get(wAttr(wChild(el, 'abstractNumId'), 'val')) || [])
    for (const override of el.children) {
      if (!isW(override, 'lvlOverride')) continue
      const ilvl = wAttr(override, 'ilvl') || '0'
      const lvl = wChild(override, 'lvl')
      const level = wChild(lvl, 'numFmt') ? levelOf(lvl) : { format: 'decimal', start: 1, ...levels.get(ilvl) }
      const restart = wChild(override, 'startOverride')
      if (restart) level.start = startOf(restart)
      levels.set(ilvl, level)
    }
    lists.set(wAttr(el, 'numId'), levels)
  }
  return lists
}

/** Paragraph style id -> the list numbering it carries, through basedOn. */
function readStyleNumbering(files, path) {
  const own = new Map()
  const parents = new Map()
  if (path && files[path]) {
    for (const style of parseXml(strFromU8(files[path])).getElementsByTagName('*')) {
      if (!isW(style, 'style') || wAttr(style, 'type') !== 'paragraph') continue
      const id = wAttr(style, 'styleId')
      const numPr = wChild(wChild(style, 'pPr'), 'numPr')
      if (numPr) own.set(id, { numId: wAttr(wChild(numPr, 'numId'), 'val'), ilvl: wAttr(wChild(numPr, 'ilvl'), 'val') })
      const parent = wAttr(wChild(style, 'basedOn'), 'val')
      if (parent) parents.set(id, parent)
    }
  }
  return (id) => {
    for (let step = 0, current = id; current && step < 20; step += 1, current = parents.get(current)) {
      if (own.has(current)) return own.get(current)
    }
    return null
  }
}

function listKind(format) {
  if (!format || format === 'none') return null
  if (format === 'bullet') return 'bullet'
  if (/letter|alpha|abjad|consonant|vowel|aiueo|iroha|chosung|ganada/i.test(format)) return 'letter'
  if (/roman/i.test(format)) return 'roman'
  return 'number'
}

/* ---------- Paragraphs ---------- */

function runFormat(rPr) {
  const color = (wAttr(wChild(rPr, 'color'), 'val') || '').toUpperCase()
  const highlight = wAttr(wChild(rPr, 'highlight'), 'val') || ''
  const fill = (wAttr(wChild(rPr, 'shd'), 'fill') || '').toUpperCase()
  const underline = wChild(rPr, 'u')
  const fonts = wChild(rPr, 'rFonts')
  const style = wAttr(wChild(rPr, 'rStyle'), 'val')
  const marks = []
  if (isOn(wChild(rPr, 'b')) || isOn(wChild(rPr, 'bCs'))) marks.push('bold')
  if (underline && wAttr(underline, 'val') !== 'none') marks.push('underline')
  if (highlight && highlight !== 'none') marks.push(`highlight:${highlight}`)
  if (color && color !== 'AUTO' && color !== '000000') marks.push(`color:${color}`)
  if (fill && fill !== 'AUTO' && fill !== 'FFFFFF') marks.push(`fill:${fill}`)
  if (style) marks.push(`style:${style}`)
  return {
    marks,
    hidden: isOn(wChild(rPr, 'vanish')) || isOn(wChild(rPr, 'specVanish')),
    vertical: wAttr(wChild(rPr, 'vertAlign'), 'val'),
    font: wAttr(fonts, 'ascii') || wAttr(fonts, 'hAnsi') || '',
  }
}

function mChild(el, name) {
  for (const child of el?.children || []) if (isM(child, name)) return child
  return null
}

/** An equation as a line of text: x² + y₂, a/b, (x+1), √(x). */
function mathText(el) {
  if (!el) return ''
  let out = ''
  for (const child of el.children) {
    const name = child.localName
    if (name.endsWith('Pr')) continue
    if (isM(child, 't')) out += child.textContent
    else if (isM(child, 'sSup') || isM(child, 'sSub') || isM(child, 'sSubSup')) {
      out += mathText(mChild(child, 'e'))
      const sub = mChild(child, 'sub')
      const sup = mChild(child, 'sup')
      if (sub) out += raised(mathText(sub), SUBSCRIPT, (text) => `_${text}`)
      if (sup) out += raised(mathText(sup), SUPERSCRIPT, (text) => `^${text}`)
    } else if (isM(child, 'f')) {
      out += `${mathText(mChild(child, 'num'))}/${mathText(mChild(child, 'den'))}`
    } else if (isM(child, 'd')) {
      const pr = mChild(child, 'dPr')
      const begin = mAttr(mChild(pr, 'begChr'), 'val') ?? '('
      const end = mAttr(mChild(pr, 'endChr'), 'val') ?? ')'
      const parts = Array.from(child.children).filter((node) => isM(node, 'e')).map(mathText)
      out += `${begin}${parts.join(mAttr(mChild(pr, 'sepChr'), 'val') ?? '|')}${end}`
    } else if (isM(child, 'rad')) {
      out += `√(${mathText(mChild(child, 'e'))})`
    } else out += mathText(child)
  }
  return out
}

/**
 * A paragraph as pieces of text with their formatting, the pictures in it,
 * its list numbering and its shading.
 */
function readParagraph(p, styleNumbering) {
  const pieces = []
  const pictures = []
  const pPr = wChild(p, 'pPr')
  const numPr = wChild(pPr, 'numPr')
  let numbering = numPr ? { numId: wAttr(wChild(numPr, 'numId'), 'val'), ilvl: wAttr(wChild(numPr, 'ilvl'), 'val') } : null
  const fromStyle = styleNumbering(wAttr(wChild(pPr, 'pStyle'), 'val'))
  if (fromStyle) numbering = { numId: numbering?.numId ?? fromStyle.numId, ilvl: numbering?.ilvl ?? fromStyle.ilvl }
  if (numbering && (!numbering.numId || numbering.numId === '0')) numbering = null
  const shade = (wAttr(wChild(pPr, 'shd'), 'fill') || '').toUpperCase()

  const add = (text, marks = []) => {
    if (text) pieces.push({ text, marks })
  }

  const readRun = (r) => {
    const format = runFormat(wChild(r, 'rPr'))
    if (format.hidden) return
    const symbolFont = SYMBOL_FONTS.test(format.font) ? format.font : ''
    for (const child of r.children) {
      if (isW(child, 't')) {
        let text = child.textContent
        if (symbolFont) {
          // Only the font's own range is coded; Arabic letters in the run use the script font.
          text = Array.from(text)
            .map((char) => {
              const code = char.codePointAt(0)
              return code < 0x100 || (code >= 0xf000 && code <= 0xf0ff) ? symbolText(symbolFont, code) : char
            })
            .join('')
        } else if (format.vertical === 'superscript') text = raised(text, SUPERSCRIPT)
        else if (format.vertical === 'subscript') text = raised(text, SUBSCRIPT)
        add(text, format.marks)
      } else if (isW(child, 'tab') || isW(child, 'ptab')) add('\t')
      else if (isW(child, 'br') || isW(child, 'cr')) add('\n')
      else if (isW(child, 'noBreakHyphen')) add('-', format.marks)
      else if (isW(child, 'sym')) add(symbolText(wAttr(child, 'font'), parseInt(wAttr(child, 'char') || '0', 16)), format.marks)
      else if (isW(child, 'drawing') || isW(child, 'pict')) pictures.push(...pictureIds(child))
      else if (child.namespaceURI === MC_NS && child.localName === 'AlternateContent') {
        const choice = firstChoice(child)
        if (choice) pictures.push(...pictureIds(choice))
      }
    }
  }

  const walk = (el) => {
    for (const child of el.children) {
      if (isW(child, 'r')) readRun(child)
      else if (isM(child, 'oMath') || isM(child, 'oMathPara')) add(mathText(child))
      else if (child.namespaceURI === MC_NS && child.localName === 'AlternateContent') {
        const choice = firstChoice(child)
        if (choice) walk(choice)
      } else if (['hyperlink', 'ins', 'moveTo', 'smartTag', 'customXml', 'fldSimple', 'dir', 'bdo', 'sdt', 'sdtContent']
        .some((name) => isW(child, name))) {
        walk(child)
      }
    }
  }
  walk(p)

  return {
    lines: linesOf(pieces),
    pictures,
    numbering,
    shade: shade && shade !== 'AUTO' && shade !== 'FFFFFF' ? shade : '',
  }
}

/**
 * The pieces split at line breaks. Each line keeps where its formatting
 * changes, so an answer's look can be read once its letter is cut off.
 */
function linesOf(pieces) {
  const lines = [{ text: '', spans: [] }]
  for (const piece of pieces) {
    piece.text.split('\n').forEach((part, index) => {
      if (index > 0) lines.push({ text: '', spans: [] })
      const value = part.normalize('NFC').replace(INVISIBLE, '')
      if (!value) return
      const line = lines[lines.length - 1]
      line.spans.push({ from: line.text.length, to: line.text.length + value.length, marks: piece.marks })
      line.text += value
    })
  }
  return lines
}

/** The marks every letter and digit of line.text[from, to) carries. */
function marksBetween(line, from, to) {
  let shared = null
  for (const span of line.spans) {
    const start = Math.max(from, span.from)
    const end = Math.min(to, span.to)
    if (start >= end || !LETTER_OR_DIGIT.test(line.text.slice(start, end))) continue
    shared = shared ? shared.filter((mark) => span.marks.includes(mark)) : [...span.marks]
  }
  return shared || []
}

/* ---------- Lines ---------- */

const placesOf = (letter) =>
  OPTION_PLACES.flatMap((letters, place) => (letters.includes(letter.toLowerCase()) ? [place] : []))

/**
 * Answers run together on one line: "a) cat  b) dog  c) cow". Each letter
 * must follow the one before it, after a space, which keeps letters inside
 * words and sentences out. From the start, the line itself opens with a
 * letter (any, as when "c)" begins a line); otherwise the run starts at the
 * first "a)" or "أ-".
 */
function splitAnswers(text, needed, fromStart = false) {
  const re = new RegExp(`(^|\\s)(${LABEL})`, 'g')
  const found = []
  let places = null
  for (;;) {
    re.lastIndex = found.length ? found[found.length - 1].end : 0
    let hit = null
    for (let match = re.exec(text); match; match = re.exec(text)) {
      const start = match.index + match[1].length
      const candidates = placesOf(match[3])
      let fits
      if (places) fits = candidates.filter((place) => places.includes(place - 1))
      else if (fromStart) fits = start === 0 ? candidates : []
      else fits = candidates.filter((place) => place === 0)
      if (fits.length) {
        hit = { start, end: start + match[2].length, letter: match[3], fits }
        break
      }
      if (!places && fromStart) break
    }
    if (!hit) break
    found.push(hit)
    places = hit.fits
  }
  if (found.length < needed) return null
  const answers = found.map((item, index) => ({
    letter: item.letter,
    from: item.end,
    to: index + 1 < found.length ? found[index + 1].start : text.length,
  }))
  return { before: text.slice(0, found[0].start), answers }
}

const shift = (answers, offset) => answers.map((answer) => ({ ...answer, from: answer.from + offset, to: answer.to + offset }))
const whole = (line, from = 0) => [{ letter: null, from, to: line.text.length }]

/**
 * Two or more answers after a question's words on the same line; each must
 * hold a letter or digit, so "(a) or (b)?" inside a question stays text.
 */
function inlineAnswers(text) {
  const inline = splitAnswers(text, 2)
  if (!inline) return null
  return inline.answers.every((item) => LETTER_OR_DIGIT.test(text.slice(item.from, item.to))) ? inline : null
}

/** A question's text after the number typed before it. */
function afterQuestionHead(text) {
  const head = text.match(QUESTION_HEAD)
  return head ? text.slice(head[0].length) : text
}

/**
 * What one line is: a question, answers, a written answer, an answer key, a
 * note of the export's, or text. Only a paragraph's first line carries its
 * list number; lines after a line break continue that list item.
 */
function classify(line, paragraph, context, first = true) {
  const raw = line.text
  const text = clean(raw.replace(/\t/g, ' '))
  if (!text) return { type: 'empty' }
  const folded = fold(text)
  if (context.meta.has(folded) || BLANK_LINE.test(text)) return { type: 'meta', folded }

  const keyBody = folded.replace(KEY_HEAD, '')
  if (keyBody) {
    const pairs = []
    let end = 0
    KEY_PAIR.lastIndex = 0
    for (let match = KEY_PAIR.exec(keyBody); match; match = KEY_PAIR.exec(keyBody)) {
      pairs.push({ number: Number(latinDigits(match[1])), letter: match[2] })
      end = KEY_PAIR.lastIndex
    }
    if (pairs.length && end === keyBody.length) return { type: 'key', pairs }
  }

  const answer = folded.match(ANSWER_LINE)
  if (answer) {
    const value = answer[1].replace(/^[\s(["«]+|[\s)\]"».،:;]+$/g, '')
    return BLANK_LINE.test(value) ? { type: 'meta', folded } : { type: 'answer', value }
  }

  const lead = raw.length - raw.trimStart().length
  const list = first ? paragraph.numbering : null
  const level = list ? Number(list.ilvl || 0) : 0
  const kind = list ? listKind(context.numbering.get(list.numId)?.get(String(level))?.format) : null

  // A Word list item one level below the open question is one of its answers.
  if (list && context.questionLevel != null && level > context.questionLevel) {
    return { type: 'options', answers: whole(line, lead), listed: true }
  }
  if (kind === 'letter' || kind === 'bullet' || (kind === 'roman' && level > 0)) {
    const own = splitAnswers(raw.slice(lead), 1, true)
    const answers = own && !clean(own.before) ? shift(own.answers, lead) : whole(line, lead)
    return { type: 'options', answers, listed: true, bullet: kind === 'bullet' }
  }
  if (kind === 'number' || kind === 'roman') {
    const body = afterQuestionHead(raw.slice(lead))
    const inline = inlineAnswers(body)
    return {
      type: 'question',
      number: null,
      listLevel: level,
      text: clean(inline ? inline.before : body),
      answers: inline ? shift(inline.answers, raw.length - body.length) : [],
    }
  }

  // A ✓ typed before an answer's letter marks that answer.
  const leading = raw.slice(lead).match(LEADING_MARK)
  const start = lead + (leading ? leading[0].length : 0)
  const rest = raw.slice(start)
  const markFirst = CORRECT_MARKS.has(markOf(leading))

  const head = rest.match(QUESTION_HEAD)
  if (head && !OPTION_HEAD.test(rest)) {
    const body = rest.slice(head[0].length)
    const inline = inlineAnswers(body)
    return {
      type: 'question',
      number: Number(latinDigits(head[1] || head[2])),
      listLevel: null,
      text: clean(inline ? inline.before : body),
      answers: inline ? shift(inline.answers, start + head[0].length) : [],
    }
  }

  if (OPTION_HEAD.test(rest)) {
    const own = splitAnswers(rest, 1, true)
    if (own && !clean(own.before)) return { type: 'options', answers: shift(own.answers, start), listed: false, markFirst }
  }

  const inline = inlineAnswers(raw.slice(lead))
  if (inline && clean(inline.before)) {
    return { type: 'question', number: null, listLevel: null, text: clean(inline.before), answers: shift(inline.answers, lead), loose: true }
  }

  return { type: 'text', text }
}

/** An answer's text without its ✓, whether the ✓ was there, and its look. */
function readAnswer(line, answer, paragraph) {
  let text = line.text.slice(answer.from, answer.to).replace(/\t/g, ' ')
  let from = answer.from
  let marked = false
  const leading = text.match(LEADING_MARK)
  if (leading) {
    marked = CORRECT_MARKS.has(markOf(leading))
    text = text.slice(leading[0].length)
    from += leading[0].length
  }
  const trailing = text.match(TRAILING_MARK)
  if (trailing) {
    marked = marked || CORRECT_MARKS.has(markOf(trailing))
    text = text.slice(0, trailing.index)
  }
  const marks = marksBetween(line, from, from + text.length)
  if (paragraph?.shade) marks.push(`shade:${paragraph.shade}`)
  return { text: clean(text), letter: answer.letter, marked, marks }
}

/* ---------- Correct answers ---------- */

/** The one answer set apart by a look no other answer shares; -1 when there is none. */
function emphasised(options) {
  if (options.length < 2) return -1
  const counts = new Map()
  for (const option of options) for (const mark of new Set(option.marks)) counts.set(mark, (counts.get(mark) || 0) + 1)
  let pick = -1
  for (const [mark, count] of counts) {
    if (count !== 1) continue
    const index = options.findIndex((option) => option.marks.includes(mark))
    if (pick !== -1 && pick !== index) return -1
    pick = index
  }
  return pick
}

/** The answer a written answer names ("B", "ب", "2", "b) London" or its words); -1 if none. */
function answerIndex(value, options) {
  const folded = fold(value)
  const single = folded.match(new RegExp(`^[(\\[]?([${OPTION_LETTERS}])(?:\\s*[)\\].\\-–—ـ:/،].*)?$`))
  if (single) {
    const byLetter = options.findIndex((option) => option.letter && fold(option.letter) === fold(single[1]))
    if (byLetter >= 0) return byLetter
    const place = OPTION_PLACES.findIndex((letters) => letters.includes(single[1]))
    if (place >= 0 && place < options.length && options.every((option) => !option.letter)) return place
  }
  const digit = latinDigits(folded).match(/^[([]?([1-6])[)\].]?$/)
  if (digit && Number(digit[1]) <= options.length) return Number(digit[1]) - 1
  return options.findIndex((option) => fold(option.text) === folded)
}

function settleAnswer(question, key) {
  const { options } = question
  const marked = options.flatMap((option, index) => (option.marked ? [index] : []))
  if (marked.length === 1) return { correct: marked[0], sure: true }
  for (const written of [question.answer, key]) {
    if (written == null) continue
    const index = answerIndex(written, options)
    if (index >= 0) return { correct: index, sure: true }
  }
  if (marked.length === 0) {
    const index = emphasised(options)
    if (index >= 0) return { correct: index, sure: true }
  }
  return { correct: marked[0] ?? 0, sure: false }
}

/* ---------- Tables ---------- */

function cellsOf(tbl, styleNumbering) {
  const rows = []
  for (const tr of tbl.children) {
    if (!isW(tr, 'tr')) continue
    const cells = []
    for (const tc of tr.children) {
      if (!isW(tc, 'tc')) continue
      const paragraphs = Array.from(tc.children).filter((el) => isW(el, 'p')).map((p) => readParagraph(p, styleNumbering))
      const lines = paragraphs.flatMap((paragraph) => paragraph.lines.map((line) => ({ line, paragraph })))
      cells.push({
        paragraphs,
        lines: lines.filter(({ line }) => clean(line.text)),
        text: clean(lines.map(({ line }) => line.text.replace(/\t/g, ' ')).join(' ')),
        pictures: paragraphs.flatMap((paragraph) => paragraph.pictures),
      })
    }
    rows.push(cells)
  }
  return rows
}

/** A row of a question bank: [number] | question | answers... | [correct letter]. */
function bankRow(cells) {
  let list = cells
  let number = null
  if (list.length && NUMBER_CELL.test(list[0].text) && list[0].text) {
    number = Number(latinDigits(list[0].text.match(/[0-9٠-٩۰-۹]+/)[0]))
    list = list.slice(1)
  }
  list = list.slice()
  while (list.length && !list[list.length - 1].text && !list[list.length - 1].pictures.length) list.pop()
  if (list.length < 3) return null
  if (list.some((cell) => HEADER_WORDS.has(fold(cell.text)))) return { header: true }
  const [question, ...rest] = list
  if (!LETTER.test(question.text) && !question.pictures.length) return null
  let answer = null
  if (rest.length >= 3 && ANSWER_TOKEN.test(fold(rest[rest.length - 1].text))) answer = rest.pop().text
  if (rest.length < 2 || rest.some((cell) => !cell.text)) return null
  return { question, options: rest, answer, number }
}

/* ---------- The file ---------- */

/**
 * The questions of a Word file: each with its text, four answers (blank where
 * the file has fewer), the correct one and whether the file said so, and its
 * picture as a Blob. Throws docx_too_big, docx_old_format, docx_unreadable or
 * docx_no_questions.
 */
export async function readQuizDocx(file) {
  if (!file) throw new Error('docx_unreadable')
  if (file.size > DOCX_MAX_BYTES) throw new Error('docx_too_big')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) throw new Error('docx_old_format')
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('docx_unreadable')

  const files = unpack(bytes, (name) => /\.(xml|rels)$/i.test(name), PART_MAX_BYTES, PARTS_MAX_BYTES)
  const main = [...readRels(files, '').values()].find((rel) => rel.type.endsWith('/officeDocument'))?.path || 'word/document.xml'
  if (!files[main]) throw new Error('docx_unreadable')
  const doc = parseXml(strFromU8(files[main]))
  const body = Array.from(doc.documentElement.children).find((el) => isW(el, 'body'))
  if (!body) throw new Error('docx_unreadable')
  const rels = readRels(files, main)
  const partOf = (type) => [...rels.values()].find((rel) => rel.type.endsWith(`/${type}`) && !rel.external)?.path

  const all = Object.values(translations)
  const versions = new Map()
  for (const t of all) {
    if (t.docxVersionQuestions) versions.set(fold(t.docxVersionQuestions), 'questions')
    if (t.docxVersionAnswers) versions.set(fold(t.docxVersionAnswers), 'answers')
  }
  const meta = new Set([
    ...versions.keys(),
    ...all.flatMap((t) => [t.docxImageMissing, t.docxAnswerBlank].filter(Boolean).map(fold)),
  ])
  const context = { meta, numbering: readNumbering(files, partOf('numbering')), questionLevel: null }
  const styleNumbering = readStyleNumbering(files, partOf('styles'))

  const header = []
  const questions = []
  const keys = []
  let current = null
  let pending = []
  let loose = []
  let skipped = 0
  let copy = null

  const finish = () => {
    if (!current) return
    if (!current.picture && current.inherited.length) current.picture = current.inherited.shift()
    const previous = questions[questions.length - 1]
    if (current.inherited.length && previous && !previous.picture) previous.picture = current.inherited.shift()
    if (current.options.length >= 2) questions.push(current)
    else skipped += 1
    current = null
  }

  const open = (text, number, listLevel) => {
    finish()
    current = { text, number, listLevel, options: [], answer: null, picture: null, inherited: loose, optionPictures: false }
    loose = []
    pending = []
    context.questionLevel = listLevel
  }

  /** Text lines waiting since the last answers become the question their answers belong to. */
  const openFromPending = () => {
    if (!pending.length) return false
    if (!questions.length && !current) {
      const text = pending.pop()
      header.push(...pending)
      open(text, null, null)
    } else {
      open(pending.join('\n'), null, null)
    }
    return true
  }

  const addAnswers = (line, paragraph, answers, markFirst = false) => {
    answers.forEach((item, index) => {
      const option = readAnswer(line, item, paragraph)
      if (markFirst && index === 0) option.marked = true
      if (option.text) current.options.push(option)
    })
  }

  // Where a list paragraph stands in its list, counted as Word counts it: a
  // paragraph of a higher level starts the levels below it again.
  const listCounts = new Map()
  const listPlace = (numbering) => {
    if (!numbering) return null
    const level = Number(numbering.ilvl || 0)
    const counts = listCounts.get(numbering.numId) || []
    counts[level] = (counts[level] ?? -1) + 1
    counts.length = level + 1
    listCounts.set(numbering.numId, counts)
    const start = context.numbering.get(numbering.numId)?.get(String(level))?.start ?? 1
    return start - 1 + counts[level]
  }

  /** after: what the paragraph's first line was, for the lines after a line break. */
  const readLine = (line, paragraph, after = null) => {
    const item = classify(line, paragraph, context, !after)
    switch (item.type) {
      case 'empty':
        return item.type
      case 'meta':
        if (versions.has(item.folded)) copy = versions.get(item.folded)
        return item.type
      case 'key':
        keys.push(...item.pairs)
        return item.type
      case 'answer':
        if (current) current.answer = item.value
        return item.type
      case 'question':
        if (item.loose && current && current.options.length === 0) {
          current.text = [current.text, item.text].filter(Boolean).join('\n')
        } else {
          if (!questions.length && !current) header.push(...pending)
          open(item.text, item.number, item.listLevel)
        }
        if (item.answers.length) addAnswers(line, paragraph, item.answers)
        return item.type
      case 'options': {
        if (!current && item.bullet && !bulletAnswers) {
          pending.push(clean(line.text))
          return 'text'
        }
        // Text between two sets of answers is the next question when the new
        // answers start again from the first letter (a new list, or bullets,
        // which have no order), or when that text asks something.
        const first = item.answers[0]?.letter
        const startsOver = first ? FIRST_LETTERS.has(first.toLowerCase()) : Boolean(item.bullet) || paragraph.place === 0
        const asks = /[?؟]$/.test(pending[pending.length - 1] || '')
        const count = current ? current.options.length : 0
        if (!current || (pending.length && ((count && startsOver) || (count >= 2 && asks)))) {
          if (!openFromPending()) return item.type
        }
        pending = []
        addAnswers(line, paragraph, item.answers, item.markFirst)
        return item.type
      }
      default:
        if (after === 'options' && paragraph.numbering && current?.options.length) {
          // A line break inside a list item keeps the line in that answer.
          const last = current.options[current.options.length - 1]
          last.text = clean(`${last.text} ${item.text}`)
        } else if (current && current.options.length === 0) {
          current.text = [current.text, item.text].filter(Boolean).join('\n')
        } else pending.push(item.text)
        return item.type
    }
  }

  const readParagraphBlock = (paragraph) => {
    paragraph.place = listPlace(paragraph.numbering)
    let firstType = null
    for (const line of paragraph.lines) {
      const type = readLine(line, paragraph, firstType)
      if (!firstType && type !== 'empty') firstType = type
    }
    if (!paragraph.pictures.length || !current) return
    if (firstType === 'options') current.optionPictures = true
    else if (firstType === 'question' || current.options.length === 0) {
      if (!current.picture) current.picture = paragraph.pictures[0]
    } else loose.push(...paragraph.pictures)
  }

  const blocks = []
  const collect = (el) => {
    for (const child of el.children) {
      if (isW(child, 'p') || isW(child, 'tbl')) blocks.push(child)
      else if (isW(child, 'sdt') || isW(child, 'sdtContent') || isW(child, 'customXml')) collect(child)
    }
  }
  collect(body)

  // Bullets before the first question are notes in the file's header, unless
  // no line of the file is numbered as a question or lettered as an answer:
  // then the bullets are the answers.
  const bulletAnswers = !blocks.some((block) => {
    if (isW(block, 'tbl')) return cellsOf(block, styleNumbering).map(bankRow).filter((row) => row && !row.header).length >= 2
    const paragraph = readParagraph(block, styleNumbering)
    let first = true
    return paragraph.lines.some((line) => {
      const item = classify(line, paragraph, context, first)
      if (item.type !== 'empty') first = false
      return (item.type === 'question' && !item.loose) || (item.type === 'options' && !item.bullet)
    })
  })

  /** Whether the next non-empty paragraph after blocks[index] starts with answers. */
  const answersFollow = (index) => {
    for (let at = index + 1; at < blocks.length; at += 1) {
      if (!isW(blocks[at], 'p')) return false
      const paragraph = readParagraph(blocks[at], styleNumbering)
      const line = paragraph.lines.find((item) => clean(item.text))
      if (!line) {
        if (paragraph.pictures.length) return false
        continue
      }
      return classify(line, paragraph, context).type === 'options'
    }
    return false
  }

  const readTable = (tbl, index) => {
    const rows = cellsOf(tbl, styleNumbering)
    const parsed = rows.map(bankRow)
    const bank = parsed.filter((row) => row && !row.header)
    const filled = rows.filter((cells) => cells.some((cell) => cell.text || cell.pictures.length)).length
    if (bank.length >= 2 && bank.length * 2 >= filled) {
      for (const row of bank) {
        if (!questions.length && !current) header.push(...pending)
        const [first = '', ...more] = row.question.lines.map(({ line }) => clean(line.text))
        open([clean(afterQuestionHead(first)), ...more].filter(Boolean).join('\n'), row.number, null)
        current.picture = row.question.pictures[0] || null
        for (const cell of row.options) {
          const first = cell.lines[0]
          if (!first) continue
          const item = classify(first.line, first.paragraph, context)
          const answers = item.type === 'options' ? item.answers : whole(first.line)
          const option = readAnswer(first.line, answers[0], first.paragraph)
          option.text = clean([option.text, ...cell.lines.slice(1).map(({ line }) => line.text)].join(' '))
          if (option.text) current.options.push(option)
          if (cell.pictures.length) current.optionPictures = true
        }
        current.answer = row.answer
        finish()
      }
      return
    }

    // A small table straight under a question, with nothing lettered after
    // it, holds that question's answers one to a cell.
    const cells = rows.flat().filter((cell) => cell.text)
    if (current && current.options.length === 0 && cells.length >= 2 && cells.length <= 6 && !answersFollow(index)) {
      const items = cells.map((cell) => ({ cell, item: classify(cell.lines[0].line, cell.lines[0].paragraph, context) }))
      if (items.every(({ item }) => item.type === 'options' || item.type === 'text')) {
        for (const { cell, item } of items) {
          const { line, paragraph } = cell.lines[0]
          addAnswers(line, paragraph, item.type === 'options' ? item.answers : whole(line), item.markFirst)
          if (cell.pictures.length) current.optionPictures = true
        }
        return
      }
    }

    const walk = (el) => {
      for (const child of el.children) {
        if (isW(child, 'p')) readParagraphBlock(readParagraph(child, styleNumbering))
        else if (['tbl', 'tr', 'tc', 'sdt', 'sdtContent', 'customXml'].some((name) => isW(child, name))) walk(child)
      }
    }
    walk(tbl)
  }

  blocks.forEach((block, index) => {
    if (isW(block, 'tbl')) readTable(block, index)
    else readParagraphBlock(readParagraph(block, styleNumbering))
  })
  // A picture after the last question's answers can only be that question's.
  if (current && !current.picture && loose.length) current.picture = loose[0]
  finish()
  if (!questions.length) throw new Error('docx_no_questions')

  // A key such as "1-b 2-c" names questions by the numbers written in the
  // file; questions without a written number count from the first.
  questions.forEach((question, index) => {
    if (question.number == null) question.number = index + 1
  })
  const keyFor = new Map()
  for (const pair of keys) {
    const question = questions.find((item) => item.number === pair.number && !keyFor.has(item))
    if (question) keyFor.set(question, pair.letter)
  }

  const pictureParts = new Map()
  for (const question of questions) {
    const rel = question.picture && rels.get(question.picture)
    if (rel && !rel.external) pictureParts.set(question, rel.path)
  }
  const wanted = new Set(pictureParts.values())
  const media = wanted.size ? unpack(bytes, (name) => wanted.has(name), PICTURE_MAX_BYTES) : {}

  const result = questions.map((question) => {
    const { correct, sure } = settleAnswer(question, keyFor.get(question))
    const options = question.options.slice(0, MAX_OPTIONS)
    const texts = options.map((option) => cut(option.text, OPTION_MAX_CHARS))
    while (texts.length < MAX_OPTIONS) texts.push('')
    const path = pictureParts.get(question)
    const extension = path?.split('.').pop().toLowerCase()
    return {
      text: question.text,
      options: texts,
      correct: correct < MAX_OPTIONS ? correct : 0,
      answerFound: sure && correct < MAX_OPTIONS && copy !== 'questions',
      fewOptions: question.options.length < MAX_OPTIONS,
      manyOptions: question.options.length > MAX_OPTIONS,
      shortened: options.some((option, index) => option.text !== texts[index]),
      optionPictures: question.optionPictures,
      picture: path && media[path] ? new Blob([media[path]], { type: PICTURE_TYPES[extension] || 'application/octet-stream' }) : null,
      pictureMissing: Boolean(question.picture && !(path && media[path])),
    }
  })

  const lines = header.filter((line) => line && !meta.has(fold(line)))
  const stem = clean(String(file.name || '').replace(/\.docx$/i, '').replace(/_+/g, ' '))
  const generic = /^(new )?microsoft word document|^document\s*\d*$|^untitled|^doc\d*$/i.test(stem)
  const title = copy ? lines[0] || readCoreTitle(files) : (!generic && stem) || lines[0] || readCoreTitle(files)
  const description = copy ? lines[1] || '' : ''

  return {
    title: cut(clean(title), TITLE_MAX_CHARS),
    description: cut(clean(description), DESCRIPTION_MAX_CHARS),
    copy,
    skipped,
    questions: result,
  }
}

function readCoreTitle(files) {
  const data = files['docProps/core.xml']
  if (!data) return ''
  try {
    return clean(parseXml(strFromU8(data)).getElementsByTagNameNS(DC_NS, 'title')[0]?.textContent || '')
  } catch {
    return ''
  }
}
