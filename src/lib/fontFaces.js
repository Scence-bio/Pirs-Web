import kufiRanges from '@fontsource-variable/noto-kufi-arabic/unicode.json'
import vazirmatnRanges from '@fontsource-variable/vazirmatn/unicode.json'
import geistRanges from '@fontsource-variable/geist/unicode.json'
import schibstedRanges from '@fontsource-variable/schibsted-grotesk/unicode.json'
import kufiCore from '../assets/fonts/noto-kufi-arabic-core-wght.woff2?url'
import kufiArabic from '@fontsource-variable/noto-kufi-arabic/files/noto-kufi-arabic-arabic-wght-normal.woff2?url'
import kufiMath from '@fontsource-variable/noto-kufi-arabic/files/noto-kufi-arabic-math-wght-normal.woff2?url'
import kufiSymbols from '@fontsource-variable/noto-kufi-arabic/files/noto-kufi-arabic-symbols-wght-normal.woff2?url'
import kufiLatinExt from '@fontsource-variable/noto-kufi-arabic/files/noto-kufi-arabic-latin-ext-wght-normal.woff2?url'
import kufiLatin from '@fontsource-variable/noto-kufi-arabic/files/noto-kufi-arabic-latin-wght-normal.woff2?url'
import vazirmatnArabic from '@fontsource-variable/vazirmatn/files/vazirmatn-arabic-wght-normal.woff2?url'
import vazirmatnLatinExt from '@fontsource-variable/vazirmatn/files/vazirmatn-latin-ext-wght-normal.woff2?url'
import vazirmatnLatin from '@fontsource-variable/vazirmatn/files/vazirmatn-latin-wght-normal.woff2?url'
import geistCyrillicExt from '@fontsource-variable/geist/files/geist-cyrillic-ext-wght-normal.woff2?url'
import geistCyrillic from '@fontsource-variable/geist/files/geist-cyrillic-wght-normal.woff2?url'
import geistVietnamese from '@fontsource-variable/geist/files/geist-vietnamese-wght-normal.woff2?url'
import geistLatinExt from '@fontsource-variable/geist/files/geist-latin-ext-wght-normal.woff2?url'
import geistLatin from '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url'
import schibstedLatinExt from '@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-ext-wght-normal.woff2?url'
import schibstedLatin from '@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2?url'

/**
 * Every face of the four families, as the @fontsource style sheets declare
 * them, plus the trimmed Noto Kufi Arabic for headings.
 */

// The trimmed Kufi holds the letters Kurdish, Arabic and Persian are typed in.
// Keep in step with UNICODES in scripts/subset-fonts.py, which writes the file.
export const KUFI_CORE_RANGE = 'U+0600-06FF,U+200C-200F,U+2010-2011'
const KUFI_CORE_PARTS = new Set(['U+0600-06FF', 'U+200C-200E', 'U+2010-2011'])
// The full Arabic file stays behind it for presentation forms and rarer scripts.
const kufiArabicRest = kufiRanges.arabic
  .split(',')
  .filter((part) => !KUFI_CORE_PARTS.has(part))
  .join(',')

const KUFI = 'Noto Kufi Arabic Variable'
const VAZIRMATN = 'Vazirmatn Variable'
const GEIST = 'Geist Variable'
const SCHIBSTED = 'Schibsted Grotesk Variable'

const face = (family, src, unicodeRange, { weight = '100 900', script = null } = {}) => ({
  family,
  src,
  unicodeRange,
  weight,
  script,
})

/**
 * In style-sheet order: where two faces of a family cover the same character,
 * the later one is used. `script` marks the faces a language needs on every
 * screen (arabic for Kurdish and Arabic, latin for English).
 */
export const FACES = [
  face(VAZIRMATN, vazirmatnArabic, vazirmatnRanges.arabic, { script: 'arabic' }),
  face(VAZIRMATN, vazirmatnLatinExt, vazirmatnRanges['latin-ext']),
  face(VAZIRMATN, vazirmatnLatin, vazirmatnRanges.latin),
  face(KUFI, kufiArabic, kufiArabicRest),
  face(KUFI, kufiCore, KUFI_CORE_RANGE, { script: 'arabic' }),
  face(KUFI, kufiMath, kufiRanges.math),
  face(KUFI, kufiSymbols, kufiRanges.symbols),
  face(KUFI, kufiLatinExt, kufiRanges['latin-ext']),
  face(KUFI, kufiLatin, kufiRanges.latin),
  face(GEIST, geistCyrillicExt, geistRanges['cyrillic-ext']),
  face(GEIST, geistCyrillic, geistRanges.cyrillic),
  face(GEIST, geistVietnamese, geistRanges.vietnamese),
  face(GEIST, geistLatinExt, geistRanges['latin-ext']),
  face(GEIST, geistLatin, geistRanges.latin, { script: 'latin' }),
  face(SCHIBSTED, schibstedLatinExt, schibstedRanges['latin-ext'], { weight: '400 900' }),
  face(SCHIBSTED, schibstedLatin, schibstedRanges.latin, { weight: '400 900', script: 'latin' }),
]
