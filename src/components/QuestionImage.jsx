import { useLocale } from '../i18n/LocaleContext'
import { useQuestionImage } from '../lib/questionImages'

/**
 * A question's picture in a box of fixed height, so the answers below never
 * move while it loads and a tap always lands where the player aimed.
 */
export default function QuestionImage({ image }) {
  const { t } = useLocale()
  const { src, state } = useQuestionImage(image)
  if (state === 'none') return null
  return (
    <figure className={`question-image ${state}`}>
      {src && <img src={src} alt={t.questionImageAlt} decoding="async" />}
    </figure>
  )
}
