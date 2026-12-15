import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { apiClient } from '../../api/client'
import usePageStyles from '../../hooks/usePageStyles'
import { useDocumentPage } from '../../hooks/useDocumentPage'
import { Inline, Rich } from '../academy/LessonRenderer'
import Icon from '../../components/Icon'
import { styles } from './shared'
import { previewAPI, previewPath, previewPricingPath, previewTracking } from './freePreviewPaths.mjs'

export function FreePreviewLinks({ lessons, search, onOpen, list = false }) {
  if (!lessons?.length) return null
  const link = (lesson, showTitle = false) => {
    const content = <><span className="course-preview-play"><Icon name="video" /></span><span>Смотреть бесплатно{showTitle && <span className="course-free-preview-title">{lesson.title}</span>}</span></>
    return onOpen
      ? <button className="course-preview-launch" type="button" onClick={() => onOpen(lesson)}>{content}</button>
      : <Link className="course-preview-launch" to={previewPath(lesson.id, search)}>{content}</Link>
  }
  if (list) return <ul className="course-free-preview-links">{lessons.map(lesson => <li key={lesson.id}>{link(lesson, true)}</li>)}</ul>
  return link(lessons[0])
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

export function usePublicPreviewLesson(id, { referral, visitRequest, overview = false } = {}) {
  const [result, setResult] = useState(null), [stats, setStats] = useState(null)
  const viewing = useRef(null)
  useEffect(() => {
    if (!id) return
    setResult(null)
    setStats(null)
    const controller = new AbortController()
    const url = `${previewAPI}/${encodeURIComponent(id)}`
    const view = crypto.randomUUID()
    const track = kind => apiClient.post(`${url}/events`, { kind, view }, { keepalive: true, redirectOnUnauthorized: false })
    apiClient.get(url, { signal: controller.signal }).then(lesson => {
      if (controller.signal.aborted) return
      const source = visitRequest?.current || (referral
        ? apiClient.post('/api/courses/referrals/visit', { slug: lesson.slug, code: referral }, { redirectOnUnauthorized: false })
        : Promise.resolve())
      const opened = source.catch(() => {}).then(() => track('open')).catch(() => {})
      viewing.current = { id, opened, track }
      setResult({ id, lesson })
      if (overview) opened.then(() => {
        if (controller.signal.aborted) return
        return apiClient.get(`${previewAPI}/overview/${encodeURIComponent(id)}`, { signal: controller.signal })
          .then(data => { if (!controller.signal.aborted) setStats({ id, data }) })
      }).catch(() => {})
    }).catch(failure => { if (!controller.signal.aborted) setResult({ id, failure }) })
    return () => {
      controller.abort()
      viewing.current = null
    }
  }, [id, referral, visitRequest, overview])

  function record(kind) {
    const current = viewing.current
    if (current?.id === id) current.opened.then(() => current.track(kind)).catch(() => {})
  }
  return { ...(result?.id === id ? result : {}), overview: stats?.id === id ? stats.data : null, record }
}

export default function CourseFreePreview() {
  const { id } = useParams()
  const { search } = useLocation()
  const referral = new URLSearchParams(search).get('ref')
  const { lesson: detail, failure, record } = usePublicPreviewLesson(id, { referral })
  const [siblings, setSiblings] = useState([])
  const slug = detail?.slug
  usePageStyles([...styles, '/static/academy.css?v=6', '/static/course-free-preview.css?v=5'])
  useDocumentPage({ title: detail ? `${detail.title} · ${detail.course_title} · FinTalent` : 'Ознакомительный урок · FinTalent' })

  useEffect(() => {
    if (!slug) return
    const controller = new AbortController()
    apiClient.get(`${previewAPI}/by-course/${encodeURIComponent(slug)}`, { signal: controller.signal }).then(setSiblings).catch(() => {})
    return () => controller.abort()
  }, [slug])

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
