// Exercises the built React screens against a local, synthetic API fixture.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const { spawn } = require('node:child_process')

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fintalent-free-preview-browser-'))
const screenshots = process.argv[2] || scratch
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const course = {
  id: 8, slug: 'fixture', title: 'Практическая бухгалтерия', description: 'Научитесь читать и составлять финансовые отчёты.',
  status: 'published', category: 'Бухгалтерский учёт', level: 'beginner', pricing_mode: 'tariffs', access_months: 12,
  tariffs: [
    { id: 21, title: 'Самостоятельный', price: 180000, hours: 10, recommended: true },
    { id: 22, title: 'С преподавателем', price: 280000, hours: 16 },
  ],
  benefits: [], modules: [], instructors: [], faq: [], reviews: [], learning_outcomes: [],
}
const lessons = [
  { id: 'preview-a', title: 'Разбираем бухгалтерский баланс', tariff_ids: [21, 22] },
  { id: 'preview-b', title: 'Как учитывать операции', tariff_ids: [22] },
]
const events = []
const overview = { remaining_modules: 2, remaining_lessons: 9, viewers: 5 }
let interestRequests = 0
let unavailable = false
let signedIn = false
let slowReferral = false
const featured = {
  id: 8, version_id: 7, revision: 1, modules: [{ id: 3, key: 'preview-module', title: 'Основы',
    status: 'published', lessons: ['lesson-one', 'lesson-two', 'lesson-three', 'lesson-four'].map((key, index) => ({
      id: index + 10, key, title: `Урок ${index + 1}`, status: 'published', self_paced: true, required: true,
      access_mode: 'schedule', completion_rule: 'manual', duration_minutes: 8, blocks: [],
    })),
  }],
}
let settings = [
  { id: 'preview-a', lesson_key: 'lesson-one', version_id: 7, public: true, tariff_ids: [21, 22] },
  { id: 'preview-b', lesson_key: 'lesson-two', version_id: 7, public: true, tariff_ids: [22] },
]
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml' }
const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname
  function json(body, status = 200) {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  if (pathname === '/api/me') return signedIn ? json({ id: 42, full_name: 'Автор курса' }) : json({}, 401)
  if (pathname === '/api/courses/access') return json({ allowed: true })
  if (pathname === '/api/courses/view/fixture') return json(course)
  if (pathname === '/api/courses/my/8') return json({ ...course, status: 'hidden' })
  if (pathname === '/api/academy/courses/8/free-previews/landing') {
    if (!signedIn) return json({}, 401)
    return json(lessons.map(lesson => ({
      ...lesson,
      overview,
      materials: [{ type: 'text', text: 'Материал для предпросмотра автора' }],
    })))
  }
  if (pathname === '/api/courses/referrals/visit') {
    if (slowReferral) await sleep(500)
    return json({ ok: true })
  }
  if (pathname === '/api/courses/interest') { interestRequests++; return json({ ok: true }) }
  if (pathname === '/api/academy/courses/8') return json({ course: { ...course, owner_id: 42 }, program: featured, tests: [] })
  if (pathname === '/api/academy/courses/8/versions') return json([{ id: 7, number: 1, published_at: '2026-01-01' }])
  if (pathname === '/api/academy/courses/8/versions/7/draft') return json(featured)
  if (pathname === '/api/academy/courses/8/assets') return json([])
  if (pathname === '/api/academy/courses/8/analytics/free-previews') {
    const data = { opens: 18, visitors: 12, plays: 10, clicks: 6, applications: 3, payments: 2 }
    return json({ section: 'free-previews', data, rows: [{ id: 'preview-a', title: lessons[0].title, tariffs: ['Самостоятельный'], ...data }], notes: [] })
  }
  if (pathname === '/api/academy/courses/8/free-previews') {
    if (req.method === 'PUT') {
      let raw = ''
      for await (const chunk of req) raw += chunk
      const input = JSON.parse(raw)
      const exists = settings.find(item => item.lesson_key === input.lesson_key)
      settings = settings.filter(item => item !== exists)
      if (input.enabled) settings.push({ ...input, id: exists?.id || 'preview-c', public: true })
      return json({ saved: true })
    }
    return json({ limit: 3, pricing_mode: course.pricing_mode, tariffs: course.tariffs, lessons: settings })
  }
  if (pathname === '/api/public/course-previews/by-course/fixture') return json(unavailable ? [] : lessons)
  if (pathname.startsWith('/api/public/course-previews/overview/')) return json(overview)
  if (/^\/api\/public\/course-previews\/preview-[ab]\/events$/.test(pathname)) {
    let raw = ''
    for await (const chunk of req) raw += chunk
    events.push(JSON.parse(raw).kind)
    return json({})
  }
  const lesson = lessons.find(item => pathname === '/api/public/course-previews/' + item.id)
  if (lesson) {
    if (unavailable) return json({ error: 'Этот ознакомительный урок больше недоступен', slug: course.slug }, 404)
    return json({
      ...lesson, slug: course.slug, course_title: course.title, description: 'Пример структуры финансовой отчётности.',
      materials: Array.from({ length: 28 }, (_, i) => ({
        type: 'text', rich: [{ type: 'h3', text: `Шаг ${i + 1}` }, { type: 'paragraph', text: 'Рассмотрим активы, обязательства и капитал на практическом примере.' }],
      })),
    })
  }
  if (pathname.startsWith('/api/')) return json({})
  const candidate = pathname.startsWith('/static/') ? path.resolve('.' + pathname) : path.resolve('static/react/index.html')
  if (!candidate.startsWith(path.resolve('static') + path.sep) || !fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
    res.writeHead(404).end()
    return
  }
  res.writeHead(200, { 'Content-Type': types[path.extname(candidate)] || 'application/octet-stream' })
  fs.createReadStream(candidate).pipe(res)
})

async function run() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const profile = path.join(scratch, 'edge')
  const browser = spawn(process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
    '--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' })
  let ws
  try {
    let port
    for (let tries = 0; tries < 120 && !port; tries++) {
      try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0] } catch { await sleep(100) }
    }
    assert.ok(port, 'Edge DevTools did not start')
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
    ws = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true })
      ws.addEventListener('error', reject, { once: true })
    })
    let counter = 0
    const pending = new Map(), exceptions = []
    ws.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data)
      if (message.id) {
        pending.get(message.id)?.(message)
        pending.delete(message.id)
      }
      if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text)
    })
    function send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++counter
        pending.set(id, message => message.error ? reject(new Error(message.error.message)) : resolve(message.result))
        ws.send(JSON.stringify({ id, method, params }))
      })
    }
    async function evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }).catch(error => {
        throw new Error(`${error.message}: ${expression}`)
      })
      assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
      return result.result.value
    }
    async function wait(expression) {
      for (let tries = 0; tries < 120; tries++) {
        if (await evaluate(`Boolean(${expression})`)) return
        await sleep(100)
      }
      throw new Error(`Browser timed out: ${expression} | ${await evaluate('document.body.innerText.slice(0,700)')}`)
    }
    async function screenshot(name) {
      fs.mkdirSync(screenshots, { recursive: true })
      const shot = await send('Page.captureScreenshot', { format: 'png' })
      fs.writeFileSync(path.join(screenshots, name + '.png'), Buffer.from(shot.data, 'base64'))
    }
    await send('Runtime.enable')
    await send('Page.enable')
    await send('Network.enable')
    await send('Network.setBlockedURLs', { urls: ['https://*'] })
    const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await size(1366, 900)
    await send('Page.navigate', { url: base + '/courses/fixture?ref=partner&utm_source=telegram' })
    await wait("document.querySelector('.course-hero .course-preview-launch')")
    await wait("document.querySelectorAll('.course-free-preview-tariff').length === 2")
    await screenshot('landing-desktop')
    await evaluate("document.querySelector('.course-hero .course-preview-launch').click()")
    await wait("document.querySelector('dialog[open] .course-preview-viewers strong')?.textContent === '5'")
    assert.ok(await evaluate("document.querySelector('dialog[open] .course-preview-navigation h3').textContent === 'Доступные уроки'"))
    assert.ok(await evaluate("document.querySelector('dialog[open] .course-preview-progress').textContent.includes('2 модуля и 9 уроков')"))
    assert.ok(await evaluate("!document.querySelector('dialog[open] input:checked') && document.querySelector('.course-preview-desktop-apply button').textContent === 'Выберите тариф'"))
    await evaluate("document.querySelectorAll('dialog[open] nav button')[1].click()")
    await wait("document.querySelector('dialog[open] .course-preview-lesson h3')?.textContent === " + JSON.stringify(lessons[1].title))
    for (const [width, height] of [[1366, 900], [880, 820], [360, 800]]) {
      await size(width, height)
      const apply = width === 360 ? '.course-preview-mobile-apply button' : '.course-preview-desktop-apply button'
      await wait(`document.querySelector('${apply}').getBoundingClientRect().width > 0`)
      assert.ok(await evaluate("document.querySelector('dialog[open]').getBoundingClientRect().right <= innerWidth && document.documentElement.scrollWidth <= innerWidth"))
      if (width === 360) assert.ok(await evaluate(`document.querySelector('${apply}').getBoundingClientRect().bottom <= innerHeight`))
      await screenshot(width === 360 ? 'landing-dialog-mobile' : width === 880 ? 'landing-dialog-tablet' : 'landing-dialog-desktop')
      const scroller = width === 360 ? '.course-preview-layout' : '.course-preview-lesson'
      const point = await evaluate(`(() => {
        const el = document.querySelector('${scroller}')
        el.scrollTop = 0
        const rect = el.getBoundingClientRect()
        return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + 300) }
      })()`)
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaX: 0, deltaY: 400 })
      await wait(`document.querySelector('${scroller}').scrollTop > 0`)
      await evaluate(`document.querySelector('${scroller}').scrollTop = 0`)
      if (width === 360) {
        await evaluate(`document.querySelector('${apply}').click()`)
        await wait("document.activeElement.matches('dialog[open] .course-tariffs input')")
      }
    }
    await size(1366, 900)
    await evaluate("document.querySelectorAll('dialog[open] input')[1].click()")
    await wait("document.querySelector('.course-preview-desktop-apply button:not(:disabled)')?.textContent.includes('Оставить заявку')")
    await evaluate("document.querySelector('.course-preview-desktop-apply button').click()")
    await wait("Array.from(document.querySelectorAll('a[href^=\"/login?next=\"]')).some(a => decodeURIComponent(a.search).includes('preview_tariff=22') && decodeURIComponent(a.search).includes('ref=partner'))")
    assert.equal(interestRequests, 0)
    await send('Page.navigate', { url: base + '/course-preview/preview-a?ref=partner&utm_source=telegram' })
    await wait("document.querySelector('.course-free-preview-cta')")
    assert.ok(await evaluate("location.search.includes('ref=partner') && location.search.includes('utm_source=telegram')"))
    await screenshot('preview-desktop')
    for (const [width, height] of [[880, 820], [360, 800]]) {
      await size(width, height)
      await wait("document.querySelector('.course-free-preview-cta a').getBoundingClientRect().bottom <= innerHeight")
      assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
      await evaluate("document.querySelector('.course-free-preview-body').scrollTop = 500")
      assert.ok(await evaluate("document.querySelector('.course-free-preview-body').scrollTop > 0"))
      await wait("document.querySelector('.course-free-preview-cta a').getBoundingClientRect().bottom <= innerHeight")
      assert.ok(await evaluate("document.querySelector('.course-free-preview-cta a').getBoundingClientRect().top >= 0"))
      await evaluate("document.querySelector('.course-free-preview-body').scrollTop = 0")
      await screenshot(width === 360 ? 'preview-mobile' : 'preview-tablet')
    }
    await send('Page.reload')
    await wait("document.querySelector('.course-free-preview-cta a')")
    await evaluate("document.querySelector('.course-free-preview-cta a').click()")
    await wait("location.hash === '#course-pricing' && document.querySelector('#course-pricing')")
    await wait("document.querySelector('#course-pricing').getBoundingClientRect().top < innerHeight")
    assert.ok(await evaluate("!location.search.includes('tariff') && location.search.includes('ref=partner')"))
    assert.equal(interestRequests, 0)
    assert.ok(await evaluate("!document.querySelector('#course-pricing input:checked') && document.querySelector('#course-pricing button.course-primary').disabled"))
    await evaluate("document.querySelector('#course-pricing input').click()")
    await wait("!document.querySelector('#course-pricing button.course-primary').disabled")
    for (let i = 0; i < 50 && !events.includes('cta'); i++) await sleep(50)
    assert.ok(events.includes('open') && events.includes('cta'))
    course.pricing_mode = 'single'
    course.price = 180000
    slowReferral = true
    const previousClicks = events.filter(kind => kind === 'cta').length
    await send('Page.navigate', { url: base + '/course-preview/preview-a?ref=partner' })
    await wait("document.querySelector('.course-free-preview-cta a')")
    await evaluate("document.querySelector('.course-free-preview-cta a').click()")
    await wait("location.hash === '#course-pricing' && !document.querySelector('#course-pricing input') && document.querySelector('#course-pricing button.course-primary:not(:disabled)')")
    await wait("document.querySelector('#course-pricing').getBoundingClientRect().top < innerHeight")
    assert.equal(interestRequests, 0)
    for (let i = 0; i < 50 && events.filter(kind => kind === 'cta').length === previousClicks; i++) await sleep(50)
    assert.equal(events.filter(kind => kind === 'cta').length, previousClicks + 1)
    slowReferral = false
    course.pricing_mode = 'tariffs'
    unavailable = true
    await send('Page.navigate', { url: base + '/course-preview/preview-a' })
    await wait("document.querySelector('h1')?.textContent === 'Этот ознакомительный урок больше недоступен'")
    assert.ok(await evaluate("Boolean(document.querySelector('a[href=\"/courses/fixture\"]'))"))

    signedIn = true
    await size(1366, 900)
    const eventCount = events.length
    await send('Page.navigate', { url: base + '/profile/courses/8/preview' })
    await wait("document.querySelector('.course-hero .course-preview-launch')")
    await wait("document.querySelectorAll('.course-tariff-with-preview').length === 2")
    await wait("document.querySelectorAll('#program .course-free-preview-links button').length === 2")
    await evaluate("document.querySelector('.course-hero .course-preview-launch').click()")
    await wait("document.querySelector('dialog[open] .academy-lesson-renderer')?.textContent.includes('Материал для предпросмотра автора')")
    assert.ok(await evaluate("location.pathname === '/profile/courses/8/preview'"))
    assert.equal(events.length, eventCount)
    await screenshot('author-landing-preview')

    await send('Page.navigate', { url: base + '/profile/courses/8/academy' })
    await wait("document.querySelectorAll('.academy-lesson-select').length === 4")
    await evaluate("document.querySelectorAll('.academy-lesson-select')[2].click()")
    await wait("document.querySelector('.academy-lesson-heading button')")
    await evaluate("document.querySelector('.academy-lesson-heading button').click()")
    await wait("document.querySelector('.academy-preview-settings input')")
    await evaluate("document.querySelector('.academy-preview-settings input').click()")
    await wait("document.querySelector('.academy-preview-settings legend')")
    await evaluate("document.querySelector('.academy-preview-settings fieldset input').click()")
    await screenshot('academy-settings')
    await evaluate("document.querySelector('.academy-preview-settings button.course-secondary').click()")
    await wait("document.querySelector('.academy-preview-count')?.textContent.includes('3 из 3')")
    await evaluate("document.querySelector('.academy-dialog button[aria-label]').click()")
    await evaluate("document.querySelectorAll('.academy-lesson-select')[3].click()")
    await wait("document.querySelector('.academy-lesson-heading button')")
    await evaluate("document.querySelector('.academy-lesson-heading button').click()")
    await wait("document.querySelector('.academy-preview-settings input')?.disabled && document.querySelector('.academy-preview-settings').textContent.includes('Достигнут лимит')")
    await send('Page.navigate', { url: base + '/profile/courses/8/academy/analytics?tab=free-previews&period=30' })
    await wait("document.querySelector('.analytics-page table')?.textContent.includes('Подтверждённые оплаты')")
    await screenshot('academy-analytics')
    assert.deepEqual(exceptions, [])
    console.log(`Browser scenarios passed (desktop, tablet, mobile). Screenshots: ${screenshots}`)
  } finally {
    ws?.close()
    browser.kill()
  }
}

run().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => server.close())
