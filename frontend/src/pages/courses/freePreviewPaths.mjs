export const previewAPI = '/api/public/course-previews'

export function previewTracking(search) {
  const clean = new URLSearchParams()
  for (const [key, value] of new URLSearchParams(search)) {
    if (key === 'ref' || /^utm_(source|medium|campaign|term|content|id)$/.test(key)) clean.append(key, value)
  }
  return clean.size ? `?${clean}` : ''
}

export function previewPath(id, search = '') {
  return `/course-preview/${encodeURIComponent(id)}${previewTracking(search)}`
}

export function previewPricingPath(slug, search = '') {
  const query = new URLSearchParams(previewTracking(search))
  query.set('from_preview', '1')
  return `/courses/${encodeURIComponent(slug)}?${query}#course-pricing`
}

export function previewTariffLabel(count) {
  return count === 1 ? '1 бесплатный ознакомительный урок' : `${count} бесплатных ознакомительных урока`
}
