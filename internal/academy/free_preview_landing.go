package academy

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
)

func (h *Handler) ownerLandingPreviews(w http.ResponseWriter, r *http.Request, course, user int64) {
	if r.Method != http.MethodGet {
		fail(w, http.StatusMethodNotAllowed, "Метод не поддерживается")
		return
	}
	// Match the public landing's lesson eligibility while leaving course
	// visibility to the public view. This query is scoped to the signed-in owner.
	rows, err := h.db.QueryContext(r.Context(), `
 SELECT p.id,p.version_id,p.lesson_key,l.lesson->>'title',COALESCE(l.lesson->>'description',''),l.lesson->'blocks',
  p.external_confirmed,p.external_sources,to_jsonb(ARRAY(
    SELECT t.tariff_id FROM academy_free_preview_tariffs t WHERE t.preview_id=p.id ORDER BY t.tariff_id))
 FROM academy_free_previews p
 JOIN courses c ON c.id=p.course_id
 JOIN users owner ON owner.id=c.owner_id AND NOT owner.is_blocked AND NOT owner.is_system
 JOIN academy_course_programs cp ON cp.course_id=c.id
 JOIN academy_program_versions v ON v.id=p.version_id AND v.program_id=cp.id
 JOIN academy_version_releases rel ON rel.version_id=v.id AND rel.course_id=c.id
 JOIN academy_program_revision_heads h ON h.version_id=v.id
 JOIN academy_program_revisions r ON r.id=h.published_revision_id AND r.version_id=v.id
 JOIN academy_program_version_drafts d ON d.version_id=v.id
 CROSS JOIN LATERAL jsonb_array_elements(r.content->'modules') WITH ORDINALITY AS m(module,position)
 CROSS JOIN LATERAL jsonb_array_elements(m.module->'lessons') WITH ORDINALITY AS l(lesson,position)
 WHERE c.id=$1 AND c.owner_id=$2 AND p.enabled AND l.lesson->>'key'=p.lesson_key
 AND m.module->>'status'='published' AND l.lesson->>'status'='published' AND l.lesson->>'self_paced'='true'
 AND NOT EXISTS(SELECT 1 FROM academy_cohorts WHERE program_version_id=v.id)
 AND (c.pricing_mode='single' OR EXISTS(SELECT 1 FROM academy_free_preview_tariffs WHERE preview_id=p.id))
 AND EXISTS(
  SELECT 1 FROM jsonb_array_elements(d.content->'modules') dm
  CROSS JOIN LATERAL jsonb_array_elements(dm->'lessons') dl
  WHERE dm->>'status'='published' AND dl->>'status'='published'
   AND dl->>'key'=p.lesson_key AND dl->>'self_paced'='true')
 ORDER BY v.id DESC,m.position,l.position,p.id`, course, user)
	if err != nil {
		problem(w, err)
		return
	}
	defer rows.Close()
	type landingLesson struct {
		ID          string               `json:"id"`
		Title       string               `json:"title"`
		Description string               `json:"description"`
		Tariffs     json.RawMessage      `json:"tariff_ids"`
		Materials   []publicPreviewBlock `json:"materials"`
		Overview    *freePreviewOverview `json:"overview,omitempty"`
		version     int64
	}
	out := []landingLesson{}
	lessonKeys := map[int64][]string{}
	mediaBase := fmt.Sprintf("/api/academy/courses/%d/assets/", course)
	for rows.Next() {
		var lesson landingLesson
		var lessonKey string
		var blocks, sources []byte
		var confirmed bool
		if err = rows.Scan(&lesson.ID, &lesson.version, &lessonKey, &lesson.Title, &lesson.Description, &blocks, &confirmed, &sources, &lesson.Tariffs); err != nil {
			problem(w, err)
			return
		}
		available, err := parsePreviewMaterials(blocks, sources, confirmed)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			problem(w, err)
			return
		}
		lesson.Title = publicPreviewText(lesson.Title)
		lesson.Description = publicPreviewText(lesson.Description)
		lesson.Materials = (&publicPreview{blocks: available, mediaBase: mediaBase}).materials()
		out = append(out, lesson)
		lessonKeys[lesson.version] = append(lessonKeys[lesson.version], lessonKey)
	}
	if err := rows.Err(); err != nil {
		problem(w, err)
		return
	}
	rows.Close()
	overviews := map[int64]*freePreviewOverview{}
	for version, keys := range lessonKeys {
		overview, err := h.previewOverview(r.Context(), course, version, keys)
		if err != nil {
			problem(w, err)
			return
		}
		overviews[version] = &overview
	}
	for i := range out {
		out[i].Overview = overviews[out[i].version]
	}
	respond(w, http.StatusOK, out)
}
