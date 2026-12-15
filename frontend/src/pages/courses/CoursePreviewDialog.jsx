import { useEffect, useId, useRef, useState } from 'react'
import AcademyDialog from '../academy/AcademyDialog'
import Icon from '../../components/Icon'
import CourseTariffs, { hasTariffs } from './CourseTariffs'
import { FreePreviewMaterials, usePublicPreviewLesson } from './CourseFreePreview'
import { money } from './shared'

const number = new Intl.NumberFormat('ru-RU')
const plural = new Intl.PluralRules('ru')
const moduleLabels = { one: 'модуль', few: 'модуля', many: 'модулей' }
const lessonLabels = { one: 'урок', few: 'урока', many: 'уроков' }

export default function CoursePreviewDialog({ course, lessons, initialLesson, author, visitRequest, busy, onApply, close }) {
  const [active, setActive] = useState(initialLesson.id)
  const [selectedTariff, setSelectedTariff] = useState(-1)
  const lessonsHeading = useId()
  const layout = useRef(null)
  const article = useRef(null)
  const offer = useRef(null)
  const publicLesson = usePublicPreviewLesson(author ? null : active, { visitRequest, overview: true })
  const detail = author ? lessons.find(lesson => lesson.id === active) : publicLesson.lesson
  const overview = author ? detail?.overview : publicLesson.overview
  const tariffMode = hasTariffs(course)
  const price = tariffMode ? course.tariffs[selectedTariff]?.price : course.price

  useEffect(() => {
    if (!detail) return
    article.current.scrollTop = 0
    layout.current.scrollTop = 0
  }, [detail])

  function apply() {
    if (tariffMode && selectedTariff < 0) {
      offer.current.querySelector('input')?.focus()
      return
    }
    if (!author) publicLesson.record('cta')
    onApply(selectedTariff)
  }

  const applyButton = <button className="course-primary course-preview-apply" type="button" disabled={busy || (!tariffMode && price == null)} onClick={apply}>
    {price == null ? 'Выберите тариф' : `Оставить заявку · ${money(price)}`}
  </button>

  return <AcademyDialog title="Бесплатные ознакомительные уроки" className="course-page course-preview-dialog" close={close}>
    <div ref={layout} className="course-preview-layout">
      <aside className="course-preview-sidebar">
        <nav className="course-preview-navigation" aria-labelledby={lessonsHeading}>
          <h3 id={lessonsHeading}>Доступные уроки</h3>
          <ul>{lessons.map(lesson => <li key={lesson.id}>
            <button type="button" aria-current={lesson.id === active ? 'true' : undefined} onClick={() => setActive(lesson.id)}>
              <span className="course-preview-play"><Icon name="video" /></span>
              <span>{lesson.title}</span>
            </button>
          </li>)}</ul>
        </nav>
        <div className="course-preview-offer">
          {overview && overview.remaining_lessons > 0 && <div className="course-preview-progress">
            <Icon name="book" />
            <div><strong>Впереди ещё</strong><span>
              {number.format(overview.remaining_modules)} {moduleLabels[plural.select(overview.remaining_modules)]} и {number.format(overview.remaining_lessons)} {lessonLabels[plural.select(overview.remaining_lessons)]}
            </span></div>
          </div>}
          <section ref={offer} aria-label="Выбор курса">
            {tariffMode
              ? <CourseTariffs course={course} selected={selectedTariff} onSelect={setSelectedTariff} descriptionPlaceholder="" />
              : <div className="course-price course-preview-price"><span>Стоимость курса</span><strong>{money(course.price)}</strong></div>}
            <div className="course-preview-desktop-apply">{applyButton}</div>
          </section>
          {overview && <p className="course-preview-viewers"><Icon name="users" /><span>Просмотрели бесплатные уроки: <strong>{number.format(overview.viewers)}</strong></span></p>}
        </div>
      </aside>
      <article ref={article} className="course-preview-lesson academy-lesson-renderer" aria-label="Материалы урока" tabIndex={0}>
        {detail ? <>
          <header><p>{course.title}</p><h3>{detail.title}</h3>{detail.description && <p>{detail.description}</p>}</header>
          <FreePreviewMaterials key={detail.id} materials={detail.materials} onPlaying={author ? undefined : () => publicLesson.record('play')} />
        </> : publicLesson.failure
          ? <p role="status">{publicLesson.failure.status === 404 ? 'Этот ознакомительный урок больше недоступен.' : 'Не удалось загрузить урок.'}</p>
          : <p role="status">Загружаем урок…</p>}
      </article>
    </div>
    <div className="course-preview-mobile-apply">{applyButton}</div>
  </AcademyDialog>
}
