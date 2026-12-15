import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiClient } from '../../api/client'

const limitMessage = 'Достигнут лимит бесплатных ознакомительных уроков. Чтобы открыть этот урок, отключите бесплатный доступ у одного из других уроков'
const confirmation = 'Подтверждаю, что внешние видео этого урока предназначены для публичного просмотра и доступны без приватных ключей и токенов'
const tooltip = 'В рамках одного курса можно открыть не более 3 бесплатных ознакомительных уроков. Посетители смогут просматривать их без регистрации, покупки и зачисления в Академию'

export default function FreePreviewSettings({ lesson, courseID, state, saved, preset, save, busy }) {
  const tariffs = state.tariffs || []
  const [enabled, setEnabled] = useState(Boolean(saved || preset))
  const [selected, setSelected] = useState(saved?.tariff_ids?.length ? saved.tariff_ids : tariffs.length === 1 ? [tariffs[0].id] : [])
  const [confirmed, setConfirmed] = useState(Boolean(saved?.external_confirmed))
  const [info, setInfo] = useState(false)
  const [error, setError] = useState('')
  const [validation, setValidation] = useState({ payload: '', error: '' })
  const limitReached = !saved && state.lessons.length >= state.limit
  const tariffMode = state.pricing_mode === 'tariffs'
  const urls = lesson.blocks.filter(block => block.type === 'video' && block.data.url).map(block => block.data.url)
  const external = urls.length > 0
  const payload = JSON.stringify({ urls })
  const validating = enabled && external && validation.payload !== payload
  const invalidVideo = enabled && external && !validating && validation.error
  useEffect(() => {
    if (!enabled || !external) return
    const controller = new AbortController()
    apiClient.post(`/api/academy/courses/${courseID}/free-previews/validate-videos`, payload, {
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
    }).then(() => { if (!controller.signal.aborted) setValidation({ payload, error: '' }) })
      .catch(e => { if (!controller.signal.aborted) setValidation({ payload, error: e.message }) })
    return () => controller.abort()
  }, [courseID, enabled, external, payload])
  const allowed = lesson.blocks.filter(block => ['text', 'image', 'video'].includes(block.type))
  const labels = { text: 'Текст', image: 'Изображение', video: 'Видео' }
  const dirty = enabled !== Boolean(saved) || enabled && (
    confirmed !== Boolean(saved?.external_confirmed) ||
    tariffMode && (selected.length !== saved?.tariff_ids?.length || selected.some(id => !saved?.tariff_ids?.includes(id)))
  )

  async function submit() {
    setError('')
    try {
      await save(lesson.key, enabled, selected, confirmed)
    } catch (e) {
      setError(e.message)
    }
  }

  return <section className="academy-preview-settings">
    <div className="academy-preview-label">
      <label><input type="checkbox" checked={enabled} disabled={busy || limitReached} onChange={event => setEnabled(event.target.checked)} /> Бесплатный ознакомительный урок</label>
      <span className="academy-preview-new">NEW</span>
      <button className="academy-preview-info" type="button" aria-label="Об ознакомительных уроках" aria-expanded={info} aria-describedby="academy-free-preview-help" onClick={() => setInfo(value => !value)}>ⓘ</button>
      <p className={`academy-honest-note${info ? ' is-visible' : ''}`} id="academy-free-preview-help" role="tooltip">{tooltip}</p>
    </div>
    <p>Урок будет доступен для бесплатного просмотра на странице курса</p>
    <small>Бесплатных уроков: {state.lessons.length} из {state.limit}</small>
    {limitReached && <p className="academy-honest-note">{limitMessage}</p>}
    {enabled && <>
      {tariffMode && <fieldset><legend>Тарифы, в которых доступен ознакомительный урок</legend>
        {tariffs.map(tariff => <label key={tariff.id}><input type="checkbox" disabled={busy} checked={selected.includes(tariff.id)} onChange={event => setSelected(current => event.target.checked ? [...current, tariff.id] : current.filter(id => id !== tariff.id))} /> {tariff.title}</label>)}
        {!tariffs.length && <p>Для настройки бесплатного ознакомительного урока необходимо сначала создать тарифы в разделе “Стоимость и доступ” лендинга курса. <Link to={`/profile/courses/${courseID}/edit?step=pricing`}>Стоимость и доступ</Link></p>}
      </fieldset>}
      {validating && <p role="status">Проверяем ссылки на видео…</p>}
      {invalidVideo && <p role="alert" className="course-error">{invalidVideo}</p>}
      {external && !validating && !invalidVideo && <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} /> {confirmation}</label>}
      <p>Публичные материалы после публикации</p>
      {allowed.length ? <ul>{allowed.map(block => <li key={block.key}>{labels[block.type]}{block.data.title ? ` · ${block.data.title}` : ''}</li>)}</ul> : <p>В этом уроке пока нет материалов для просмотра.</p>}
      {allowed.length < lesson.blocks.length && <p>Остальные блоки, включая вложения, тесты и задания, доступны только в Академии.</p>}
      {saved && !saved.public && <p className="academy-honest-note">Урок пока недоступен посетителям. Проверьте публикацию курса и урока, тарифы и назначение версии программы.</p>}
    </>}
    {error && <p role="alert" className="course-error">{error}</p>}
    {dirty && <button type="button" className="course-secondary" disabled={busy || enabled && (validating || Boolean(invalidVideo) || (tariffMode && !selected.length) || (external && !confirmed))} onClick={submit}>Сохранить доступ</button>}
  </section>
}
