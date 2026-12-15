import { useId, useState } from 'react'
import Icon from '../../components/Icon'
import { money } from './shared'

export const initialTariff = course => Math.max(0, (course.tariffs || []).findIndex(t => t.recommended))
export const hasTariffs = course => course.pricing_mode === 'tariffs' && course.tariffs?.length > 0

export default function CourseTariffs({ course, selected, onSelect, renderPreview, descriptionPlaceholder = 'Добавьте описание тарифа' }) {
  const name = useId(), [local, setLocal] = useState(initialTariff(course))
  const [animating, setAnimating] = useState(null)
  const index = selected ?? local
  return <fieldset className="course-tariffs"><legend>Выберите тариф</legend>{(course.tariffs || []).map((t, i) => {
    const preview = renderPreview?.(t)
    const className = `course-tariff${index === i ? ' selected' : ''}${animating === i && index === i ? ' is-selecting' : ''}`
    const onAnimationEnd = e => { if (e.target === e.currentTarget) setAnimating(current => current === i ? null : current) }
    const key = t.id || i
    const label = <label key={key} className={preview ? 'course-tariff-option' : className} onAnimationEnd={preview ? undefined : onAnimationEnd}>
      {t.recommended && <small className="course-tariff-badge">Рекомендуем</small>}
      <span className="course-tariff-heading"><input type="radio" name={name} checked={index === i} onChange={() => { setAnimating(i); setLocal(i); onSelect?.(i) }} /><b>{t.title || 'Название тарифа'}</b><span className="course-tariff-prices"><strong>{money(t.price)}</strong>{t.old_price > t.price && <span><del>{money(t.old_price)}</del><small>−{Math.round((1 - t.price / t.old_price) * 100)}%</small></span>}</span></span>
      <span className="course-tariff-hours"><Icon name="clock" />{t.hours || 0} ч обучения</span>
      {(t.description || descriptionPlaceholder) && <span className="course-tariff-description">{t.description || descriptionPlaceholder}</span>}
    </label>
    return preview ? <div key={key} className={`${className} course-tariff-with-preview`} onAnimationEnd={onAnimationEnd}>{label}{preview}</div> : label
  })}</fieldset>
}
