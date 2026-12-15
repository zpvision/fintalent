package academy

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
)

const freePreviewLimit = 3

var (
	previewVideoID   = regexp.MustCompile("^[A-Za-z0-9_-]+$")
	previewNumericID = regexp.MustCompile("^[0-9]+$")
	previewRutubeID  = regexp.MustCompile("^[a-fA-F0-9]{32}$")
)

func publicVideoURL(raw string) (string, error) {
	u, err := url.Parse(raw)
	invalid := inputError{"Видео недоступно для бесплатного просмотра. Используйте публичную ссылку поддерживаемого видеосервиса или загрузите видео в FinTalent."}
	if err != nil || !validURL(raw) || u.Port() != "" || u.Fragment != "" || u.RawPath != "" || u.ForceQuery {
		return "", invalid
	}
	q, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return "", invalid
	}
	route := strings.Split(strings.TrimPrefix(strings.TrimSuffix(u.Path, "/"), "/"), "/")
	switch strings.ToLower(u.Host) {
	case "rutube.ru", "www.rutube.ru":
		if q.Has("p") {
			return "", inputError{"В уроке используется закрытое видео Rutube с ключом доступа. Чтобы сделать урок ознакомительным, замените видео на публичное или загрузите его непосредственно в FinTalent"}
		}
		if len(q) == 0 && len(route) == 2 && route[0] == "video" && previewRutubeID.MatchString(route[1]) {
			return "https://rutube.ru/play/embed/" + route[1], nil
		}
		if len(q) == 0 && len(route) == 3 && route[0] == "play" && route[1] == "embed" && previewRutubeID.MatchString(route[2]) {
			return "https://rutube.ru/play/embed/" + route[2], nil
		}
	case "youtube.com", "www.youtube.com":
		if len(route) == 1 && route[0] == "watch" && len(q) == 1 && len(q["v"]) == 1 && len(q.Get("v")) == 11 && previewVideoID.MatchString(q.Get("v")) {
			return "https://www.youtube-nocookie.com/embed/" + q.Get("v"), nil
		}
		if len(q) == 0 && len(route) == 2 && route[0] == "embed" && len(route[1]) == 11 && previewVideoID.MatchString(route[1]) {
			return "https://www.youtube-nocookie.com/embed/" + route[1], nil
		}
	case "youtu.be":
		if len(q) == 0 && len(route) == 1 && len(route[0]) == 11 && previewVideoID.MatchString(route[0]) {
			return "https://www.youtube-nocookie.com/embed/" + route[0], nil
		}
	case "vimeo.com":
		if len(q) == 0 && len(route) == 1 && previewNumericID.MatchString(route[0]) {
			return "https://player.vimeo.com/video/" + route[0], nil
		}
	case "player.vimeo.com":
		if len(q) == 0 && len(route) == 2 && route[0] == "video" && previewNumericID.MatchString(route[1]) {
			return "https://player.vimeo.com/video/" + route[1], nil
		}
	}
	return "", invalid
}

func previewExternalSources(l Lesson, confirmed bool) ([]string, error) {
	sources := []string{}
	for _, b := range l.Blocks {
		if b.Type != "video" || b.Data.URL == "" {
			continue
		}
		source, err := publicVideoURL(b.Data.URL)
		if err != nil {
			return nil, err
		}
		if !confirmed {
			return nil, inputError{"Подтвердите, что внешние видео урока доступны без приватных ключей и токенов"}
		}
		sources = append(sources, source)
	}
	return sources, nil
}

func checkPreviewLesson(l Lesson, confirmed bool, allowed []string) error {
	sources, err := previewExternalSources(l, confirmed)
	if err != nil {
		return err
	}
	for _, source := range sources {
		if !slices.Contains(allowed, source) {
			return inputError{"Источник внешнего видео изменился. Отключите ознакомительный доступ, сохраните и опубликуйте правки, затем подтвердите новые публичные видео"}
		}
	}
	return nil
}

func previewLesson(p Program, key string) (Lesson, bool) {
	for _, m := range p.Modules {
		for _, l := range m.Lessons {
			if l.Key == key {
				return l, true
			}
		}
	}
	return Lesson{}, false
}

// The course row is already locked by all callers. Removing a lesson clears
// its grant without losing its public ID or historical analytics.
func checkPreviewDraft(ctx context.Context, tx *sql.Tx, version int64, program Program) error {
	rows, err := tx.QueryContext(ctx, `SELECT id,lesson_key,external_confirmed,external_sources FROM academy_free_previews WHERE version_id=$1 AND enabled`, version)
	if err != nil {
		return err
	}
	defer rows.Close()
	var removed []string
	for rows.Next() {
		var id, key string
		var confirmed bool
		var raw []byte
		if err = rows.Scan(&id, &key, &confirmed, &raw); err != nil {
			return err
		}
		l, ok := previewLesson(program, key)
		if !ok {
			removed = append(removed, id)
			continue
		}
		var sources []string
		if err = json.Unmarshal(raw, &sources); err != nil {
			return err
		}
		if err = checkPreviewLesson(l, confirmed, sources); err != nil {
			return err
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	rows.Close()
	if len(removed) > 0 {
		if _, err = tx.ExecContext(ctx, `UPDATE academy_free_previews SET enabled=false WHERE id=ANY($1)`, removed); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM academy_free_preview_tariffs WHERE preview_id=ANY($1)`, removed)
	}
	return err
}

func (h *Handler) previewSettings(w http.ResponseWriter, r *http.Request, course, actor int64) {
	ctx := r.Context()
	switch r.Method {
	case http.MethodGet:
		var raw json.RawMessage
		err := h.db.QueryRowContext(ctx, `SELECT jsonb_build_object('limit',$2::integer,'pricing_mode',c.pricing_mode,
   'tariffs',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'title',title) ORDER BY sort_order,id) FROM course_tariffs WHERE course_id=c.id AND c.pricing_mode='tariffs'),'[]'),
   'lessons',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.id,'version_id',p.version_id,'lesson_key',p.lesson_key,'external_confirmed',p.external_confirmed,
   'public', EXISTS(SELECT 1 FROM academy_public_previews v WHERE v.id=p.id),
   'tariff_ids',COALESCE((SELECT jsonb_agg(tariff_id ORDER BY tariff_id) FROM academy_free_preview_tariffs WHERE preview_id=p.id),'[]')))
   FROM academy_free_previews p WHERE p.course_id=c.id AND p.enabled),'[]')) FROM courses c WHERE c.id=$1`, course, freePreviewLimit).Scan(&raw)
		if err != nil {
			problem(w, err)
			return
		}
		respond(w, 200, raw)
	case http.MethodPut:
		var in struct {
			Version   int64   `json:"version_id"`
			Lesson    string  `json:"lesson_key"`
			Enabled   bool    `json:"enabled"`
			Tariffs   []int64 `json:"tariff_ids"`
			Confirmed bool    `json:"external_confirmed"`
		}
		if !decode(w, r, &in) {
			return
		}
		if !keyPattern.MatchString(in.Lesson) || in.Version < 1 || len(in.Tariffs) > 4 {
			fail(w, 400, "Некорректные настройки урока")
			return
		}
		tx, err := h.db.BeginTx(ctx, nil)
		if err != nil {
			problem(w, err)
			return
		}
		defer tx.Rollback()
		draft, err := lockVersionDraft(ctx, tx, course, in.Version, actor)
		if err != nil {
			problem(w, err)
			return
		}
		l, ok := previewLesson(draft.Program, in.Lesson)
		if !ok {
			problem(w, sql.ErrNoRows)
			return
		}
		if err = savePreviewSetting(ctx, tx, course, in.Version, l, in.Enabled, in.Confirmed, in.Tariffs); err != nil {
			problem(w, err)
			return
		}
		if err = tx.Commit(); err != nil {
			problem(w, err)
			return
		}
		respond(w, 200, map[string]bool{"saved": true})
	default:
		fail(w, 405, "Метод не поддерживается")
	}
}

func validatePreviewVideos(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		fail(w, 405, "Метод не поддерживается")
		return
	}
	var in struct {
		URLs []string `json:"urls"`
	}
	if !decode(w, r, &in) {
		return
	}
	if len(in.URLs) > 100 {
		problem(w, ErrInvalid)
		return
	}
	for _, value := range in.URLs {
		if _, err := publicVideoURL(value); err != nil {
			problem(w, err)
			return
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

func savePreviewSetting(ctx context.Context, tx *sql.Tx, course, version int64, l Lesson, enabled, confirmed bool, tariffs []int64) error {
	if !enabled {
		_, err := tx.ExecContext(ctx, `WITH disabled AS (UPDATE academy_free_previews SET enabled=false WHERE version_id=$1 AND lesson_key=$2 RETURNING id)
   DELETE FROM academy_free_preview_tariffs WHERE preview_id IN(SELECT id FROM disabled)`, version, l.Key)
		return err
	}
	sources, err := previewExternalSources(l, confirmed)
	if err != nil {
		return err
	}
	approved, err := json.Marshal(sources)
	if err != nil {
		return err
	}
	var published []byte
	err = tx.QueryRowContext(ctx, `SELECT r.content FROM academy_program_revision_heads h
 JOIN academy_program_revisions r ON r.id=h.published_revision_id WHERE h.version_id=$1`, version).Scan(&published)
	if err != nil && err != sql.ErrNoRows {
		return err
	}
	if err == nil {
		var p Program
		if err = json.Unmarshal(published, &p); err != nil {
			return err
		}
		if old, ok := previewLesson(p, l.Key); ok && old.Status == "published" {
			if err = checkPreviewLesson(old, confirmed, sources); err != nil {
				return err
			}
		}
	}
	var mode string
	var count int
	var eligible bool
	err = tx.QueryRowContext(ctx, `SELECT pricing_mode,
  (SELECT count(*) FROM academy_free_previews WHERE course_id=$1 AND enabled AND (version_id,lesson_key)<>($2,$3)),
  NOT EXISTS(SELECT 1 FROM academy_cohorts WHERE program_version_id=$2)
  FROM courses WHERE id=$1`, course, version, l.Key).Scan(&mode, &count, &eligible)
	if err != nil {
		return err
	}
	if !eligible || !l.SelfPaced {
		return inputError{"Для ознакомительного доступа выберите урок самостоятельной программы, версия которой не используется в потоках"}
	}
	if count >= freePreviewLimit {
		return inputError{"Достигнут лимит бесплатных ознакомительных уроков. Чтобы открыть этот урок, отключите бесплатный доступ у одного из других уроков"}
	}
	if mode == "single" {
		tariffs = nil
	} else {
		if len(tariffs) == 0 {
			return inputError{"Выберите хотя бы один тариф курса"}
		}
		var found int
		if err = tx.QueryRowContext(ctx, `SELECT count(*) FROM course_tariffs WHERE course_id=$1 AND id=ANY($2)`, course, tariffs).Scan(&found); err != nil {
			return err
		}
		if found != len(tariffs) {
			return inputError{"Выберите действующие тарифы этого курса без повторов"}
		}
	}
	var id string
	if err = tx.QueryRowContext(ctx, `INSERT INTO academy_free_previews(id,course_id,version_id,lesson_key,enabled,external_confirmed,title,external_sources)
  VALUES($1,$2,$3,$4,true,$5,$6,$7) ON CONFLICT(version_id,lesson_key) DO UPDATE SET enabled=true,external_confirmed=EXCLUDED.external_confirmed,title=EXCLUDED.title,external_sources=EXCLUDED.external_sources
  RETURNING id`, Key(), course, version, l.Key, confirmed, l.Title, string(approved)).Scan(&id); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM academy_free_preview_tariffs WHERE preview_id=$1`, id); err != nil {
		return err
	}
	if len(tariffs) > 0 {
		_, err = tx.ExecContext(ctx, `INSERT INTO academy_free_preview_tariffs(course_id,preview_id,tariff_id)
   SELECT $1,$2,t FROM unnest($3::bigint[]) AS t`, course, id, tariffs)
	}
	return err
}
