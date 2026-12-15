package academy

import (
	"FinTalent/internal/objectstorage"
	"database/sql"
	"encoding/json"
	"fmt"
	"html"
	"html/template"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/microcosm-cc/bluemonday"
)

type publicPreview struct {
	ID          string  `json:"id"`
	Slug        string  `json:"slug"`
	CourseTitle string  `json:"course_title"`
	Title       string  `json:"title"`
	Description string  `json:"description"`
	Tariffs     []int64 `json:"tariff_ids"`
	program     int64
	lessonKey   string
	blocks      []Block
	mediaBase   string
}

type publicPreviewBlock struct {
	Type    string      `json:"type"`
	Text    string      `json:"text,omitempty"`
	Rich    []RichBlock `json:"rich,omitempty"`
	URL     string      `json:"url,omitempty"`
	Caption string      `json:"caption,omitempty"`
}

var previewText = func() *bluemonday.Policy {
	p := bluemonday.StrictPolicy()
	p.AllowElements("b", "strong", "i", "em", "u", "code", "mark", "br")
	return p
}()

var previewTextURL = regexp.MustCompile(`(?i)https?://[^\s<>"']+`)
var previewPlainText = bluemonday.StrictPolicy()

// Keep credentials out of author text as well as dedicated media fields.
// Public text does not need parameters from copied access or download links.
func publicPreviewText(value string) string {
	return previewTextURL.ReplaceAllStringFunc(value, func(raw string) string {
		u, err := url.Parse(html.UnescapeString(raw))
		if err != nil || u.User != nil {
			return "[ссылка скрыта]"
		}
		switch strings.ToLower(u.Hostname()) {
		case "rutube.ru", "www.rutube.ru", "vimeo.com", "player.vimeo.com", "youtube.com", "www.youtube.com", "youtu.be":
			if _, err := publicVideoURL(u.String()); err != nil {
				return "[ссылка скрыта]"
			}
		default:
			if u.RawQuery != "" || u.Fragment != "" {
				return "[ссылка скрыта]"
			}
		}
		return raw
	})
}

func publicPreviewInline(value string) string {
	inline := previewText.Sanitize(value)
	plain := previewPlainText.Sanitize(inline)
	if redacted := publicPreviewText(plain); redacted != plain {
		return redacted
	}
	return inline
}

func (h *Handler) loadPublicPreview(r *http.Request, id string) (*publicPreview, error) {
	if !keyPattern.MatchString(id) {
		return nil, sql.ErrNoRows
	}
	p := &publicPreview{}
	var raw, tariffs, sources []byte
	var confirmed bool
	err := h.db.QueryRowContext(r.Context(), `SELECT id,slug,course_title,title,COALESCE(description,''),to_jsonb(tariff_ids),program_id,lesson_key,blocks,external_confirmed,external_sources
  FROM academy_public_previews WHERE id=$1`, id).Scan(&p.ID, &p.Slug, &p.CourseTitle, &p.Title, &p.Description, &tariffs, &p.program, &p.lessonKey, &raw, &confirmed, &sources)
	if err != nil {
		return nil, err
	}
	if err = json.Unmarshal(tariffs, &p.Tariffs); err != nil {
		return nil, err
	}
	p.blocks, err = parsePreviewMaterials(raw, sources, confirmed)
	if err != nil {
		return nil, err
	}
	p.Title = publicPreviewText(p.Title)
	p.CourseTitle = publicPreviewText(p.CourseTitle)
	p.Description = publicPreviewText(p.Description)
	return p, nil
}

func parsePreviewMaterials(raw, sources []byte, confirmed bool) ([]Block, error) {
	var blocks []Block
	var allowed []string
	if err := json.Unmarshal(raw, &blocks); err != nil {
		return nil, err
	}
	if err := json.Unmarshal(sources, &allowed); err != nil {
		return nil, err
	}
	if checkPreviewLesson(Lesson{Blocks: blocks}, confirmed, allowed) != nil {
		return nil, sql.ErrNoRows
	}
	return blocks, nil
}

func (h *Handler) publicPreviewList(w http.ResponseWriter, r *http.Request) {
	rows, err := h.db.QueryContext(r.Context(), `SELECT id,title,to_jsonb(tariff_ids) FROM academy_public_previews
  WHERE slug=$1 ORDER BY version_id DESC,module_order,lesson_order,id`, r.PathValue("slug"))
	if err != nil {
		problem(w, err)
		return
	}
	defer rows.Close()
	type listing struct {
		ID      string          `json:"id"`
		Title   string          `json:"title"`
		Tariffs json.RawMessage `json:"tariff_ids"`
	}
	list := []listing{}
	for rows.Next() {
		var item listing
		if err := rows.Scan(&item.ID, &item.Title, &item.Tariffs); err != nil {
			problem(w, err)
			return
		}
		item.Title = publicPreviewText(item.Title)
		list = append(list, item)
	}
	if err := rows.Err(); err != nil {
		problem(w, err)
		return
	}
	respond(w, 200, list)
}

func (p *publicPreview) materials() []publicPreviewBlock {
	mediaBase := p.mediaBase
	if mediaBase == "" {
		mediaBase = "/api/public/course-previews/" + p.ID + "/media/"
	}
	out := make([]publicPreviewBlock, 0, len(p.blocks))
	for _, b := range p.blocks {
		item := publicPreviewBlock{Type: b.Type}
		switch b.Type {
		case "text":
			item.Text = publicPreviewInline(b.Data.Text)
			for _, in := range b.Data.Rich {
				rich := RichBlock{Type: in.Type, Text: publicPreviewInline(in.Text)}
				for _, text := range in.Items {
					rich.Items = append(rich.Items, publicPreviewInline(text))
				}
				for _, row := range in.Rows {
					var cells []string
					for _, text := range row {
						cells = append(cells, publicPreviewInline(text))
					}
					rich.Rows = append(rich.Rows, cells)
				}
				item.Rich = append(item.Rich, rich)
			}
		case "image", "video":
			item.Caption = publicPreviewText(b.Data.Caption)
			if b.Type == "video" && b.Data.URL != "" {
				item.Type = "embed"
				item.URL, _ = publicVideoURL(b.Data.URL)
			} else if b.Data.AssetID > 0 {
				item.URL = mediaBase + strconv.FormatInt(b.Data.AssetID, 10)
			}
			if item.URL == "" {
				continue
			}
		default:
			continue
		}
		out = append(out, item)
	}
	return out
}

func (h *Handler) previewCourseSlug(r *http.Request, id string) string {
	var slug string
	_ = h.db.QueryRowContext(r.Context(), `SELECT c.slug FROM academy_free_previews p JOIN courses c ON c.id=p.course_id
 JOIN users u ON u.id=c.owner_id WHERE p.id=$1 AND c.status='published' AND NOT u.is_blocked
 AND EXISTS(SELECT 1 FROM course_access_settings WHERE id=true AND public_access)`, id).Scan(&slug)
	return slug
}

func (h *Handler) publicPreviewDetail(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	p, err := h.loadPublicPreview(r, id)
	if err == sql.ErrNoRows {
		respond(w, 404, map[string]string{"error": "Этот ознакомительный урок больше недоступен", "slug": h.previewCourseSlug(r, id)})
		return
	}
	if err != nil {
		problem(w, err)
		return
	}
	respond(w, 200, struct {
		*publicPreview
		Materials []publicPreviewBlock `json:"materials"`
	}{p, p.materials()})
}

func (h *Handler) PublicPreviewPage(index func(http.ResponseWriter, *http.Request, string, int)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Robots-Tag", "noindex")
		title, description := "Ознакомительный урок · FinTalent", "Этот ознакомительный урок больше недоступен"
		status := http.StatusNotFound
		if p, err := h.loadPublicPreview(r, r.PathValue("id")); err == nil {
			title = p.Title + " · " + p.CourseTitle + " · FinTalent"
			description = "Бесплатный ознакомительный урок курса «" + p.CourseTitle + "»"
			status = http.StatusOK
		} else if err != sql.ErrNoRows {
			status = http.StatusServiceUnavailable
		}
		meta := fmt.Sprintf("<title>%s</title><meta name=\"description\" content=\"%s\"><meta property=\"og:title\" content=\"%s\"><meta property=\"og:description\" content=\"%s\"><meta property=\"og:type\" content=\"website\">",
			template.HTMLEscapeString(title), template.HTMLEscapeString(description), template.HTMLEscapeString(title), template.HTMLEscapeString(description))
		if status == http.StatusOK {
			meta += fmt.Sprintf("<meta property=\"og:url\" content=\"%s\">", template.HTMLEscapeString(h.base+r.URL.Path))
		}
		index(w, r, meta, status)
	}
}

func previewByteRange(value string, size int64) (start, end int64, ok bool) {
	if size <= 0 || !strings.HasPrefix(value, "bytes=") {
		return 0, 0, false
	}
	first, last, ok := strings.Cut(strings.TrimPrefix(value, "bytes="), "-")
	if !ok {
		return 0, 0, false
	}
	read := func(s string) (int64, bool) {
		if s == "" || strings.Trim(s, "0123456789") != "" {
			return 0, false
		}
		n, err := strconv.ParseInt(s, 10, 64)
		return n, err == nil
	}
	end = size - 1
	if first == "" {
		n, ok := read(last)
		if !ok || n <= 0 {
			return 0, 0, false
		}
		return max(0, size-n), end, true
	}
	start, ok = read(first)
	if !ok || start >= size {
		return 0, 0, false
	}
	if last != "" {
		n, ok := read(last)
		if !ok || n < start {
			return 0, 0, false
		}
		end = min(n, end)
	}
	return start, end, true
}

func (h *Handler) publicPreviewMedia(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	id, err := strconv.ParseInt(r.PathValue("asset"), 10, 64)
	if err != nil || id <= 0 {
		http.NotFound(w, r)
		return
	}
	p, err := h.loadPublicPreview(r, r.PathValue("id"))
	if err != nil {
		problem(w, err)
		return
	}
	kind := ""
	for _, b := range p.blocks {
		if b.Data.AssetID == id && (b.Type == "image" || b.Type == "video" && b.Data.URL == "") {
			kind = b.Type
			break
		}
	}
	if kind == "" {
		http.NotFound(w, r)
		return
	}
	var key, driver, mimeType string
	var size int64
	err = h.db.QueryRowContext(r.Context(), `SELECT a.storage_key,a.storage_driver,a.mime,a.size FROM academy_media_assets a
  JOIN academy_public_previews p ON p.program_id=a.program_id AND p.id=$2
  JOIN academy_asset_links x ON x.asset_id=a.id AND x.program_id=a.program_id AND x.entity_key=p.lesson_key
  WHERE a.id=$1::bigint AND a.deleted_at IS NULL AND a.submission_id IS NULL
  AND EXISTS(SELECT 1 FROM jsonb_array_elements(p.blocks) b WHERE b->>'type'=$3
   AND b->'data'->>'asset_id'=($1::bigint)::text AND ($3='image' OR COALESCE(b->'data'->>'url','')=''))`, id, p.ID, kind).Scan(&key, &driver, &mimeType, &size)
	if err != nil {
		problem(w, err)
		return
	}
	if (kind == "video" && mimeType != "video/mp4") || (kind == "image" && !oneOf(mimeType, "image/jpeg", "image/png", "image/webp", "image/gif")) {
		http.NotFound(w, r)
		return
	}
	store, err := h.store(driver)
	if err != nil {
		h.storageFailure(w)
		return
	}
	h.streamPublicPreview(w, r, store, driver, objectKey(driver, key), mimeType, size)
}

func (h *Handler) streamPublicPreview(w http.ResponseWriter, r *http.Request, store objectstorage.Store, driver, object, mimeType string, size int64) {
	select {
	case h.previewStreams <- struct{}{}:
		defer func() { <-h.previewStreams }()
	default:
		w.Header().Set("Retry-After", "2")
		fail(w, 503, "Видео временно недоступно")
		return
	}
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("X-Accel-Buffering", "no")
	if driver == "local" {
		reader, _, err := store.Open(r.Context(), object, "")
		if err != nil {
			h.storageFailure(w)
			return
		}
		defer reader.Close()
		seeker, ok := reader.(io.ReadSeeker)
		if !ok {
			h.storageFailure(w)
			return
		}
		http.ServeContent(w, r, "", time.Time{}, seeker)
		return
	}
	status := http.StatusOK
	length := size
	requested := ""
	contentRange := ""
	if value := r.Header.Get("Range"); value != "" && r.Header.Get("If-Range") == "" {
		start, end, ok := previewByteRange(value, size)
		if !ok {
			w.Header().Set("Content-Range", fmt.Sprintf("bytes */%d", size))
			w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
			return
		}
		length = end - start + 1
		requested = fmt.Sprintf("bytes=%d-%d", start, end)
		contentRange = fmt.Sprintf("bytes %d-%d/%d", start, end, size)
		status = http.StatusPartialContent
	}
	if r.Method == http.MethodHead {
		w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
		w.WriteHeader(http.StatusOK)
		return
	}
	reader, info, err := store.Open(r.Context(), object, requested)
	if err != nil {
		h.storageFailure(w)
		return
	}
	defer reader.Close()
	if info.Size != length {
		h.storageFailure(w)
		return
	}
	if contentRange != "" {
		w.Header().Set("Content-Range", contentRange)
	}
	w.Header().Set("Content-Length", strconv.FormatInt(length, 10))
	w.WriteHeader(status)
	_, _ = io.CopyN(w, reader, length)
}
