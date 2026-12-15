import { useEffect, useState, useRef } from 'react'
import { academyAPI } from '../../api/academy'
import AcademyDialog from './AcademyDialog'
import Icon from '../../components/Icon'
import { useNavigate } from 'react-router-dom'

const draftKinds = { module: 'Модуль', lesson: 'Урок', test: 'Тест' }
const draftActions = {
 added: 'Добавлено', edited: 'Изменено', removed: 'Удалено', enabled: 'Включено в программу',
 draft: 'Переведено в черновик', moved: 'Перенесено в другой модуль', reordered: 'Изменён порядок',
}

function DraftChangeList({ changes }) {
 if (!changes.length) return <p>Различий в модулях, уроках и тестах нет.</p>
 return <ul>{changes.map(change => <li key={`${change.kind}:${change.key}`}>
  <strong>{draftKinds[change.kind]} «{change.title || 'Без названия'}»</strong>
  {change.module && ` · ${change.module}`}
  {change.lesson && ` · ${change.lesson}`}
  <div>{change.actions.map(action => draftActions[action]).join(' · ')}</div>
 </li>)}</ul>
}

export default function ProgramVersions({ courseID, program, freePreviewCount, flush, select, disabled, report, notice, onBusy }) {
 const navigate=useNavigate()
 const [help,setHelp]=useState(false)
 const [versions,setVersions]=useState([]),[busy,setBusy]=useState(false),[plan,setPlan]=useState(null),[creating,setCreating]=useState(false),[source,setSource]=useState(''),[history,setHistory]=useState(null)
 const [draftChanges,setDraftChanges]=useState(null)
 const active=versions.find(v=>v.id===program?.version_id)
 const running=useRef(false),[failure,setFailure]=useState('')
 const load=()=>academyAPI.versions(courseID).then(rows=>{setVersions(rows);return rows})
 async function run(fn){if(running.current)return;running.current=true;setBusy(true);onBusy?.(true);report('');setFailure('');try{await fn()}catch(e){report(e.message);setFailure(e.message)}finally{running.current=false;setBusy(false);onBusy?.(false)}}
 useEffect(()=>{let alive=true;academyAPI.versions(courseID).then(async rows=>{
  if(!alive)return;setVersions(rows)
  if(!program.version_id&&rows.length){const requested=Number(new URLSearchParams(location.search).get('version'));const v=rows.find(v=>v.id===requested)||rows[0];const p=await academyAPI.versionDraft(courseID,v.id);if(alive)select(p)}
 }).catch(e=>{if(alive)report(e.message)});return()=>{alive=false}},[courseID])
 useEffect(()=>{if(program?.version_id)load().catch(e=>report(e.message))},[program?.version_id,program?.revision])
 async function choose(id){await flush();const p=await academyAPI.versionDraft(courseID,id);select(p);const url=new URL(location.href);url.searchParams.set('version',id);historyReplace(url)}
 function historyReplace(url){window.history.replaceState(window.history.state,'',url)}
 async function showDraftChanges() {
  const saved = await flush()
  if (saved.version_id) {
   const plan = await academyAPI.publication(courseID, saved.version_id)
   setDraftChanges(plan.draft_changes || [])
   return
  }
  setDraftChanges((saved.modules || []).flatMap(module => [
   { key: module.key, kind: 'module', title: module.title, actions: ['added'] },
   ...(module.lessons || []).map(lesson => ({
    key: lesson.key, kind: 'lesson', title: lesson.title, module: module.title, actions: ['added'],
   })),
  ]))
 }
 const locked=disabled||busy
 return <section className="academy-version-panel" aria-label="Версии программы">
  <div>
   <small>ПРОГРАММА КУРСА</small>
   <h2>{active ? `Версия ${active.number}` : 'Первая версия программы'}</h2>
   <p className="academy-version-summary">
    {active?.published_at ? `Опубликована ${new Date(active.published_at).toLocaleString('ru-RU')}` : 'Ещё не опубликована'}
    {' · Потоков: '}{active?.cohorts || 0}
    {' · Зачислений: '}{active?.students || 0}
    {freePreviewCount != null && ` · Бесплатных уроков: ${freePreviewCount}`}
   </p>
   {active?.unpublished_changes || !program.version_id
    ? <button className="course-secondary academy-version-status" type="button" disabled={locked} onClick={() => run(showDraftChanges)}>Есть неопубликованные изменения</button>
    : <span className="academy-version-status">Все изменения опубликованы</span>}
  </div>
  {draftChanges && <AcademyDialog title="Неопубликованные изменения" close={() => setDraftChanges(null)}>
   <div className="academy-settings">
    <p>{active?.published_at ? 'Различия между текущим черновиком и последней публикацией этой версии.' : 'Содержимое черновика для первой публикации.'}</p>
    <DraftChangeList changes={draftChanges} />
   </div>
  </AcademyDialog>}
  <div className="academy-version-actions">
   {!!versions.length&&<label className="course-field"><span className="academy-version-label">Редактировать версию<button type="button" className="academy-version-help" aria-label="Зачем нужны версии программы" onClick={()=>setHelp(true)}>?</button></span><select aria-label="Версия программы" value={program.version_id||''} disabled={locked} onChange={e=>run(()=>choose(e.target.value))}>{!program.version_id&&<option value="">Выберите версию</option>}{versions.map(v=><option key={v.id} value={v.id}>Версия {v.number}{v.unpublished_changes?' · есть изменения':''}</option>)}</select></label>}
   <button className="course-secondary" type="button" disabled={locked} onClick={()=>{setSource(String(active?.published_at?active.id:versions.find(v=>v.published_at)?.id||0));setCreating(true)}}>Создать новую версию</button>
   {program.version_id>0&&<button className="course-secondary" type="button" disabled={locked} onClick={()=>run(async()=>{await flush();navigate(`/profile/courses/${courseID}/academy/room/${program.version_id}?draft=1`)})} title="Предпросмотр изменений" aria-label="Предпросмотр изменений"><Icon name="search" /></button>}
   {program.version_id>0&&<button className="course-secondary" type="button" disabled={locked} onClick={()=>run(async()=>{const p=await flush();select(await academyAPI.refreshTests(courseID,p.version_id,p.revision));await load();notice('В черновик этой версии загружены актуальные вопросы из раздела «Тесты». Для учеников они изменятся только после публикации.')})} title="Обновить связанные тесты" aria-label="Обновить связанные тесты"><Icon name="workflow" /></button>}
   <button className="course-primary" type="button" disabled={locked} onClick={()=>run(async()=>{let p=await flush();if(!p.version_id){p=await academyAPI.createVersion(courseID,0);select(p);await load()}setPlan({...await academyAPI.publication(courseID,p.version_id),requestKey:crypto.randomUUID()})})}>Опубликовать изменения</button>
   {program.version_id>0&&<button className="course-secondary" type="button" disabled={locked} onClick={()=>run(async()=>{setHistory(await academyAPI.publicationHistory(courseID,program.version_id))})} title="История публикаций" aria-label="История публикаций"><Icon name="book" /></button>}
  </div>
  {help&&<AcademyDialog title="Зачем нужны версии программы" close={()=>setHelp(false)}><p>Версии позволяют развивать курс, сохраняя привычную программу для тех, кто уже учится. Каждому ученику или потоку назначается определённая версия.</p><p><b>Например, ваш курс проходят 20 учеников, а у вас появились идеи для улучшения.</b> Если обучение только началось, можно обновить текущую версию. Она также подходит для исправления ошибок и добавления полезных материалов.</p><p>Если большинство учеников уже прошло значительную часть курса, серьёзная переработка первых уроков может их запутать. В этом случае лучше создать вторую версию и назначать её следующим ученикам. Текущие ученики продолжат обучение по первой версии — автоматически переводить их на новую система не будет.</p><p>Любую версию можно редактировать. Сохранение меняет только черновик, а публикация делает изменения доступными всем ученикам этой версии, в том числе зачисленным без потока. Другие версии и достигнутые результаты учеников сохраняются.</p></AcademyDialog>}
  {creating&&<AcademyDialog title="Создать независимую версию" close={()=>!busy&&setCreating(false)}><div className="academy-settings">{failure&&<p className="course-error" role="alert">{failure}</p>}<p>Копируется опубликованная программа. Черновик исходной версии, ученики и их прогресс не переносятся. Обе версии можно редактировать независимо.</p><label className="course-field">Исходная версия<select value={source} onChange={e=>setSource(e.target.value)}>{!versions.some(v=>v.published_at)&&<option value="0">Сохранённая первоначальная программа</option>}{versions.filter(v=>v.published_at).map(v=><option key={v.id} value={v.id}>Версия {v.number}</option>)}</select></label><button type="button" className="course-primary" disabled={locked} onClick={()=>run(async()=>{await flush();const p=await academyAPI.createVersion(courseID,source);select(p);await load();setCreating(false);notice('Независимая версия создана. Вы редактируете её черновик.')})}>Создать и открыть</button></div></AcademyDialog>}
  {plan&&<AcademyDialog title={`Опубликовать изменения версии ${active?.number||1}?`} close={()=>!busy&&setPlan(null)}><div className="academy-settings">{failure&&<p className="course-error" role="alert">{failure}</p>}<p>Изменения станут доступны всем ученикам этой версии после публикации.</p><p><b>Потоков: {plan.cohorts} · Зачислений: {plan.students} · Учеников: {plan.unique_students}</b></p><ul><li>Добавлено модулей: {plan.changes.added_modules || 0}</li><li>Изменено модулей: {plan.changes.changed_modules || 0}</li><li>Добавлено уроков: {plan.changes.added_lessons}</li><li>Изменено уроков: {plan.changes.changed_lessons}</li><li>Убрано из программы: {plan.changes.archived_lessons}</li><li>Добавлено тестов: {plan.changes.added_tests}</li><li>Добавлено заданий: {plan.changes.added_assignments}</li><li>Обновлено тестов: {plan.changed_tests || 0}</li></ul>{plan.draft_changes?.length > 0 && <details><summary>Список изменений</summary><DraftChangeList changes={plan.draft_changes} /></details>}{plan.changes.requirements_changed&&<p className="academy-honest-note">Требования для незавершивших курс изменятся. Уже подтверждённое завершение и история результатов сохранятся.</p>}{plan.readiness.blockers.map((s,i)=><p className="course-error" key={i}>{s}</p>)}{plan.readiness.warnings.map((s,i)=><p className="academy-honest-note" key={i}>{s}</p>)}<button className="course-primary" type="button" disabled={locked||plan.readiness.blockers.length>0} onClick={()=>run(async()=>{const p=await flush();if(p.revision!==plan.revision)throw new Error('Черновик изменился. Закройте окно и проверьте публикацию заново.');await academyAPI.publishChanges(courseID,p.version_id,plan.revision,plan.requestKey);select(await academyAPI.versionDraft(courseID,p.version_id));setPlan(null);await load();notice('Изменения опубликованы. Все потоки этой версии получают обновлённую программу.')})}>Опубликовать</button></div></AcademyDialog>}
  {history&&<AcademyDialog title="История публикаций" close={()=>setHistory(null)}><div className="academy-settings">{history.length?history.map(r=><p key={r.id}><button type="button" className="course-secondary" onClick={()=>navigate(`/profile/courses/${courseID}/academy/room/${program.version_id}?revision=${r.id}`)}>Публикация {r.number} · {new Date(r.published_at).toLocaleString('ru-RU')}</button></p>):<p>Публикаций пока нет.</p>}</div></AcademyDialog>}
 </section>
}
