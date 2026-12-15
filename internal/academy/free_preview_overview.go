package academy

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
)

const freePreviewVisitor = `COALESCE('u:'||e.user_id,'u:'||g.claimed_by,'g:'||e.guest_hash)`

type freePreviewOverview struct {
	RemainingModules int `json:"remaining_modules"`
	RemainingLessons int `json:"remaining_lessons"`
	Viewers          int `json:"viewers"`
}

func (h *Handler) previewOverview(ctx context.Context, course, version int64, lessonKeys []string) (freePreviewOverview, error) {
	var out freePreviewOverview
	err := h.db.QueryRowContext(ctx, `
 SELECT count(DISTINCT m->>'key'),count(*),(
   SELECT count(DISTINCT `+freePreviewVisitor+`) FROM academy_free_preview_events e
   LEFT JOIN course_referral_guests g ON g.token_hash=e.guest_hash
   WHERE e.course_id=$1 AND e.kind='open'
 )
 FROM academy_program_versions v
 JOIN academy_course_programs p ON p.id=v.program_id AND p.course_id=$1
 JOIN academy_program_revision_heads h ON h.version_id=v.id
 JOIN academy_program_revisions r ON r.id=h.published_revision_id AND r.version_id=v.id
 CROSS JOIN LATERAL jsonb_array_elements(r.content->'modules') m
 CROSS JOIN LATERAL jsonb_array_elements(m->'lessons') l
 WHERE v.id=$2 AND m->>'status'='published' AND l->>'status'='published'
 AND l->>'key' <> ALL($3::text[])`, course, version, lessonKeys).Scan(
		&out.RemainingModules, &out.RemainingLessons, &out.Viewers)
	return out, err
}

func (h *Handler) publicPreviewOverview(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	id := r.PathValue("id")
	if !keyPattern.MatchString(id) {
		problem(w, sql.ErrNoRows)
		return
	}
	var course, version int64
	var raw []byte
	err := h.db.QueryRowContext(r.Context(), `
 SELECT p.course_id,p.version_id,to_jsonb(ARRAY(
   SELECT lesson_key FROM academy_public_previews WHERE course_id=p.course_id AND version_id=p.version_id
 ))
 FROM academy_public_previews p WHERE p.id=$1`, id).Scan(&course, &version, &raw)
	if err != nil {
		problem(w, err)
		return
	}
	var keys []string
	if err := json.Unmarshal(raw, &keys); err != nil {
		problem(w, err)
		return
	}
	out, err := h.previewOverview(r.Context(), course, version, keys)
	if err != nil {
		problem(w, err)
		return
	}
	respond(w, http.StatusOK, out)
}
