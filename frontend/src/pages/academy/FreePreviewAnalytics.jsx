import { AnalyticsTable, Metrics, number, percent } from './AnalyticsShared'

const counts = [['opens', 'Просмотры'], ['visitors', 'Уникальные посетители'], ['plays', 'Начали видео'], ['clicks', 'Переходы к тарифам'], ['applications', 'Заявки'], ['payments', 'Подтверждённые оплаты']]
const ratio = (count, total) => total ? percent(100 * count / total) : '—'

export default function FreePreviewAnalytics({ data, rows }) {
  return <section className="teaching-panel">
    <h3>Бесплатные уроки</h3>
    <Metrics items={[
      ...counts.map(([key, title]) => [title, number(data[key])]),
      ['Из просмотра в переход к тарифам', ratio(data.clicks, data.opens)],
      ['Из уникальных посетителей в заявку', ratio(data.applications, data.visitors)],
    ]} />
    <AnalyticsTable rows={rows} columns={[
      { key: 'title', label: 'Урок' },
      { key: 'tariffs', label: 'Тарифы', render: row => row.tariffs.join(', ') || '—' },
      ...counts.map(([key, label]) => ({ key, label, render: row => number(row[key]) })),
      { key: 'conversion', label: 'В заявки', render: row => ratio(row.applications, row.visitors) },
    ]} />
  </section>
}
