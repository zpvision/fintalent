import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { courseAPI } from '../../api/courses'
import { apiClient } from '../../api/client'
import PublicLayout from '../../layouts/PublicLayout'
import { useAuth } from '../../context/AuthContext'
import CourseTariffs, { hasTariffs, initialTariff } from './CourseTariffs'
import CourseHero from './CourseHero'
import CoursePreviewDialog from './CoursePreviewDialog'
import { FreePreviewLinks } from './CourseFreePreview.jsx'
import { previewAPI, previewPricingPath, previewTariffLabel } from './freePreviewPaths.mjs'
import Icon from '../../components/Icon'
import CourseProgram from './CourseProgram'
import CourseOutcomes from './CourseOutcomes'
import CourseInterestModal from './CourseInterestModal'
import CourseContactModal from './CourseContactModal'
import usePageStyles from '../../hooks/usePageStyles'
import { useDocumentPage } from '../../hooks/useDocumentPage'
import { Avatar, Benefits, CourseBonuses, courseFeatureItems, date, money, statuses, styles } from './shared'

function Purchase({ course, notify, selected, onSelect, onInterest, interestBusy, freeLessons, search, onOpenFreeLesson }) {
  const [favorite, setFavorite] = useState(false), [busy, setBusy] = useState(false)
  useEffect(() => { if (course.status === 'published') apiClient.get(`/api/courses/favorites/${course.id}`, { redirectOnUnauthorized: false }).then(v => setFavorite(v.favorite)).catch(() => {}) }, [course.id])
  async function toggle() { setBusy(true); try { const v = await apiClient.post(`/api/courses/favorites/${course.id}`, { favorite: !favorite }); setFavorite(v.favorite) } catch (e) { notify(e.message) } finally { setBusy(false) } }

  function renderTariffPreview(tariff) {
    const lessons = freeLessons.filter(lesson => lesson.tariff_ids.includes(tariff.id))
    return lessons.length ? <div className="course-free-preview-tariff"><small>{previewTariffLabel(lessons.length)}</small><FreePreviewLinks lessons={lessons} search={search} onOpen={onOpenFreeLesson} /></div> : null
  }
  return <aside className="course-purchase-column"><section className="course-purchase" id="course-pricing" tabIndex={-1}><div className="course-purchase-label"><Icon name="book" /><span>Ваш следующий шаг в профессии</span></div>{hasTariffs(course) ? <CourseTariffs course={course} selected={selected} onSelect={onSelect} renderPreview={renderTariffPreview} /> : <div className="course-price"><strong>{money(course.price)}</strong>{course.old_price > course.price && <><del>{money(course.old_price)}</del><span>−{Math.round((1 - course.price / course.old_price) * 100)}%</span></>}</div>}<button className="course-primary" onClick={onInterest} disabled={interestBusy || (hasTariffs(course) && selected < 0)}>{hasTariffs(course) && selected >= 0 ? `Оставить заявку · ${money(course.tariffs[selected]?.price)}` : 'Оставить заявку'}</button><div className="course-cart-row"><button className={`course-secondary ${favorite ? 'is-favorite' : ''}`} aria-label={favorite ? 'Убрать из избранного' : 'Добавить в избранное'} aria-pressed={favorite} disabled={busy || course.status !== 'published'} onClick={toggle}><Icon name="heart" /></button></div><small className="course-payment-note">Автор свяжется с вами и поможет с оплатой</small><ul className="course-perks"><li><Icon name="check" />Доступ после подтверждения оплаты автором</li><li><Icon name="clock" />Доступ на {course.access_months} мес.</li>{courseFeatureItems(course).filter(f => f.key !== 'corporate').map(f => <li key={f.id}><Icon name="check" />{f.name}</li>)}</ul><CourseBonuses course={course} />{course.corporate && <div className="course-corporate"><Icon name="users" /><h3>Корпоративное обучение</h3><p>Обучайте команду и получите специальные условия</p><button className="course-secondary" onClick={() => notify('Приём заявок на корпоративное обучение пока не открыт. Информация об авторе доступна в разделе «Преподаватель».')}>Запросить условия</button></div>}</section></aside>
}

export default function CourseView({ preview = false, admin = false }) {
  const { user, loading: authLoading } = useAuth()
  const [freeLessons, setFreeLessons] = useState([])
  const [previewLesson, setPreviewLesson] = useState(null)
  const [interestSuccess, setInterestSuccess] = useState(false)
  const [interestReturnTo, setInterestReturnTo] = useState(null)
  const [contactOpen,setContactOpen]=useState(false),[contactError,setContactError]=useState('')
  const closeInterest = useCallback(() => setInterestSuccess(false), [])
  const location = useLocation()
  const query = new URLSearchParams(location.search)
  const referralCode = query.get('ref'), chooseTariff = query.get('from_preview') === '1'
  const previewTariffId = query.get('preview_tariff')
  const [selectedTariff, setSelectedTariff] = useState(chooseTariff ? -1 : 0), [interestBusy, setInterestBusy] = useState(false), visitRequest = useRef(Promise.resolve(true))
  const { id, slug } = useParams(), [course, setCourse] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [active, setActive] = useState('about')
  usePageStyles([...styles, '/static/course-program-view.css?v=1', '/static/course-view-theme.css?v=1', '/static/vacancy-publish-success.css?v=1', '/static/course-interest-success.css?v=1', '/static/course-contact.css?v=1', '/static/course-free-preview.css?v=5', '/static/academy.css?v=6'])
  useDocumentPage({ title: `${course?.title || 'Курс'} — FinTalent` })
  useEffect(() => {
    setInterestSuccess(false); setContactOpen(false); setContactError('')
    visitRequest.current = Promise.resolve(true)
    if (!preview && !admin && course?.slug === slug && referralCode) visitRequest.current = apiClient.post('/api/courses/referrals/visit', { slug: course.slug, code: referralCode }, { redirectOnUnauthorized: false }).then(() => true).catch(() => false)
  }, [course?.id, slug, referralCode, preview, admin])
  useEffect(() => { let alive = true; setCourse(null); setError(''); (admin ? apiClient.get(`/api/admin/courses/${id}`) : preview ? courseAPI.get(id) : courseAPI.public(slug)).then(c => { if (alive) setCourse(c) }).catch(e => { if (alive) setError(e.message) }); return () => { alive = false } }, [id, slug, preview, admin])
  useEffect(() => {
    if (!course) return
    const restored = course.tariffs?.findIndex(tariff => String(tariff.id) === previewTariffId) ?? -1
    setSelectedTariff(chooseTariff ? restored : initialTariff(course))
  }, [course, chooseTariff, previewTariffId])
  useEffect(() => {
    setFreeLessons([])
    setPreviewLesson(null)
    if (admin || !(preview ? id : slug)) return
    const controller = new AbortController()
    const url = preview
      ? `/api/academy/courses/${encodeURIComponent(id)}/free-previews/landing`
      : `${previewAPI}/by-course/${encodeURIComponent(slug)}`
    apiClient.get(url, { signal: controller.signal }).then(lessons => { if (!controller.signal.aborted) setFreeLessons(lessons) }).catch(() => {})
    return () => controller.abort()
  }, [id, slug, preview, admin])
  useEffect(() => {
    if (course && location.hash === '#course-pricing') document.getElementById('course-pricing')?.scrollIntoView()
  }, [course, location.hash])
  function beginInterest() {
    openInterest(selectedTariff)
  }
  function applyFromPreview(tariffIndex) {
    setPreviewLesson(null)
    if (hasTariffs(course)) setSelectedTariff(tariffIndex)
    openInterest(tariffIndex, previewPricingPath(course.slug, location.search, hasTariffs(course) ? course.tariffs[tariffIndex]?.id : undefined))
  }
  function openInterest(tariffIndex, returnTo) {
    if (interestBusy || authLoading) return
    if (hasTariffs(course) && tariffIndex < 0) {
      document.getElementById('course-pricing')?.scrollIntoView()
      return
    }
    if (preview || admin) {setNotice('В предпросмотре заявка не отправляется.');return}
    setInterestReturnTo(returnTo)
    if (!user) {setInterestSuccess('auth');return}
    setContactError('');setContactOpen(true)
  }
  async function expressInterest(contacts) {
    if (interestBusy || authLoading) return
    if (preview || admin) { setNotice('В предпросмотре выбор курса не учитывается.'); return }
    if (!user) { setInterestSuccess('auth'); return }
    setInterestBusy(true);setContactError('')
    try {
      if (!(await visitRequest.current) && referralCode) await apiClient.post('/api/courses/referrals/visit', { slug: course.slug, code: referralCode }, { redirectOnUnauthorized: false })
      await apiClient.post('/api/courses/interest', { slug: course.slug, tariff_id: hasTariffs(course) ? course.tariffs[selectedTariff]?.id : 0, ...contacts }, { redirectOnUnauthorized: false })
      setNotice(''); setContactOpen(false); setInterestSuccess(true)
    } catch(e) { if (e.status === 401) {setContactOpen(false);setInterestSuccess('auth')} else setContactError(e.message) } finally { setInterestBusy(false) }
  }
  if (!course) return <PublicLayout><main className="course-page"><p role={error ? 'alert' : 'status'}>{error || 'Загружаем курс…'}</p><Link to={preview ? '/profile/courses' : '/courses'}>← К курсам</Link></main></PublicLayout>
  const reviews = course.reviews || [], rating = reviews.length ? reviews.reduce((n, r) => n + r.rating, 0) / reviews.length : 0
  return <PublicLayout><main className="course-page course-public">{(preview || admin) && <div className="course-preview-banner"><div><b>Предпросмотр курса</b><span>Так будет выглядеть ваша страница. Курс со статусом «{statuses[course.status]}» виден публично только после публикации.</span></div><Link className="course-secondary" to={admin ? '/admin/courses' : `/profile/courses/${course.id}/edit`}>{admin ? 'К модерации' : 'Продолжить редактирование'}</Link></div>}<nav className="course-breadcrumbs" aria-label="Хлебные крошки"><Link to="/courses">Курсы</Link><span>›</span><Link to={`/courses?category=${encodeURIComponent(course.category || '')}`}>{course.category || 'Категория'}</Link><span>›</span><span>{course.title || 'Новый курс'}</span></nav><div className="course-public-grid"><div className="course-main-column"><CourseHero course={course} selectedTariff={selectedTariff < 0 ? undefined : selectedTariff} freePreview={<FreePreviewLinks lessons={freeLessons} search={location.search} onOpen={setPreviewLesson} />} /><div className="course-content"><nav className="course-tabs" aria-label="Разделы курса">{[['about', 'О курсе'], ['program', 'Программа'], ...(course.learning_outcomes?.some(s => s.trim()) ? [['outcomes', 'Результаты']] : []), ['teacher', 'Преподаватель'], ['reviews', 'Отзывы'], ['faq', 'Частые вопросы']].map(([key, label]) => <a key={key} href={`#${key}`} className={active === key ? 'active' : ''} onClick={() => setActive(key)}>{label}</a>)}</nav><section id="about"><h2>Что вы получите на курсе</h2>{course.benefits.length ? <Benefits items={course.benefits} /> : <p className="course-muted">Автор пока не добавил преимущества курса.</p>}</section><CourseProgram modules={course.modules} freePreview={freeLessons.length > 0 && <div className="course-free-preview-program"><h3>Бесплатные уроки</h3><FreePreviewLinks lessons={freeLessons} search={location.search} onOpen={setPreviewLesson} list /></div>} /><CourseOutcomes items={course.learning_outcomes} /><section id="teacher"><h2>Преподаватель</h2>{course.instructors.map(person => <article className="course-teacher" key={person.id}><Avatar person={person} /><div><h3>{person.name}</h3>{person.headline && <strong>{person.headline}</strong>}{person.description && <p>{person.description}</p>}{person.profile_id && <Link to={`/profiles/view/${person.profile_id}`}>Посмотреть профиль →</Link>}</div></article>)}</section><section id="reviews"><h2>Отзывы учеников</h2>{reviews.length > 0 && <div className="course-review-summary"><div><strong>{rating.toFixed(1)}</strong><span className="course-star">{rating ? '★'.repeat(Math.round(rating)) : '☆☆☆☆☆'}</span><small>{reviews.length} отзывов</small></div><div className="course-rating-bars">{[5, 4, 3, 2, 1].map(n => { const count = reviews.filter(r => r.rating === n).length; return <div key={n}><span>{n} <i>★</i></span><meter min="0" max={reviews.length || 1} value={count} aria-label={`${n} звёзд: ${count} отзывов`} /><small>{count}</small></div> })}</div></div>}{reviews.length ? <div className="course-review-cards">{reviews.map(r => <article key={r.id}><div className="course-author-line"><Avatar person={r} /><div><b>{r.name}</b><small>{date(r.created_at)}</small></div></div><span className="course-star">{'★'.repeat(r.rating)}</span><p>{r.body}</p></article>)}</div> : <div className="course-reviews-empty"><Icon name="message" /><h3>Отзывы ещё впереди</h3><p>Здесь появятся впечатления участников курса.</p></div>}</section><section id="faq"><h2>Частые вопросы</h2>{course.faq.map(q => <details className="course-faq" key={q.id}><summary>{q.question}<span className="course-chevron">⌄</span></summary><p>{q.answer}</p></details>)}{!course.faq.length && <p className="course-muted">Автор пока не добавил ответы на частые вопросы.</p>}</section></div></div><div className="course-side-column"><Purchase course={course} notify={setNotice} onInterest={beginInterest} interestBusy={interestBusy || authLoading} selected={selectedTariff} onSelect={setSelectedTariff} freeLessons={freeLessons} search={location.search} onOpenFreeLesson={setPreviewLesson} /></div></div>{notice && <div className="course-notification" role="status"><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Закрыть уведомление">×</button></div>}<div className="course-mobile-cta">{(!hasTariffs(course) || selectedTariff >= 0) && <strong>{money(hasTariffs(course) ? course.tariffs[selectedTariff]?.price : course.price)}</strong>}<button className="course-primary" onClick={beginInterest} disabled={interestBusy || authLoading}>{hasTariffs(course) && selectedTariff < 0 ? 'Выбрать тариф' : 'Выбрать курс'}</button></div></main>
    {previewLesson && <CoursePreviewDialog course={course} lessons={freeLessons} initialLesson={previewLesson} author={preview}
      visitRequest={visitRequest} busy={interestBusy || authLoading} onApply={applyFromPreview} close={() => setPreviewLesson(null)} />}
    {contactOpen && user && <CourseContactModal user={user} course={course} tariff={hasTariffs(course) ? course.tariffs[selectedTariff] : null} busy={interestBusy} error={contactError} onClose={()=>!interestBusy && setContactOpen(false)} onSubmit={expressInterest} />}{interestSuccess && <CourseInterestModal course={course} requiresLogin={interestSuccess === 'auth'} returnTo={interestReturnTo} onClose={closeInterest} />}</PublicLayout>
}
