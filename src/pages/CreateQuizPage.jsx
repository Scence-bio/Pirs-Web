import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { useLocale } from '../i18n/LocaleContext'
import { useAuth } from '../context/AuthContext'
import { useGame } from '../context/GameContext'
import { ANSWER_SHAPES, clampQuestionTime } from '../data/quizzes'
import { buildQuizFromForm } from '../data/customQuizzes'
import { findQuiz, saveUserQuiz } from '../lib/quizStore'
import { prepareImage, useQuestionImage } from '../lib/questionImages'
import { localize, textDir, toEasternDigits } from '../utils/format'
import BrandMark from '../components/BrandMark'
import LangSwitch from '../components/LangSwitch'
import MakerIcon from '../components/MakerIcon'
import ProfileMenu from '../components/ProfileMenu'

let lastUid = 0

// A room takes at most 200 questions (firestore.rules), so an upload stops there.
const MAX_QUESTIONS = 200
const DOCX_ACCEPT = '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document'
// How many question numbers a note of the upload lists before it trails off.
const NOTE_NUMBERS = 12

function emptyQuestion() {
  return {
    // Stays with the question when one above it is removed, so a picture still
    // being prepared lands on the right question.
    uid: ++lastUid,
    text: '',
    options: ['', '', '', ''],
    correct: 0,
    // Follows the quiz's time until this question's own slider moves.
    timeLimit: null,
    image: null,
  }
}

function without(map, key) {
  const next = { ...map }
  delete next[key]
  return next
}

const imageFileIn = (list) => Array.from(list || []).find((file) => file.type.startsWith('image/'))
const docxFileIn = (list) => Array.from(list || []).find((file) => /\.docx$/i.test(file.name))

function fieldText(field, locale) {
  const value = localize(field, locale)
  return typeof value === 'string' ? value : ''
}

function fieldOptions(field, locale) {
  const value = localize(field, locale)
  const list = Array.isArray(value) ? value.map((item) => String(item ?? '')) : []
  while (list.length < 4) list.push('')
  return list.slice(0, 4)
}

function ImageField({ t, image, working, failed, onFile, onRemove }) {
  const inputRef = useRef(null)
  const choose = () => inputRef.current?.click()
  const loaded = useQuestionImage(image)
  const preview = loaded.src
  const pending = working || Boolean(image && loaded.state === 'loading')
  const broken = failed || loaded.state === 'failed'

  return (
    <div className="qe-image">
      <span className="qe-image-label">{t.imageLabel}</span>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          // Cleared, so choosing the same file again still counts as a change.
          e.target.value = ''
          if (file) onFile(file)
        }}
      />
      {preview ? (
        <>
          <img className="qe-image-preview" src={preview} alt="" />
          <div className="qe-image-actions">
            <button type="button" className="linkish" onClick={choose} disabled={pending}>
              {pending ? t.imageWorking : t.imageChange}
            </button>
            <button type="button" className="linkish danger" onClick={onRemove} disabled={pending}>
              {t.imageRemove}
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="qe-image-add" onClick={choose} disabled={pending}>
          <span aria-hidden="true">+</span>
          {pending ? t.imageWorking : t.imageAdd}
        </button>
      )}
      {broken && !working && (
        <p className="qe-image-error" role="alert">
          {t.imageError}
        </p>
      )}
    </div>
  )
}

/** Fills the quiz from a Word file; a file can also be dropped on this card. */
function DocxImport({ t, locale, report, onFile, onUndo }) {
  const inputRef = useRef(null)
  const working = report?.state === 'working'
  const numbers = (list) => {
    const shown = list.slice(0, NOTE_NUMBERS).map((n) => toEasternDigits(n, locale))
    return `${shown.join(locale === 'en' ? ', ' : '، ')}${list.length > NOTE_NUMBERS ? '…' : ''}`
  }

  return (
    <section
      className="create-card docx-import"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) e.preventDefault()
      }}
      onDrop={(e) => {
        const file = docxFileIn(e.dataTransfer?.files)
        if (!file) return
        e.preventDefault()
        if (!working) onFile(file)
      }}
    >
      <div className="docx-import-head">
        <div>
          <h2>{t.docxImportTitle}</h2>
          <p className="correct-hint">{t.docxImportHint}</p>
        </div>
        <button
          type="button"
          className="docx-import-button"
          onClick={() => inputRef.current?.click()}
          disabled={working}
        >
          {working ? t.docxImportWorking : t.docxImportButton}
        </button>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={DOCX_ACCEPT}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          // Cleared, so choosing the same file again still counts as a change.
          e.target.value = ''
          if (file) onFile(file)
        }}
      />
      {report?.state === 'failed' && (
        <p className="form-error" role="alert">
          {t[report.key]}
        </p>
      )}
      {report?.state === 'done' && (
        <div className="docx-import-report" role="status">
          <p className="docx-import-added">
            {t.docxImportAdded} {toEasternDigits(report.count, locale)}
          </p>
          {report.notes.length > 0 && (
            <ul className="docx-import-notes">
              {report.notes.map((note) => (
                <li key={note.key}>
                  {t[note.key]}
                  {note.list ? ` ${numbers(note.list)}` : ''}
                  {note.count ? ` ${toEasternDigits(note.count, locale)}` : ''}
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="linkish danger" onClick={onUndo}>
            {t.docxImportUndo}
          </button>
        </div>
      )}
    </section>
  )
}

export default function CreateQuizPage() {
  const { quizId } = useParams()
  const editing = Boolean(quizId)
  const { t, locale } = useLocale()
  const { user, loading, ensureAuth } = useAuth()
  const { hostGame, prepareGame } = useGame()
  const navigate = useNavigate()
  const kept = useRef({ shared: false, createdAt: null })
  const loadedFor = useRef(null)
  const seenId = useRef(quizId || null)

  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [defaultTime, setDefaultTime] = useState(20)
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [codeOnly, setCodeOnly] = useState(false)
  const [questions, setQuestions] = useState(() => [emptyQuestion(), emptyQuestion()])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState(quizId ? 'loading' : 'ready')
  // Pictures being prepared or refused, by question uid: 'working' or 'failed'.
  const [imageState, setImageState] = useState({})
  const preparing = Object.values(imageState).includes('working')
  // The last Word upload: working, failed with a message key, or done with what it added.
  const [docxImport, setDocxImport] = useState(null)
  // Counts uploads and undos, so a stale upload stops adding pictures.
  const importRun = useRef(0)

  // The account decides whether this page may stay; with it, the clock is
  // measured while the quiz is written, so hosting it starts at once.
  useEffect(() => {
    ensureAuth().then((account) => {
      if (account) prepareGame()
    })
  }, [ensureAuth, prepareGame])

  useEffect(() => {
    if (!quizId) {
      if (seenId.current) {
        seenId.current = null
        loadedFor.current = null
        kept.current = { shared: false, createdAt: null }
        setTitle('')
        setDescription('')
        setDefaultTime(20)
        setSoundEnabled(true)
        setCodeOnly(false)
        setQuestions([emptyQuestion(), emptyQuestion()])
        setError('')
        setImageState({})
        setDocxImport(null)
        importRun.current += 1
        setDraft('ready')
      }
      return undefined
    }
    seenId.current = quizId
    if (!user) return undefined
    const key = `${user.id}:${quizId}`
    if (loadedFor.current === key) return undefined
    let live = true
    setDocxImport(null)
    importRun.current += 1
    setDraft('loading')
    findQuiz(quizId, user)
      .then((quiz) => {
        if (!live) return
        const mine = Boolean(quiz?.custom && (!quiz.ownerId || quiz.ownerId === user.id))
        if (!mine) {
          setDraft('missing')
          return
        }
        const lang = locale
        const titleText = fieldText(quiz.title, lang)
        const descText = fieldText(quiz.description, lang)
        const times = (quiz.questions || []).map((q) =>
          clampQuestionTime(q.timeLimit ?? quiz.timeLimit),
        )
        const sameTime = times.length > 0 && times.every((n) => n === times[0])
        const base = sameTime ? times[0] : clampQuestionTime(quiz.timeLimit)
        kept.current = { shared: quiz.shared === true, createdAt: quiz.createdAt || null }
        setTitle(titleText)
        setDescription(descText && descText !== titleText ? descText : '')
        setDefaultTime(base)
        setSoundEnabled(quiz.soundEnabled !== false)
        setCodeOnly(quiz.codeOnly === true)
        const next = (quiz.questions || []).map((q) => ({
          uid: ++lastUid,
          text: fieldText(q.text, lang),
          options: fieldOptions(q.options, lang),
          correct: Math.min(3, Math.max(0, Number(q.correct) || 0)),
          timeLimit: sameTime ? null : clampQuestionTime(q.timeLimit ?? quiz.timeLimit),
          image: q.image || null,
        }))
        setQuestions(next.length ? next : [emptyQuestion()])
        loadedFor.current = key
        setDraft('ready')
      })
      .catch(() => {
        if (live) setDraft('missing')
      })
    return () => {
      live = false
    }
  }, [quizId, user, locale])

  useEffect(() => {
    // A file let go beside a question, or one that is not a picture, would open in the tab and wipe the form.
    // Question cards take their pictures first; everywhere else refuses the drop.
    const guard = (e) => {
      if (e.defaultPrevented || !e.dataTransfer?.types?.includes('Files')) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'none'
    }
    window.addEventListener('dragover', guard)
    window.addEventListener('drop', guard)
    return () => {
      window.removeEventListener('dragover', guard)
      window.removeEventListener('drop', guard)
    }
  }, [])

  if (!loading && !user) {
    const next = quizId ? `/create/${quizId}` : '/create'
    return <Navigate to={`/auth?next=${encodeURIComponent(next)}`} replace />
  }

  function updateQuestion(index, patch) {
    setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, ...patch } : q)))
  }

  function updateOption(qIndex, optIndex, value) {
    setQuestions((prev) =>
      prev.map((q, i) => {
        if (i !== qIndex) return q
        const options = [...q.options]
        options[optIndex] = value
        return { ...q, options }
      }),
    )
  }

  async function attachImage(uid, file) {
    setImageState((prev) => ({ ...prev, [uid]: 'working' }))
    try {
      const image = await prepareImage(file)
      setQuestions((prev) => prev.map((q) => (q.uid === uid ? { ...q, image } : q)))
      setImageState((prev) => without(prev, uid))
      return true
    } catch (err) {
      console.warn('[image]', err.message)
      setImageState((prev) => ({ ...prev, [uid]: 'failed' }))
      return false
    }
  }

  /**
   * Adds a Word file's questions after the ones already written; untouched
   * empty questions make way. The title and description fill in only when
   * empty. Pictures are prepared one at a time once the text is in.
   */
  async function importDocx(file) {
    if (docxImport?.state === 'working') return
    const run = ++importRun.current
    setDocxImport({ state: 'working' })
    let found
    try {
      const { readQuizDocx } = await import('../lib/quizDocxImport.js')
      found = await readQuizDocx(file)
    } catch (err) {
      if (importRun.current !== run) return
      const known = {
        docx_too_big: 'docxImportTooBig',
        docx_old_format: 'docxImportOldFormat',
        docx_no_questions: 'docxImportNone',
      }
      if (!known[err?.message]) console.warn('[docx import]', err)
      setDocxImport({ state: 'failed', key: known[err?.message] || 'docxImportFailed' })
      return
    }
    if (importRun.current !== run) return

    const blank = (q) => !q.text.trim() && q.options.every((o) => !o.trim()) && !q.image && !imageState[q.uid]
    const kept = questions.filter((q) => !blank(q))
    const taken = found.questions.slice(0, Math.max(0, MAX_QUESTIONS - kept.length))
    const added = taken.map((q) => ({
      uid: ++lastUid,
      text: q.text,
      options: q.options,
      correct: q.correct,
      timeLimit: null,
      image: null,
    }))
    if (added.length) setQuestions((prev) => [...prev.filter((q) => !blank(q)), ...added])
    const newTitle = !title.trim() && found.title ? found.title : ''
    const newDescription = !description.trim() && found.description ? found.description : ''
    if (newTitle) setTitle(newTitle)
    if (newDescription) setDescription(newDescription)
    setError('')

    // Notes name questions by their place on this page.
    const at = (index) => kept.length + index + 1
    const where = (test) => taken.flatMap((q, index) => (test(q) ? [at(index)] : []))
    const notes = []
    const note = (key, list) => {
      if (!list || list.length) notes.push({ key, list })
    }
    if (taken.length < found.questions.length) note('docxImportLimit')
    if (found.copy === 'questions') note('docxImportQuestionsCopy')
    else note('docxImportNoAnswer', where((q) => !q.answerFound))
    note('docxImportNoText', where((q) => !q.text.trim()))
    note('docxImportFewOptions', where((q) => q.fewOptions))
    note('docxImportManyOptions', where((q) => q.manyOptions))
    note('docxImportShortened', where((q) => q.shortened))
    note('docxImportOptionPictures', where((q) => q.optionPictures))
    if (found.skipped) notes.push({ key: 'docxImportSkipped', count: found.skipped })
    setDocxImport({
      state: 'done',
      run,
      count: added.length,
      uids: added.map((q) => q.uid),
      title: newTitle,
      description: newDescription,
      notes,
    })

    const broken = where((q) => q.pictureMissing)
    for (const [index, q] of taken.entries()) {
      if (!q.picture) continue
      if (importRun.current !== run) return
      if (!(await attachImage(added[index].uid, q.picture))) broken.push(at(index))
    }
    if (broken.length && importRun.current === run) {
      broken.sort((a, b) => a - b)
      setDocxImport((prev) =>
        prev?.run === run ? { ...prev, notes: [...prev.notes, { key: 'docxImportPictures', list: broken }] } : prev,
      )
    }
  }

  /** Takes the last upload's questions out again, and the title and description it filled in if still unchanged. */
  function undoImport() {
    const report = docxImport
    if (report?.state !== 'done') return
    importRun.current += 1
    const ids = new Set(report.uids)
    setQuestions((prev) => {
      const rest = prev.filter((q) => !ids.has(q.uid))
      return rest.length ? rest : [emptyQuestion(), emptyQuestion()]
    })
    setImageState((prev) => Object.fromEntries(Object.entries(prev).filter(([uid]) => !ids.has(Number(uid)))))
    if (report.title) setTitle((value) => (value === report.title ? '' : value))
    if (report.description) setDescription((value) => (value === report.description ? '' : value))
    setDocxImport(null)
  }

  function removeImage(uid) {
    setQuestions((prev) => prev.map((q) => (q.uid === uid ? { ...q, image: null } : q)))
    setImageState((prev) => without(prev, uid))
  }

  function addQuestion() {
    setQuestions((prev) => [...prev, emptyQuestion()])
  }

  function removeQuestion(index) {
    setQuestions((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)))
  }

  function applyDefaultToAll() {
    setQuestions((prev) => prev.map((q) => ({ ...q, timeLimit: null })))
  }
  const ownTimes = questions.some((q) => q.timeLimit != null)

  function validate() {
    if (!title.trim()) return t.createErrTitle
    if (questions.length < 1) return t.createErrQuestions
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i]
      if (!q.text.trim()) return `${t.createErrQuestion} ${toEasternDigits(i + 1, locale)}`
      if (q.options.some((o) => !o.trim())) {
        return `${t.createErrOptions} ${toEasternDigits(i + 1, locale)}`
      }
    }
    return ''
  }

  async function persistQuiz() {
    const msg = validate()
    if (msg) {
      setError(msg)
      return null
    }
    setError('')
    const quiz = buildQuizFromForm({
      id: quizId,
      title,
      description,
      timeLimit: defaultTime,
      questions,
      soundEnabled,
      codeOnly,
      shared: kept.current.shared,
      createdAt: kept.current.createdAt,
    })
    return saveUserQuiz(user, quiz)
  }

  async function onSave(e) {
    e.preventDefault()
    setBusy(true)
    try {
      const quiz = await persistQuiz()
      if (!quiz) return
      navigate('/')
    } catch (err) {
      setError(err.message || t.errSaveFailed)
    } finally {
      setBusy(false)
    }
  }

  async function onSaveAndHost(e) {
    e.preventDefault()
    setBusy(true)
    try {
      const quiz = await persistQuiz()
      if (!quiz) return
      const pin = await hostGame(quiz.id, quiz)
      if (pin) navigate('/lobby')
      else setError(t.errHost)
    } catch (err) {
      setError(err.message || t.errSaveFailed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="create-screen">
      <header className="home-top">
        <Link to="/" className="brand-lockup">
          <BrandMark />
          <span className="brand-name">{t.brand}</span>
        </Link>
        <div className="home-header-actions">
          <LangSwitch />
          <MakerIcon />
          <ProfileMenu />
        </div>
      </header>

      <div className="create-head">
        <div>
          <h1>{editing ? t.editTitle : t.createTitle}</h1>
          <p>
            {draft === 'missing' ? t.quizMissing : editing ? t.editSubtitle : t.createSubtitle}
          </p>
        </div>
        <Link to="/" className="linkish">
          {t.backHome}
        </Link>
      </div>

      {draft === 'loading' && <p className="muted">{t.loading}</p>}

      {draft === 'ready' && (
      <form className="create-form" onSubmit={onSaveAndHost}>
        <DocxImport t={t} locale={locale} report={docxImport} onFile={importDocx} onUndo={undoImport} />

        <section className="create-card">
          <label>
            {t.quizTitle}
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t.quizTitlePlaceholder}
              dir={textDir(title)}
              maxLength={80}
            />
          </label>
          <label>
            {t.quizDesc}
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t.quizDescPlaceholder}
              dir={textDir(description)}
              maxLength={140}
            />
          </label>
          <label>
            {t.timeDefault}
            <div className="time-row">
              <input
                type="range"
                min={5}
                max={60}
                step={1}
                value={defaultTime}
                onChange={(e) => setDefaultTime(Number(e.target.value))}
              />
              <strong>
                {toEasternDigits(defaultTime, locale)} {t.seconds}
              </strong>
            </div>
          </label>
          <p className="correct-hint">{t.timeDefaultHint}</p>
          {ownTimes && (
            <button type="button" className="linkish apply-time-all" onClick={applyDefaultToAll}>
              {t.applyTimeToAll}
            </button>
          )}
          <label className="sound-toggle-label">
            <input
              type="checkbox"
              checked={soundEnabled}
              onChange={(e) => setSoundEnabled(e.target.checked)}
            />
            <span>{t.soundEnabled}</span>
          </label>
          <p className="correct-hint">{t.soundHint}</p>
          <label className="sound-toggle-label">
            <input type="checkbox" checked={codeOnly} onChange={(e) => setCodeOnly(e.target.checked)} />
            <span>{t.codeOnlySetting}</span>
          </label>
          <p className="correct-hint">{t.codeOnlyHint}</p>
        </section>

        {questions.map((q, qi) => (
          <section
            key={q.uid}
            className="create-card question-editor"
            onPaste={(e) => {
              const file = imageFileIn(e.clipboardData?.files)
              if (!file) return
              e.preventDefault()
              attachImage(q.uid, file)
            }}
            onDragOver={(e) => {
              if (e.dataTransfer?.types?.includes('Files')) e.preventDefault()
            }}
            onDrop={(e) => {
              const file = imageFileIn(e.dataTransfer?.files)
              if (!file) return
              e.preventDefault()
              attachImage(q.uid, file)
            }}
          >
            <div className="qe-top">
              <h2>
                {t.questionOf} {toEasternDigits(qi + 1, locale)}
              </h2>
              {questions.length > 1 && (
                <button type="button" className="linkish danger" onClick={() => removeQuestion(qi)}>
                  {t.removeQuestion}
                </button>
              )}
            </div>

            <label>
              {t.questionText}
              <textarea
                value={q.text}
                onChange={(e) => updateQuestion(qi, { text: e.target.value })}
                placeholder={t.questionTextPlaceholder}
                dir={textDir(q.text)}
                rows={2}
              />
            </label>

            <ImageField
              t={t}
              image={q.image}
              working={imageState[q.uid] === 'working'}
              failed={imageState[q.uid] === 'failed'}
              onFile={(file) => attachImage(q.uid, file)}
              onRemove={() => removeImage(q.uid)}
            />

            <label>
              {t.timePerQuestion}
              <div className="time-row">
                <input
                  type="range"
                  min={5}
                  max={60}
                  step={1}
                  value={clampQuestionTime(q.timeLimit ?? defaultTime)}
                  onChange={(e) =>
                    updateQuestion(qi, { timeLimit: clampQuestionTime(Number(e.target.value)) })
                  }
                />
                <strong>
                  {toEasternDigits(clampQuestionTime(q.timeLimit ?? defaultTime), locale)}{' '}
                  {t.seconds}
                </strong>
              </div>
            </label>

            <p className="correct-hint">{t.pickCorrect}</p>
            <div className="option-editors">
              {ANSWER_SHAPES.map((shape, oi) => (
                <div key={shape.id} className="option-row" style={{ '--ans': shape.color }}>
                  <button
                    type="button"
                    className={`correct-pick ${q.correct === oi ? 'active' : ''}`}
                    onClick={() => updateQuestion(qi, { correct: oi })}
                    title={t.markCorrect}
                    aria-label={t.markCorrect}
                  >
                    {shape.symbol}
                  </button>
                  <input
                    value={q.options[oi]}
                    onChange={(e) => updateOption(qi, oi, e.target.value)}
                    placeholder={`${t.option} ${toEasternDigits(oi + 1, locale)}`}
                    dir={textDir(q.options[oi]) ?? textDir(q.text)}
                    maxLength={100}
                  />
                </div>
              ))}
            </div>
          </section>
        ))}

        <button type="button" className="btn btn-add" onClick={addQuestion}>
          + {t.addQuestion}
        </button>

        {error && <p className="form-error">{error}</p>}

        <div className="create-actions">
          <button type="button" className="btn btn-join" onClick={onSave} disabled={busy || preparing}>
            {t.saveQuiz}
          </button>
          <button type="submit" className="btn btn-host" disabled={busy || preparing}>
            {t.saveAndHost}
          </button>
        </div>
      </form>
      )}
    </div>
  )
}
