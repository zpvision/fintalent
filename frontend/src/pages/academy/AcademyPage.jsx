import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { academyAPI } from '../../api/academy'
import PublicLayout from '../../layouts/PublicLayout'
import Icon from '../../components/Icon'
import usePageStyles from '../../hooks/usePageStyles'
import { useDocumentPage } from '../../hooks/useDocumentPage'
import { styles } from '../courses/shared'
import Field from '../courses/CourseField'
import AcademyDialog from './AcademyDialog'
import AcademyTree from './AcademyTree'
import AcademyCourseHeader from './AcademyCourseHeader'
import AcademySettings from './AcademySettings'
import FreePreviewSettings from './FreePreviewSettings'
import { apiClient } from '../../api/client'
import AcademyBlockEditor, { AssetUpload } from './AcademyBlockEditor'
import LessonRenderer, { blockTypes } from './LessonRenderer'
import useAcademyDraft from './useAcademyDraft'
import ProgramVersions from './ProgramVersions'

function Empty({ title, text, children, variant = '' }) { return <div className={`academy-empty ${variant}`}><img src="/static/academy/program-start.png" alt="" /><h2>{title}</h2><p>{text}</p>{children}</div> }
function AcademyWorkspace() {
  const { id } = useParams(), draft = useAcademyDraft(id)
  const [workspace, setWorkspace] = useState(null), [active, setActive] = useState(''), [moduleKey, setModuleKey] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [settings, setSettings] = useState(false), [mobileTree, setMobileTree] = useState(false), [preview, setPreview] = useState(false), [picker, setPicker] = useState(null), [assets, setAssets] = useState([])
  const [freePreviews, setFreePreviews] = useState(null), [freePreviewError, setFreePreviewError] = useState('')
  const [previewSaving, setPreviewSaving] = useState(false), [previewIntent, setPreviewIntent] = useState(false)
  const dragged = useRef(null), heading = useRef(null)
  const running = useRef(false)
  usePageStyles([...styles, '/static/course-editor-theme.css?v=1', '/static/academy.css?v=6', '/static/academy-assessments.css?v=1', '/static/course-free-preview.css?v=3'])
  useDocumentPage({ title: `${workspace?.course.title || 'Курс'} · Академия — FinTalent` })
  useEffect(() => {
    let alive = true
    academyAPI.workspace(id).then(async w => { let selected = w.program; if (selected) { const versions = await academyAPI.versions(id); if (versions.length) { const requested = Number(new URLSearchParams(location.search).get('version')); const v = versions.find(v => v.id === requested) || versions[0]; selected = await academyAPI.versionDraft(id, v.id) } } if (alive) { setWorkspace(w); draft.load(selected, w.course.owner_id); if (w.program) academyAPI.assets(id).then(a => { if (alive) setAssets(a) }).catch(e => { if (alive) setError(e.message) }) } }).catch(e => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [id])
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 5000); return () => clearTimeout(timer) }, [notice])
  const program = draft.program, modules = program?.modules || [], selectedModule = modules.find(m => m.key === moduleKey), lessonModule = modules.find(m => m.lessons.some(l => l.key === active)), lesson = lessonModule?.lessons.find(l => l.key === active)
  const settingsURL = `/api/academy/courses/${id}/free-previews`
  useEffect(() => {
    const controller = new AbortController()
    apiClient.get(settingsURL, { signal: controller.signal }).then(setFreePreviews).catch(e => { if (!controller.signal.aborted) setFreePreviewError(e.message) })
    return () => controller.abort()
  }, [settingsURL, program?.revision, program?.version_id, settings])
  const previewFor = key => freePreviews?.lessons.find(item => item.lesson_key === key && item.version_id === program?.version_id)
  const versionPreviewCount = freePreviews?.lessons.filter(item => item.version_id === program?.version_id).length
  async function saveFreePreview(key, enabled, tariff_ids = [], external_confirmed = false) {
    if (previewSaving) return
    setPreviewSaving(true)
    try {
      let p = enabled ? await draft.flush() : draft.current.current
      if (!p.version_id && enabled) {
        p = await academyAPI.createVersion(id, 0)
        draft.load(p, workspace.course.owner_id)
      }
      await apiClient.put(settingsURL, { version_id: p.version_id, lesson_key: key, enabled, tariff_ids, external_confirmed })
      setFreePreviews(await apiClient.get(settingsURL))
    } finally { setPreviewSaving(false) }
  }
  async function copyPreview(id) {
    try {
      await navigator.clipboard.writeText(new URL(`/course-preview/${id}`, window.location.origin).href)
      setNotice('Ссылка скопирована')
    } catch (e) { setError(e.message) }
  }
  const locked = busy || draft.state === 'loading'
  async function run(fn) { if (running.current) return; running.current = true; setBusy(true); setError(''); try { return await fn() } catch (e) { setError(e.message) } finally { running.current = false; setBusy(false) } }
  async function initialize(source) { await run(async () => { const p = await academyAPI.create(id, source); draft.load(p, workspace.course.owner_id); setNotice(source === 'landing' ? 'Программа скопирована. Теперь обе структуры независимы.' : 'Программа создана. Добавьте первый модуль.'); }) }
  async function command(a) { return run(async () => { const p = await draft.action(a); if (a.type === 'lesson.create') { const m = p.modules.find(m => m.key === a.target); setActive(m.lessons.at(-1).key); setModuleKey(''); setMobileTree(false); setSettings(false) } else if (a.type === 'module.create') { setModuleKey(p.modules.at(-1).key); setActive('') } }) }
  async function select(key, openSettings = false, enablePreview = false) { await run(async () => { await draft.flush(); setActive(key); setModuleKey(''); setSettings(openSettings); setPreviewIntent(enablePreview); setMobileTree(false); heading.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }) }) }
  async function moduleSelect(key) { await run(async () => { await draft.flush(); setModuleKey(key); setActive(''); setMobileTree(false) }) }
  function updateLesson(patch) { draft.change(p => { const l = p.modules.flatMap(m => m.lessons).find(l => l.key === active); if (l) Object.assign(l, patch); return p }) }
  function updateModule(patch) { draft.change(p => { const m = p.modules.find(m => m.key === moduleKey); if (m) Object.assign(m, patch); return p }) }
  function updateBlock(key, patch) { draft.change(p => { const b = p.modules.flatMap(m => m.lessons).flatMap(l => l.blocks).find(b => b.key === key); if (b) b.data = { ...b.data, ...patch }; return p }) }
  function addBlock(type) { const index = picker; setPicker(null); draft.change(p => { const l = p.modules.flatMap(m => m.lessons).find(l => l.key === active); l.blocks.splice(index, 0, { id: 0, key: crypto.randomUUID(), type, data: { ...(type === 'note' ? { variant: 'info' } : {}), ...(type === 'assignment' ? { answer_format: 'text' } : {}), ...(['text','assignment'].includes(type) ? { rich: [] } : {}) } }); return p }) }
  function moveBlock(from, to) { if (from === to) return; run(async () => { await draft.flush(); draft.change(p => { const l = p.modules.flatMap(m => m.lessons).find(l => l.key === active); l.blocks.splice(to, 0, l.blocks.splice(from, 1)[0]); return p }) }) }
  function drag(e, data) { dragged.current = data; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-fintalent-academy', JSON.stringify(data)); e.stopPropagation() }
  function drop(e, target) { e.preventDefault(); e.stopPropagation(); const data = dragged.current; dragged.current = null; if (!data || busy) return; if (data.type === 'module' && target.moduleIndex != null) command({ type: 'module.move', key: data.key, index: target.moduleIndex }); if (data.type === 'lesson') command({ type: 'lesson.move', key: data.key, target: target.module, index: target.index }) }
  const uploadProps = { courseID: id, entityKey: lesson?.key || selectedModule?.key, flush: draft.flush, assetsChanged: asset => setAssets(old => [...old, asset]), assets }
  async function showPreview() { await run(async () => { await draft.flush(); setPreview(true) }) }
  function exportDraft() { const blob = new Blob([JSON.stringify(draft.current.current, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = `academy-course-${id}-draft.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000) }
  const tree = <AcademyTree modules={modules} freePreviews={freePreviews} previewFor={previewFor} copyPreview={copyPreview} disablePreview={key => run(() => saveFreePreview(key, false))} active={active} moduleKey={moduleKey} {...{ select, moduleSelect, command, busy: locked, drag, drop }} addModule={() => command({ type: 'module.create' })} />
  if (!workspace) return <PublicLayout><main className="course-page academy-page"><p role={error ? 'alert' : 'status'}>{error || 'Открываем Академию…'}</p><Link to="/profile/courses">← Мои курсы</Link></main></PublicLayout>
  return <PublicLayout><main className="academy-page course-page"><nav className="course-breadcrumbs" aria-label="Хлебные крошки"><Link to="/profile/courses">Мои курсы</Link><span>›</span><span>{workspace.course.title || 'Новый курс'}</span><span>›</span><span>Академия</span></nav>
    <AcademyCourseHeader course={workspace.course} id={id} />
    {(error || draft.error) && <div className="course-error" role="alert"><p>{error || draft.error}</p>{program && <button type="button" className="course-secondary" onClick={exportDraft}>Скачать мои правки</button>}<button type="button" className="course-secondary" disabled={locked} onClick={() => run(draft.flush)}>Повторить сохранение</button>{program && <button type="button" className="course-secondary" disabled={locked} onClick={() => confirm("Загрузить серверную версию и убрать локальные правки? Сначала скачайте их, если хотите сохранить.") && run(async () => { const w = await academyAPI.workspace(id); draft.discardBackup(); draft.load(draft.current.current?.version_id ? await academyAPI.versionDraft(id, draft.current.current.version_id) : w.program, w.course.owner_id); setWorkspace(w); setActive(""); setModuleKey("") })}>Загрузить серверную версию</button>}</div>}
    {draft.legacyBackup && <p className="academy-honest-note">Найден старый несохранённый черновик. Он не подменяет выбранную версию. <button type="button" className="course-secondary" onClick={()=>{const url=URL.createObjectURL(new Blob([draft.legacyBackup],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=`academy-course-${id}-legacy-draft.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}}>Скачать старый черновик</button></p>}
    {notice && <div className="academy-notice academy-toast" role="status"><Icon name="check" /><span>{notice}</span><button type="button" onClick={() => setNotice('')} aria-label="Закрыть уведомление">×</button></div>}
    {!program ? <section className="academy-start"><header><small>ОТ ИДЕИ К ОБУЧЕНИЮ</small><h2>Создайте учебную программу</h2><p>Начните с готовой структуры вашего курса или создайте новую программу с нуля. Вы сможете свободно изменять модули, уроки и добавлять учебные материалы.</p></header><div className="academy-start-options"><article><div className="academy-start-art"><img src="/static/academy/program-start.png" alt="Книга и карточки учебных материалов" /><i><Icon name="folder" /></i></div><small>БЫСТРЫЙ СТАРТ</small><h3>Скопировать программу с лендинга</h3><p>Мы перенесём модули и уроки, которые вы указали при создании страницы курса. После копирования вы сможете полностью изменить структуру, добавить видео, материалы и задания. Программа на лендинге останется без изменений.</p><b className="academy-transfer-count">Будет перенесено: {workspace.course.landing_modules} модулей, {workspace.course.landing_lessons} уроков</b><button type="button" className="course-primary" disabled={locked || !workspace.course.landing_modules} onClick={() => initialize('landing')}>Скопировать программу</button>{!workspace.course.landing_modules && <small>Программа лендинга пуста. Создайте программу с нуля.</small>}</article><article><div className="academy-start-art from-scratch"><img src="/static/academy/program-scratch.png" alt="Учебные материалы для новой программы" /><i><Icon name="sparkles" /></i></div><small>СВОЙ ПУТЬ</small><h3>Создать с нуля</h3><p>Начните с чистого листа. Создавайте модули, добавляйте уроки и выстраивайте обучение в любом удобном порядке.</p><b className="academy-transfer-count">Свободная структура. Без обязательного первого модуля.</b><button type="button" className="course-secondary" disabled={locked} onClick={() => initialize('empty')}>Создать с нуля</button></article></div></section> : <>
      <ProgramVersions onBusy={setBusy} courseID={id} program={program} freePreviewCount={versionPreviewCount} flush={draft.flush} disabled={locked} report={setError} notice={setNotice} select={p => { draft.load(p, workspace.course.owner_id); setActive(''); setModuleKey(''); setSettings(false); setPreview(false); setPicker(null); setNotice('') }} />
      <div className="academy-workspace-toolbar"><button type="button" className="course-secondary academy-mobile-tree-button" onClick={() => setMobileTree(true)}><Icon name="list" /> Программа курса</button><span className={`academy-save-status ${draft.state}`} role="status">{({ loading: 'Загрузка…', dirty: 'Есть изменения', saving: 'Сохраняем…', saved: 'Сохранено', error: 'Не сохранено' })[draft.state]}</span><button type="button" className="course-secondary" disabled={locked} onClick={() => run(async () => { await draft.flush(); setNotice('Черновик сохранён. Чтобы изменения увидели ученики, опубликуйте их.') })}>Сохранить</button></div>
      <div className="academy-workspace"><aside className="academy-tree-column">{tree}</aside><fieldset key={program.version_id || "initial"} className="academy-editor-column" disabled={locked} inert={locked ? true : undefined} ref={heading}>
        {lesson ? <><header className="academy-lesson-heading"><div><small>{lessonModule.title} · {lesson.status === 'published' ? 'Включён в программу' : 'Черновик'}</small><Field label="Название урока" value={lesson.title} onChange={title => updateLesson({ title })} /></div><div><button type="button" className="course-secondary" onClick={() => { setPreviewIntent(false); setSettings(true) }}><Icon name="workflow" /> Настройки</button><span className={`academy-content-status ${lesson.status}`} title="Ученики увидят изменения после публикации версии">{lesson.status === 'published' ? 'Включён в программу' : 'Черновик'}</span><button type="button" className="course-primary" onClick={showPreview}>Предпросмотр</button></div></header>
          {!lesson.blocks.length && <Empty title="Начните ваш первый урок" text="Объясните тему текстом, добавьте видео, материалы или практическое задание." />}
          {Array.from({ length: lesson.blocks.length + 1 }, (_, i) => <div className="academy-block-slot" key={lesson.blocks[i]?.key || 'last'}><button type="button" className="academy-insert" onClick={() => setPicker(i)} aria-label={`Добавить блок на позицию ${i + 1}`}>＋ Добавить блок</button>{lesson.blocks[i] && <AcademyBlockEditor block={lesson.blocks[i]} lesson={lesson} index={i} count={lesson.blocks.length} courseID={id} tests={workspace.tests} register={draft.registerRich} {...{ assets }} assetsChanged={uploadProps.assetsChanged} flush={draft.flush} update={patch => updateBlock(lesson.blocks[i].key, patch)} move={moveBlock} duplicate={() => command({ type: 'block.duplicate', key: lesson.blocks[i].key })} remove={() => confirm('Удалить этот блок урока?') && command({ type: 'block.delete', key: lesson.blocks[i].key })} onDragStart={e => drag(e, { type: 'block', index: i, lesson: lesson.key })} onDrop={e => { e.preventDefault(); e.stopPropagation(); const data = dragged.current; dragged.current = null; if (data?.type === 'block' && data.lesson === lesson.key) moveBlock(data.index, i) }} />}</div>)}
        </> : selectedModule ? <section className="academy-module-editor"><header><small>НАСТРОЙКИ МОДУЛЯ</small><h2>{selectedModule.title || 'Новый модуль'}</h2></header><Field label="Название модуля" value={selectedModule.title} onChange={title => updateModule({ title })} /><Field label="Краткое описание модуля" area max={1200} value={selectedModule.description} onChange={description => updateModule({ description })} /><label className="course-field">Статус модуля<select value={selectedModule.status} onChange={e => updateModule({ status: e.target.value })}><option value="draft">Черновик</option><option value="published">Включён в программу</option></select></label><AssetUpload {...uploadProps} image label="Обложка модуля" value={selectedModule.cover_asset_id} onAsset={cover_asset_id => updateModule({ cover_asset_id })} onRemove={() => updateModule({ cover_asset_id: 0 })} />{!selectedModule.lessons.length && <Empty title="В этом модуле пока нет уроков" text="Добавьте первый урок и начните наполнять его материалами."><button type="button" className="course-primary" onClick={() => command({ type: 'lesson.create', target: selectedModule.key })}>＋ Добавить первый урок</button></Empty>}</section> : <Empty title={modules.length ? 'Выберите урок или модуль' : 'Ваша программа начинается здесь'} text={modules.length ? 'Откройте урок слева, чтобы добавить учебные материалы.' : 'Создайте модуль, а затем добавляйте уроки и материалы в удобном порядке.'}><button type="button" className="course-primary" onClick={() => command({ type: 'module.create' })}>＋ Добавить модуль</button></Empty>}
      </fieldset></div>
    </>}
    {mobileTree && <AcademyDialog title="Программа курса" close={() => setMobileTree(false)}>{tree}</AcademyDialog>}
    {settings && lesson && <AcademyDialog title="Настройки урока" drawer close={() => setSettings(false)}><AcademySettings lesson={lesson} update={updateLesson} uploadProps={uploadProps} />{freePreviews ? <FreePreviewSettings key={lesson.key} lesson={lesson} courseID={id} state={freePreviews} saved={previewFor(lesson.key)} preset={previewIntent} save={saveFreePreview} busy={locked || previewSaving} /> : <p role={freePreviewError ? 'alert' : 'status'}>{freePreviewError || 'Загружаем настройки доступа…'}</p>}</AcademyDialog>}
    {preview && lesson && <AcademyDialog title="Глазами ученика" wide close={() => setPreview(false)}><p className="academy-preview-note">Предпросмотр текущего черновика. Ученики видят только опубликованную версию, назначенную при зачислении.</p><LessonRenderer lesson={lesson} courseID={id} assets={assets} tests={workspace.tests} /></AcademyDialog>}
    {picker !== null && <AcademyDialog title="Добавить блок" close={() => setPicker(null)}><div className="academy-block-picker">{Object.entries(blockTypes).map(([type, [title, icon]]) => <button type="button" key={type} onClick={() => addBlock(type)}><i><Icon name={icon} /></i><span><b>{title}</b><small>{({ text: 'Текст, таблицы и списки', video: 'Видео по безопасной ссылке', image: 'Иллюстрация с подписью', file: 'Материал для скачивания', link: 'Полезный ресурс', note: 'Совет или важная информация', test: 'Ваш существующий тест', assignment: 'Инструкции и материалы' })[type]}</small></span><span>＋</span></button>)}</div></AcademyDialog>}

  </main></PublicLayout>
}
export default function AcademyPage() { const { id } = useParams(); return <AcademyWorkspace key={id} /> }
