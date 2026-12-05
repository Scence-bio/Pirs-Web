import { textDir } from '../utils/format'

/**
 * Text someone typed (a question, an answer, a quiz title, a nickname), set in
 * its own direction while its box keeps the page's alignment. `dir` is used
 * when the text has no letters, e.g. "-4" under an English question.
 */
export default function UserText({ text, dir }) {
  return <span dir={textDir(text) ?? dir}>{text}</span>
}
