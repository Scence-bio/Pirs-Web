import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  ImageRun,
  PageNumber,
  Packer,
  Paragraph,
  ShadingType,
  TextRun,
} from 'docx'
import { translations } from '../i18n/translations.js'
import { localize, textDir, toEasternDigits } from '../utils/format.js'

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const OPTION_LABELS = ['A', 'B', 'C', 'D']

// Latin text in Calibri, Kurdish and Arabic in Tahoma: both come with Windows,
// macOS and Office, and Tahoma has every Kurdish letter.
const FONT = { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: 'Calibri', cs: 'Tahoma' }

// Invisible direction marks. Around text that runs against its paragraph they
// keep its brackets and end punctuation with it, so "(enzyme)." in a Kurdish
// paragraph does not print as ".(enzyme".
const LRM = '\u200E'
const RLM = '\u200F'

// The largest picture on the page, in CSS pixels (96 to the inch), and the
// stored pixels each one gets, so printed pictures stay sharp.
const PICTURE_BOX = { width: 440, height: 300 }
const PICTURE_DENSITY = 2

function textValue(value, locale) {
  const localized = localize(value, locale)
  return typeof localized === 'string' ? localized.trim() : ''
}

function optionValues(value, locale) {
  const localized = localize(value, locale)
  return Array.isArray(localized) ? localized.map((item) => String(item ?? '').trim()) : []
}

/** Right to left by the text's own letters, as the game shows it; text without letters takes the fallback. */
function isRtl(text, fallback) {
  const dir = textDir(text)
  return dir ? dir === 'rtl' : fallback
}

/** Text set in a paragraph of the other direction, closed off by marks of its own. */
function within(text, rtl, paragraphRtl) {
  if (!text || rtl === paragraphRtl) return text
  const mark = rtl ? RLM : LRM
  return `${mark}${text}${mark}`
}

/** Runs for one piece of text; a line break typed into a question stays a line break. */
function runs(text, { rtl = false, size = 22, color = '25212A', bold = false } = {}) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line, index) => new TextRun({
      text: line,
      break: index > 0 ? 1 : undefined,
      bold,
      color,
      size,
      rightToLeft: rtl,
      font: FONT,
    }))
}

function safeFilePart(value, fallback) {
  const clean = Array.from(String(value ?? '').replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim())
    .slice(0, 90)
    .join('')
    .trim()
  return clean || fallback
}

/**
 * One question with its picture and choices. The whole block takes the
 * question's direction, so English choices under a Kurdish question start at
 * the same margin as it, and the block is kept together on one page.
 */
function questionBlock(question, index, { t, locale, includeAnswers, picture }) {
  const uiRtl = locale !== 'en'
  const text = textValue(question?.text, locale)
  const options = optionValues(question?.options, locale).slice(0, OPTION_LABELS.length)
  const rtl = isRtl(text, isRtl(options.join(' '), uiRtl))
  const correctValue = Number(question?.correct)
  const correct = Number.isInteger(correctValue) ? correctValue : -1
  const indent = { start: 360, end: 280 }
  const parts = []

  parts.push({
    shading: { type: ShadingType.CLEAR, fill: 'F5F0F6', color: 'auto' },
    indent: { start: 140, end: 140 },
    spacing: { before: index === 0 ? 0 : 280, after: 140 },
    children: [
      ...runs(`${toEasternDigits(index + 1, rtl ? 'ckb' : 'en')}. `, { rtl, size: 24, bold: true, color: '6F3474' }),
      ...runs(text, { rtl, size: 24, bold: true }),
    ],
  })

  if (picture) {
    parts.push({
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
      children: [new ImageRun({
        type: picture.type,
        data: picture.data,
        transformation: { width: picture.width, height: picture.height },
        altText: { name: t.questionImageAlt, title: t.questionImageAlt, description: text },
      })],
    })
  } else if (question?.image) {
    const noteRtl = isRtl(t.docxImageMissing, uiRtl)
    parts.push({
      indent,
      spacing: { after: 120 },
      children: runs(within(t.docxImageMissing, noteRtl, rtl), { rtl: noteRtl, size: 19, color: 'A4372E' }),
    })
  }

  options
    .map((value, original) => ({ value, original }))
    .filter((option) => option.value)
    .forEach((option, position) => {
      const isCorrect = includeAnswers && option.original === correct
      const optionRtl = isRtl(option.value, rtl)
      const color = isCorrect ? '177245' : '302B34'
      parts.push({
        indent,
        spacing: { after: 70 },
        children: [
          // The mark after the letter keeps "A." at the start of the line when the choice runs the other way.
          ...runs(`${OPTION_LABELS[position]}.${rtl ? RLM : LRM} `, {
            rtl,
            size: 21,
            bold: true,
            color: isCorrect ? color : '6C6570',
          }),
          ...runs(within(option.value, optionRtl, rtl), { rtl: optionRtl, size: 21, bold: isCorrect, color }),
          ...(isCorrect ? runs(' ✓', { rtl, size: 21, bold: true, color }) : []),
        ],
      })
    })

  if (!includeAnswers) {
    const blankRtl = isRtl(t.docxAnswerBlank, uiRtl)
    parts.push({
      indent,
      spacing: { before: 60, after: 120 },
      children: runs(within(t.docxAnswerBlank, blankRtl, rtl), { rtl: blankRtl, size: 18, color: '77717A' }),
    })
  }

  return parts.map((part, position) => new Paragraph({
    ...part,
    bidirectional: rtl,
    keepLines: true,
    keepNext: position < parts.length - 1,
  }))
}

/**
 * A print-ready Word document of a quiz in the page's language; with answers
 * it is the teacher's copy. Start-aligned paragraphs carry no alignment of
 * their own: Word, LibreOffice and Apple's viewers then all set them from the
 * paragraph's direction.
 */
export function buildQuizDocument(quiz, locale = 'ckb', includeAnswers = false, pictures = []) {
  if (!quiz || !Array.isArray(quiz.questions) || quiz.questions.length === 0) {
    throw new Error('This quiz has no questions to export.')
  }

  const t = translations[locale] || translations.ckb
  const uiRtl = locale !== 'en'
  const title = textValue(quiz.title, locale) || t.brand
  const titleRtl = isRtl(title, uiRtl)
  const description = textValue(quiz.description, locale)
  const version = includeAnswers ? t.docxVersionAnswers : t.docxVersionQuestions
  const muted = { size: 16, color: '8A818D' }

  const heading = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      bidirectional: titleRtl,
      keepNext: true,
      spacing: { after: 100 },
      children: runs(title, { rtl: titleRtl, size: 36, bold: true, color: '351A37' }),
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      bidirectional: uiRtl,
      keepNext: true,
      spacing: { after: 100 },
      children: runs(version, { rtl: uiRtl, size: 20, bold: true, color: '78536F' }),
    }),
  ]
  if (description && description !== title) {
    const descriptionRtl = isRtl(description, uiRtl)
    heading.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      bidirectional: descriptionRtl,
      keepNext: true,
      spacing: { after: 100 },
      children: runs(description, { rtl: descriptionRtl, size: 20, color: '625B66' }),
    }))
  }
  heading.push(new Paragraph({
    border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: 'DCD4DF', space: 6 } },
    spacing: { after: 280 },
    children: [],
  }))

  // The page number is a field inside a run; set straight into the paragraph
  // it becomes bare text that Word reports as unreadable content.
  const footer = new Footer({
    children: [new Paragraph({
      alignment: AlignmentType.CENTER,
      bidirectional: uiRtl,
      children: [
        ...runs(`${t.brand} — `, { rtl: uiRtl, ...muted }),
        new TextRun({ children: [PageNumber.CURRENT], rightToLeft: uiRtl, font: FONT, ...muted }),
      ],
    })],
  })

  return new Document({
    creator: 'Pirs',
    lastModifiedBy: 'Pirs',
    title,
    subject: version,
    description: 'Quiz questions exported from Pirs.',
    styles: {
      default: {
        document: {
          run: { font: FONT, size: 22, color: '25212A' },
          paragraph: { spacing: { line: 300 } },
        },
      },
    },
    sections: [{
      properties: {
        page: {
          size: { width: 11906, height: 16838 },
          margin: { top: 1134, right: 1134, bottom: 1134, left: 1134, footer: 567 },
        },
      },
      footers: { default: footer },
      children: [
        ...heading,
        ...quiz.questions.flatMap((question, index) => questionBlock(question, index, {
          t,
          locale,
          includeAnswers,
          picture: pictures[index],
        })),
      ],
    }],
  })
}

/** A question's picture as a JPEG on white, sized for the page; null when it cannot be loaded. */
async function pictureFor(ref) {
  if (!ref) return null
  try {
    const { loadImage } = await import('./questionImages.js')
    const source = await loadImage(ref)
    if (!source) return null
    const image = new Image()
    image.src = source
    await image.decode()
    const { naturalWidth, naturalHeight } = image
    if (!naturalWidth || !naturalHeight) return null
    const fit = Math.min(1, PICTURE_BOX.width / naturalWidth, PICTURE_BOX.height / naturalHeight)
    const width = Math.max(1, Math.round(naturalWidth * fit))
    const height = Math.max(1, Math.round(naturalHeight * fit))
    const density = Math.min(PICTURE_DENSITY, naturalWidth / width)
    const canvas = window.document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * density))
    canvas.height = Math.max(1, Math.round(height * density))
    const context = canvas.getContext('2d')
    if (!context) return null
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
    if (!blob) return null
    return { type: 'jpg', data: new Uint8Array(await blob.arrayBuffer()), width, height }
  } catch (error) {
    console.warn('[docx image]', error)
    return null
  }
}

/** Builds the quiz's Word file in the browser and saves it; returns the file name. */
export async function downloadQuizDocx(quiz, locale = 'ckb', includeAnswers = false) {
  const t = translations[locale] || translations.ckb
  const pictures = await Promise.all((quiz.questions || []).map((question) => pictureFor(question?.image)))
  const blob = await Packer.toBlob(buildQuizDocument(quiz, locale, includeAnswers, pictures))
  const title = safeFilePart(textValue(quiz.title, locale), 'Pirs')
  const suffix = safeFilePart(includeAnswers ? t.docxFileAnswers : t.docxFileQuestions, 'quiz')
  const filename = `${title} - ${suffix}.docx`
  const url = URL.createObjectURL(new Blob([blob], { type: DOCX_MIME }))
  const link = window.document.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  window.document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
  return filename
}
