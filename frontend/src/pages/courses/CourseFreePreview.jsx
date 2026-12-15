import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { apiClient } from '../../api/client'
import usePageStyles from '../../hooks/usePageStyles'
import { useDocumentPage } from '../../hooks/useDocumentPage'
import { Inline, Rich } from '../academy/LessonRenderer'
import { styles } from './shared'
import { previewAPI, previewPath, previewPricingPath, previewTracking } from './freePreviewPaths.mjs'

export function FreePreviewLinks({ lessons, search, onOpen, list = false }) {
  if (!lessons?.length) return null
  const action = (lesson, content, className) => onOpen
    ? <button className={className} type="button" onClick={() => onOpen(lesson)}>{content}</button>
    : <Link className={className} to={previewPath(lesson.id, search)}>{content}</Link>
  const link = (lesson, showTitle = false) => action(lesson, <><span aria-hidden="true">▶</span> Смотреть бесплатно{showTitle && <span className="course-free-preview-title">{lesson.title}</span>}</>, 'course-secondary')
  if (list) return <ul className="course-free-preview-links">{lessons.map(lesson => <li key={lesson.id}>{link(lesson, true)}</li>)}</ul>
  if (lessons.length === 1) return link(lessons[0])
  return <details className="course-free-preview-picker"><summary className="course-secondary"><span aria-hidden="true">▶</span> Смотреть бесплатно</summary><ul className="course-free-preview-links">{lessons.map(lesson => <li key={lesson.id}>{action(lesson, lesson.title, onOpen ? 'course-secondary' : undefined)}</li>)}</ul></details>
}

export function FreePreviewMaterials({ materials, onPlaying }) {
  if (!materials.length) return <p>В этом уроке пока нет материалов для просмотра.</p>
  return materials.map((material, index) => {
    if (material.type === 'text') return <section key={index}>{material.rich?.length ? <Rich blocks={material.rich} /> : <p><Inline html={material.text} /></p>}</section>
    return <figure className="course-free-preview-media" key={index}>
      {material.type === 'image' ? <img src={material.url} alt={material.caption || ''} loading="lazy" />
        : material.type === 'embed' ? <iframe src={material.url} title="Видео урока" loading="lazy" allow="fullscreen; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
          : <video src={material.url} controls playsInline preload="metadata" onPlaying={onPlaying} />}
      {material.caption && <figcaption>{material.caption}</figcaption>}
    </figure>
  })
}

export default function CourseFreePreview() {
  const { id } = useParams()
  const { search } = useLocation()
  const [detail, setDetail] = useState(null), [siblings, setSiblings] = useState([]), [failure, setFailure] = useState(null)
  const eventID = useRef(''), openedEvent = useRef(Promise.resolve())
  const referral = new URLSearchParams(search).get('ref')
  usePageStyles([...styles, '/static/academy.css?v=6', '/static/course-free-preview.css?v=1'])
  useDocumentPage({ title: detail ? `${detail.title} · ${detail.course_title} · FinTalent` : 'Ознакомительный урок · FinTalent' })

  useEffect(() => {
    const controller = new AbortController()
    setDetail(null)
    setSiblings([])
    setFailure(null)
    eventID.current = crypto.randomUUID()
    const view = eventID.current
    apiClient.get(`${previewAPI}/${encodeURIComponent(id)}`, { signal: controller.signal }).then(lesson => {
      if (controller.signal.aborted) return
      setDetail(lesson)
      apiClient.get(`${previewAPI}/by-course/${encodeURIComponent(lesson.slug)}`, { signal: controller.signal }).then(setSiblings).catch(() => {})
      const source = referral ? apiClient.post('/api/courses/referrals/visit', { slug: lesson.slug, code: referral }, { redirectOnUnauthorized: false }) : Promise.resolve()
      openedEvent.current = source.catch(() => {}).then(() => track('open', view)).catch(() => {})
    }).catch(error => { if (!controller.signal.aborted) setFailure(error) })
    function track(kind, view) {
      return apiClient.post(`${previewAPI}/${encodeURIComponent(id)}/events`, { kind, view }, { keepalive: true, redirectOnUnauthorized: false })
    }
    return () => controller.abort()
  }, [id, referral])

  function record(kind) {
    const view = eventID.current
    openedEvent.current.then(() => apiClient.post(`${previewAPI}/${encodeURIComponent(id)}/events`, { kind, view }, { keepalive: true, redirectOnUnauthorized: false })).catch(() => {})
  }

  if (!detail) {
    const slug = failure?.payload?.slug
    return <main className="course-page course-free-preview-page">
      {failure ? <><h1>{failure.status === 404 ? 'Этот ознакомительный урок больше недоступен' : 'Не удалось открыть урок'}</h1>{slug && <Link className="course-secondary" to={`/courses/${encodeURIComponent(slug)}${previewTracking(search)}`}>Перейти на страницу курса</Link>}</> : <p role="status">Загружаем урок…</p>}
    </main>
  }
  const coursePath = `/courses/${encodeURIComponent(detail.slug)}${previewTracking(search)}`
  return <main className="course-page course-free-preview-page course-free-preview-view">
    <article className="course-page course-free-preview-body academy-lesson-renderer" tabIndex={0} aria-label="Материалы урока">
      <Link to={coursePath}>← На страницу курса</Link>
      <header>
        <p>{detail.course_title}</p>
        <small>Бесплатный ознакомительный урок</small>
        <h1>{detail.title}</h1>
        {detail.description && <p>{detail.description}</p>}
      </header>
      <FreePreviewMaterials materials={detail.materials} onPlaying={() => record('play')} />
      {siblings.length > 1 && <nav aria-label="Бесплатные уроки"><h2>Другие бесплатные уроки</h2><FreePreviewLinks lessons={siblings.filter(lesson => lesson.id !== id)} search={search} list /></nav>}
    </article>
    <footer className="course-free-preview-cta"><p>Выберите подходящий тариф и продолжите обучение</p><Link className="course-primary" to={previewPricingPath(detail.slug, search)} onClick={() => record('cta')}>Оставить заявку</Link></footer>
  </main>
}
