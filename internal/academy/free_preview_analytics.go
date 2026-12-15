package academy

import (
	"FinTalent/internal/courses"
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"regexp"
	"time"
)

var previewViewID = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")

func (h *Handler) recordFreePreviewEvent(w http.ResponseWriter, r *http.Request) {
	if courses.IsCoursePreviewBot(r) {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	var in struct {
		Kind string `json:"kind"`
		View string `json:"view"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	if !decode(w, r, &in) {
		return
	}
	if !previewViewID.MatchString(in.View) || !oneOf(in.Kind, "open", "play", "cta") {
		fail(w, 400, "Некорректное событие просмотра")
		return
	}
	p, err := h.loadPublicPreview(r, r.PathValue("id"))
	if err != nil {
		problem(w, err)
		return
	}
	if in.Kind == "play" {
		managedVideo := false
		for _, b := range p.blocks {
			if b.Type == "video" && b.Data.AssetID > 0 && b.Data.URL == "" {
				managedVideo = true
				break
			}
		}
		if !managedVideo {
			w.WriteHeader(http.StatusNoContent)
			return
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	var user any
	var guest any
	if h.user != nil {
		if id, err := h.user(r); err == nil && id > 0 {
			user = id
		}
	}
	tx, err := h.db.BeginTx(ctx, nil)
	if err != nil {
		problem(w, err)
		return
	}
	defer tx.Rollback()
	var cookie func(http.ResponseWriter)
	if user == nil {
		var hash string
		hash, cookie, err = courses.FreePreviewGuest(ctx, tx, r)
		if err != nil {
			problem(w, err)
			return
		}
		if hash == "" {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		guest = hash
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO academy_free_preview_events(course_id,preview_id,view_id,kind,user_id,guest_hash)
  SELECT p.course_id,p.id,$2,$3,$4,$5 FROM academy_public_previews p WHERE p.id=$1
  AND ($3='open' OR EXISTS(SELECT 1 FROM academy_free_preview_events e
   WHERE e.preview_id=p.id AND e.view_id=$2 AND e.kind='open'
   AND e.user_id IS NOT DISTINCT FROM $4::bigint AND e.guest_hash IS NOT DISTINCT FROM $5::text))
  ON CONFLICT DO NOTHING`, p.ID, in.View, in.Kind, user, guest)
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		problem(w, err)
		return
	}
	if cookie != nil {
		cookie(w)
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) freePreviewAnalytics(w http.ResponseWriter, r *http.Request, course, actor int64) {
	if r.Method != http.MethodGet {
		fail(w, 405, "Метод не поддерживается")
		return
	}
	if !h.courseOwner(r, course, actor) && !administrative(r.Context()) {
		problem(w, sql.ErrNoRows)
		return
	}
	f, err := parseAnalyticsFilters(r.URL.Query(), time.Now())
	if err != nil {
		analyticsProblem(w, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	var raw json.RawMessage
	err = h.db.QueryRowContext(ctx, `WITH views AS (
  SELECT e.preview_id,e.view_id,COALESCE('u:'||e.user_id,'u:'||g.claimed_by,'g:'||e.guest_hash) AS visitor
   FROM academy_free_preview_events e LEFT JOIN course_referral_guests g ON g.token_hash=e.guest_hash
   WHERE e.course_id=$1 AND e.kind='open' AND e.occurred_at >= $2 AND e.occurred_at < $3
 ), view_funnel AS (
  SELECT v.*,
   EXISTS(SELECT 1 FROM academy_free_preview_events e WHERE e.preview_id=v.preview_id AND e.view_id=v.view_id AND e.kind='play') AS played,
   EXISTS(SELECT 1 FROM academy_free_preview_events e WHERE e.preview_id=v.preview_id AND e.view_id=v.view_id AND e.kind='cta') AS clicked,
   EXISTS(SELECT 1 FROM academy_free_preview_conversions c WHERE c.preview_id=v.preview_id AND c.view_id=v.view_id) AS applied,
   EXISTS(SELECT 1 FROM academy_free_preview_conversions c JOIN course_interests i ON i.id=c.interest_id
    WHERE c.preview_id=v.preview_id AND c.view_id=v.view_id AND i.paid_at IS NOT NULL) AS paid
  FROM views v
 ), stats AS (
  SELECT preview_id,count(*) AS opens,count(DISTINCT visitor) AS visitors,
   count(*) FILTER(WHERE played) AS plays,count(*) FILTER(WHERE clicked) AS clicks,
   count(*) FILTER(WHERE applied) AS applications,count(*) FILTER(WHERE paid) AS payments
  FROM view_funnel GROUP BY GROUPING SETS ((preview_id),())
 ), lessons AS (
  SELECT p.id,COALESCE(v.title,p.title) AS title,COALESCE(s.opens,0) AS opens,COALESCE(s.visitors,0) AS visitors,
   COALESCE(s.plays,0) AS plays,COALESCE(s.clicks,0) AS clicks,
   COALESCE(s.applications,0) AS applications,COALESCE(s.payments,0) AS payments,
   COALESCE((SELECT jsonb_agg(t.title ORDER BY t.sort_order,t.id) FROM academy_free_preview_tariffs a
    JOIN course_tariffs t ON t.id=a.tariff_id WHERE a.preview_id=p.id),'[]') AS tariffs
  FROM academy_free_previews p LEFT JOIN stats s ON s.preview_id=p.id
  LEFT JOIN academy_public_previews v ON v.id=p.id
  WHERE p.course_id=$1 AND (p.enabled OR s.opens>0)
 )
 SELECT jsonb_build_object('section','free-previews','data',(SELECT to_jsonb(s) FROM stats s WHERE preview_id IS NULL),
  'rows',COALESCE((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.opens DESC,l.title,l.id) FROM lessons l),'[]'),
  'notes',jsonb_build_array('Период применяется к открытиям уроков. Переходы, заявки и подтверждённые оплаты привязаны к этим открытиям.'))`,
		course, f.from, f.until).Scan(&raw)
	if err != nil {
		analyticsProblem(w, err)
		return
	}
	respond(w, 200, raw)
}
