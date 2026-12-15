package main

import (
	"FinTalent/internal/academy"
	"FinTalent/internal/courses"
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
)

func TestAcademyFreePreviewIsolatedPostgres(t *testing.T) {
	f := newAcademyFocusedFixture(t)
	f.Handler.SetPaidInvitationEnqueuer(enqueueAcademyPaidInvitation)
	courses.New(f.DB, func(r *http.Request) (int64, error) {
		return strconv.ParseInt(r.Header.Get("X-Test-User"), 10, 64)
	}, func(*http.Request) bool { return false }).Register(f.Mux)
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.DB.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	scalar := func(query string, args ...any) int64 {
		t.Helper()
		var value int64
		if err := f.DB.QueryRow(query, args...).Scan(&value); err != nil {
			t.Fatal(err)
		}
		return value
	}
	issue := func(method, path string, actor int64, body any, headers map[string]string) *httptest.ResponseRecorder {
		raw, _ := json.Marshal(body)
		r := httptest.NewRequest(method, path, bytes.NewReader(raw))
		if actor > 0 {
			r.Header.Set("X-Test-User", strconv.FormatInt(actor, 10))
		}
		for key, value := range headers {
			r.Header.Set(key, value)
		}
		w := httptest.NewRecorder()
		f.Mux.ServeHTTP(w, r)
		return w
	}
	request := func(method, path string, actor int64, body any, status int) *httptest.ResponseRecorder {
		t.Helper()
		w := issue(method, path, actor, body, nil)
		if w.Code != status {
			t.Fatalf("%s %s: got %d want %d: %s", method, path, w.Code, status, w.Body.String())
		}
		return w
	}
	exec(`UPDATE courses SET status='published',price=123000 WHERE id=$1`, f.Course)
	exec(`UPDATE course_access_settings SET public_access=true WHERE id=true`)
	base := fmt.Sprintf("/api/academy/courses/%d", f.Course)
	editor := fmt.Sprintf("%s/versions/%d", base, f.Version)
	settings := base + "/free-previews"
	var p academy.Program
	request("GET", settings, f.Owner, nil, 200)
	if err := json.Unmarshal(request("GET", editor+"/draft", f.Owner, nil, 200).Body.Bytes(), &p); err != nil {
		t.Fatal(err)
	}
	p.Modules[0].Lessons[0].FreePreview = true
	for i := 1; i < 5; i++ {
		lesson := academy.NewLesson()
		lesson.Title = fmt.Sprint("Preview lesson ", i+1)
		lesson.Status = "published"
		lesson.Blocks = []academy.Block{{Key: academy.Key(), Type: "text", Data: academy.BlockData{Text: "Published lesson text"}}}
		p.Modules[0].Lessons = append(p.Modules[0].Lessons, lesson)
	}
	ls := p.Modules[0].Lessons
	const video = "425213cb998dbf67aee80c6d42be0a4f"
	ls[4].Blocks = append(ls[4].Blocks, academy.Block{Key: academy.Key(), Type: "video", Data: academy.BlockData{URL: "https://rutube.ru/video/" + video}})
	asset := scalar(`INSERT INTO academy_media_assets(program_id,entity_key,storage_key,name,mime,size,created_by) VALUES($1,$2,'test-preview-video','video.mp4','video/mp4',10,$3) RETURNING id`, f.Program, ls[0].Key, f.Owner)
	exec(`INSERT INTO academy_asset_links(asset_id,program_id,entity_key) VALUES($1,$2,$3)`, asset, f.Program, ls[0].Key)
	if err := os.WriteFile(filepath.Join(f.Root, "test-preview-video"), []byte("0123456789"), 0600); err != nil {
		t.Fatal(err)
	}
	ls[0].Blocks = append(ls[0].Blocks, academy.Block{Key: academy.Key(), Type: "video", Data: academy.BlockData{AssetID: asset}})
	save := func(status int) {
		t.Helper()
		w := request("PUT", editor+"/draft", f.Owner, p, status)
		if status == 200 {
			if err := json.Unmarshal(w.Body.Bytes(), &p); err != nil {
				t.Fatal(err)
			}
		}
	}
	publish := func(status int) {
		t.Helper()
		request("POST", editor+"/publish", f.Owner, map[string]any{"revision": p.Revision, "acknowledge_warnings": true}, status)
	}
	save(200)
	saveBody := func(key string, enabled bool, tariffs ...int64) map[string]any {
		return map[string]any{"version_id": f.Version, "lesson_key": key, "enabled": enabled, "tariff_ids": tariffs}
	}
	publicList := "/api/public/course-previews/by-course/stage-e"
	if got := request("GET", publicList, 0, nil, 200).Body.String(); strings.TrimSpace(got) != "[]" {
		t.Fatalf("historical flag became public: %s", got)
	}
	request("PUT", settings, f.Student, saveBody(ls[0].Key, true), 404)
	request("PUT", settings, f.Owner, saveBody(ls[0].Key, true), 200)
	if got := request("GET", publicList, 0, nil, 200).Body.String(); strings.TrimSpace(got) != "[]" {
		t.Fatalf("unpublished revision became public: %s", got)
	}
	publish(200)
	request("PUT", settings, f.Owner, saveBody(ls[1].Key, true), 200)
	var wg sync.WaitGroup
	statuses := make(chan int, 2)
	for _, key := range []string{ls[2].Key, ls[3].Key} {
		wg.Add(1)
		go func() { defer wg.Done(); statuses <- issue("PUT", settings, f.Owner, saveBody(key, true), nil).Code }()
	}
	wg.Wait()
	close(statuses)
	hits := map[int]int{}
	for status := range statuses {
		hits[status]++
	}
	if hits[200] != 1 || hits[400] != 1 {
		t.Fatalf("concurrent saves: %v", hits)
	}
	external := saveBody(ls[4].Key, true)
	external["external_confirmed"] = true
	request("PUT", settings, f.Owner, external, 400)
	request("PUT", settings, f.Owner, saveBody(ls[0].Key, true), 200)
	request("PUT", settings, f.Owner, saveBody(ls[1].Key, false), 200)
	request("PUT", settings, f.Owner, saveBody(ls[4].Key, true), 400)
	request("PUT", settings, f.Owner, external, 200)
	var externalID string
	if err := f.DB.QueryRow(`SELECT id FROM academy_free_previews WHERE lesson_key=$1`, ls[4].Key).Scan(&externalID); err != nil {
		t.Fatal(err)
	}
	if body := request("GET", "/api/public/course-previews/"+externalID, 0, nil, 200).Body.String(); !strings.Contains(body, "https://rutube.ru/play/embed/"+video) {
		t.Fatal("public embed missing", body)
	}
	var id string
	if err := f.DB.QueryRow(`SELECT id FROM academy_free_previews WHERE lesson_key=$1`, ls[0].Key).Scan(&id); err != nil {
		t.Fatal(err)
	}
	public := "/api/public/course-previews/" + id
	request("GET", public, 0, nil, 200)
	request("GET", public, f.Student, nil, 200)
	media := fmt.Sprintf("%s/media/%d", public, asset)
	for _, span := range []string{"bytes=2-5", "bytes=5-8"} {
		response := issue("GET", media, 0, nil, map[string]string{"Range": span})
		if response.Code != 206 || response.Body.Len() != 4 {
			t.Fatalf("Range %s: %d %s", span, response.Code, response.Body.String())
		}
	}
	request("GET", fmt.Sprintf("%s/media/%d", public, asset+100), 0, nil, 404)
	if got := scalar(`SELECT count(*) FROM academy_enrollments WHERE course_id=$1`, f.Course); got != 0 {
		t.Fatal(got)
	}

	// Draft content and rejected video sources never become public.
	p.Modules[0].Lessons[0].Blocks[0].Data.Text = "Draft only"
	save(200)
	if strings.Contains(request("GET", public, 0, nil, 200).Body.String(), "Draft only") {
		t.Fatal("draft content is public")
	}
	p.Modules[0].Lessons[0].Blocks = append(p.Modules[0].Lessons[0].Blocks, academy.Block{
		Key: academy.Key(), Type: "video", Data: academy.BlockData{URL: "https://rutube.ru/video/425213cb998dbf67aee80c6d42be0a4f?p=secret"},
	})
	save(400)
	// Recheck on publication even if a historical or imported draft bypassed
	// normal editor saving. The published revision remains the safe one.
	incompatible, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	exec(`UPDATE academy_program_version_drafts SET content=$2,revision=revision+1 WHERE version_id=$1`, f.Version, string(incompatible))
	p.Revision++
	publish(400)
	p.Modules[0].Lessons[0].Blocks = p.Modules[0].Lessons[0].Blocks[:len(p.Modules[0].Lessons[0].Blocks)-1]
	save(200)
	if err := json.Unmarshal(request("GET", editor+"/draft", f.Owner, nil, 200).Body.Bytes(), &p); err != nil {
		t.Fatal(err)
	}
	p.Modules[0].Lessons[0].Status = "draft"
	save(200)
	request("GET", public, 0, nil, 404)
	p.Modules[0].Lessons[0].Status = "published"
	save(200)

	exec(`UPDATE courses SET pricing_mode='tariffs' WHERE id=$1`, f.Course)
	request("GET", public, 0, nil, 404)
	if got := scalar(`SELECT count(*) FROM academy_free_previews WHERE course_id=$1 AND enabled`, f.Course); got != 3 {
		t.Fatal(got)
	}
	a := scalar(`INSERT INTO course_tariffs(course_id,title,price) VALUES($1,'A',123) RETURNING id`, f.Course)
	b := scalar(`INSERT INTO course_tariffs(course_id,title,price) VALUES($1,'B',321) RETURNING id`, f.Course)
	request("PUT", settings, f.Owner, saveBody(ls[0].Key, true), 400)
	request("PUT", settings, f.Owner, saveBody(ls[0].Key, true, 99999), 400)
	request("PUT", settings, f.Owner, saveBody(ls[0].Key, true, a, b), 200)
	request("GET", public, 0, nil, 200)
	exec(`UPDATE courses SET pricing_mode='single' WHERE id=$1`, f.Course)
	if got := scalar(`SELECT count(*) FROM academy_free_preview_tariffs WHERE preview_id=$1`, id); got != 0 {
		t.Fatal("single price retained tariff links", got)
	}
	request("GET", public, 0, nil, 200)
	exec(`UPDATE courses SET pricing_mode='tariffs' WHERE id=$1`, f.Course)
	request("GET", public, 0, nil, 404)
	request("PUT", settings, f.Owner, saveBody(ls[0].Key, true, a, b), 200)
	exec(`DELETE FROM course_tariffs WHERE id=$1`, a)
	request("GET", public, 0, nil, 200)
	exec(`DELETE FROM course_tariffs WHERE id=$1`, b)
	request("GET", public, 0, nil, 404)
	if got := scalar(`SELECT count(*) FROM academy_free_previews WHERE id=$1 AND enabled`, id); got != 0 {
		t.Fatal(got)
	}
	exec(`UPDATE courses SET pricing_mode='single' WHERE id=$1`, f.Course)
	request("PUT", settings, f.Owner, saveBody(ls[0].Key, true), 200)
	request("GET", public, 0, nil, 200)
	exec(`UPDATE courses SET status='hidden' WHERE id=$1`, f.Course)
	w := request("GET", public, 0, nil, 404)
	if strings.Contains(w.Body.String(), "stage-e") {
		t.Fatal("hidden course slug leaked")
	}
	exec(`UPDATE courses SET status='published' WHERE id=$1`, f.Course)

	events := public + "/events"
	view := "43550e60-0930-41ca-9baa-15e6cfcb31e0"
	ref := scalar(`INSERT INTO course_referral_links(course_id,name,code,created_by) VALUES($1,'Partner','partner',$2) RETURNING id`, f.Course, f.Owner)
	visit := request("POST", "/api/courses/referrals/visit", 0, map[string]string{"slug": "stage-e", "code": "partner"}, 204)
	if len(visit.Result().Cookies()) != 1 {
		t.Fatal("missing visitor cookie")
	}
	cookie := visit.Result().Cookies()[0]
	cookies := map[string]string{"Cookie": cookie.Name + "=" + cookie.Value}
	if got := issue("POST", events, 0, map[string]string{"kind": "open", "view": view}, cookies).Code; got != 204 {
		t.Fatal(got)
	}
	if got := issue("POST", events, 0, map[string]string{"kind": "open", "view": view}, cookies).Code; got != 204 {
		t.Fatal(got)
	}
	if got := issue("POST", events, 0, map[string]string{"kind": "cta", "view": view}, cookies).Code; got != 204 {
		t.Fatal(got)
	}
	r := httptest.NewRequest(http.MethodGet, "/login", nil)
	r.AddCookie(cookie)
	if err := courses.BindReferralGuest(r.Context(), f.DB, r, f.Student); err != nil {
		t.Fatal(err)
	}
	application := map[string]any{"slug": "stage-e", "contact_email": "test@example.invalid", "contact_phone": "+12345678901"}
	request("POST", "/api/courses/interest", f.Student, application, 204)
	interest := scalar(`SELECT id FROM course_interests WHERE course_id=$1 AND user_id=$2`, f.Course, f.Student)
	if got := scalar(`SELECT referral_link_id FROM course_interests WHERE id=$1`, interest); got != ref {
		t.Fatal("partner source lost", got)
	}
	if got := scalar(`SELECT selected_price FROM course_interests WHERE id=$1`, interest); got != 123000 {
		t.Fatal("single-price application captured wrong price", got)
	}
	request("POST", events, f.Student, map[string]string{"kind": "open", "view": "43550e60-0930-41ca-9baa-15e6cfcb31e1"}, 204)
	application["contact_phone"] = "+12345678902"
	request("POST", "/api/courses/interest", f.Student, application, 204)
	request("POST", fmt.Sprintf("%s/analytics/interests/%d/paid", base, interest), f.Owner, map[string]any{"confirm": true, "version_id": f.Version}, 200)
	if got := scalar(`SELECT paid_commission_bps FROM course_interests WHERE id=$1`, interest); got != 1200 {
		t.Fatal("partner commission changed", got)
	}
	enrollment := scalar(`SELECT paid_enrollment_id FROM course_interests WHERE id=$1`, interest)
	request("GET", fmt.Sprintf("/api/academy/enrollments/%d", enrollment), f.Student, nil, 200)
	if got := scalar(`SELECT count(*) FROM academy_free_preview_conversions WHERE preview_id=$1 AND view_id=$2`, id, view); got != 1 {
		t.Fatal("first application attribution overwritten", got)
	}
	analytics := request("GET", base+"/analytics/free-previews", f.Owner, nil, 200).Body.Bytes()
	var report struct {
		Data struct{ Opens, Visitors, Clicks, Applications, Payments int }
	}
	if err := json.Unmarshal(analytics, &report); err != nil {
		t.Fatal(err)
	}
	if report.Data.Opens != 2 || report.Data.Visitors != 1 || report.Data.Clicks != 1 || report.Data.Applications != 1 || report.Data.Payments != 1 {
		t.Fatalf("unexpected analytics: %s", analytics)
	}

	request("PUT", settings, f.Owner, saveBody(ls[0].Key, false), 200)
	if got := issue("GET", media, 0, nil, map[string]string{"Range": "bytes=0-1"}).Code; got != 404 {
		t.Fatal("revoked Range returned", got)
	}
	request("PUT", settings, f.Owner, saveBody(ls[0].Key, true), 200)
	var copied academy.Program
	if err := json.Unmarshal(request("POST", base+"/versions", f.Owner, map[string]int64{"source_version_id": f.Version}, 200).Body.Bytes(), &copied); err != nil {
		t.Fatal(err)
	}
	if copied.VersionID == f.Version || copied.Modules[0].Lessons[0].Key == ls[0].Key ||
		scalar(`SELECT count(*) FROM academy_free_previews WHERE version_id=$1`, copied.VersionID) != 0 {
		t.Fatal("copied version inherited preview access")
	}
	exec(`INSERT INTO academy_cohorts(course_id,program_version_id,name,status,starts_at,created_by,request_key)
 VALUES($1,$2,'Archived','archived',now(),$3,'preview-cohort')`, f.Course, f.Version, f.Owner)
	request("GET", public, 0, nil, 404)
	if _, err := f.DB.Exec(academyFreePreviewsSchema); err != nil {
		t.Fatal("migration repeat:", err)
	}
}

func TestAcademyFreePreviewFinalAcceptancePostgres(t *testing.T) {
	f := newAcademyFocusedFixture(t)
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := f.DB.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(academyProgramRevisionsSchema)
	exec(`UPDATE courses SET status='published',title='Course https://files.example.test/video?signature=hidden-key' WHERE id=$1`, f.Course)
	exec(`UPDATE course_access_settings SET public_access=true WHERE id=true`)
	id := academy.Key()
	exec(`INSERT INTO academy_free_previews(id,course_id,version_id,lesson_key,enabled,title)
 SELECT $1,$2,id,content->'modules'->0->'lessons'->0->>'key',true,'Lesson'
 FROM academy_program_versions WHERE id=$3`, id, f.Course, f.Version)
	f.Mux.HandleFunc("GET /course-preview/{id}", f.Handler.PublicPreviewPage(func(w http.ResponseWriter, _ *http.Request, meta string, status int) {
		w.WriteHeader(status)
		_, _ = w.Write([]byte(meta))
	}))
	request := func(method, path, body string, status int, cookie *http.Cookie, headers map[string]string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if cookie != nil {
			r.AddCookie(cookie)
		}
		for key, value := range headers {
			r.Header.Set(key, value)
		}
		w := httptest.NewRecorder()
		f.Mux.ServeHTTP(w, r)
		if w.Code != status || strings.Contains(w.Body.String(), "hidden-key") {
			t.Fatalf("%s %s: got %d: %s", method, path, w.Code, w.Body.String())
		}
		return w
	}
	public := "/api/public/course-previews/" + id
	list := request("GET", "/api/public/course-previews/by-course/stage-e", "", 200, nil, nil)
	if !strings.Contains(list.Body.String(), id) {
		t.Fatal("configured preview missing from course listing")
	}
	bot := map[string]string{"User-Agent": "TelegramBot"}
	og := request("GET", "/course-preview/"+id, "", 200, nil, bot)
	if !strings.Contains(og.Body.String(), "og:title") || og.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("unexpected preview page headers", og.Header())
	}
	detail := request("GET", public, "", 200, nil, nil)
	if detail.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("cacheable public detail")
	}
	const first = `{"kind":"open","view":"43550e60-0930-41ca-9baa-15e6cfcb31e0"}`
	const second = `{"kind":"open","view":"43550e60-0930-41ca-9baa-15e6cfcb31e1"}`
	request("POST", public+"/events", first, 204, nil, bot)
	var eventCount int
	if err := f.DB.QueryRow(`SELECT count(*) FROM academy_free_preview_events`).Scan(&eventCount); err != nil || eventCount != 0 {
		t.Fatalf("preview fetch counted as a view: %d (%v)", eventCount, err)
	}
	open := request("POST", public+"/events", first, 204, nil, nil)
	if len(open.Result().Cookies()) != 1 {
		t.Fatal("direct anonymous visitor did not receive an identity cookie")
	}
	request("POST", public+"/events", second, 204, open.Result().Cookies()[0], nil)
	overviewPath := "/api/public/course-previews/overview/" + id
	overview := request("GET", overviewPath, "", 200, nil, nil)
	var totals struct {
		Modules int `json:"remaining_modules"`
		Lessons int `json:"remaining_lessons"`
		Viewers int `json:"viewers"`
	}
	if err := json.Unmarshal(overview.Body.Bytes(), &totals); err != nil || totals.Viewers != 1 || totals.Lessons != 0 || totals.Modules != 0 {
		t.Fatalf("unexpected public preview totals: %s (%v)", overview.Body.String(), err)
	}
	analytics := request("GET", fmt.Sprintf("/api/academy/courses/%d/analytics/free-previews", f.Course), "", 200, nil,
		map[string]string{"X-Test-User": strconv.FormatInt(f.Owner, 10)})
	var report struct{ Data struct{ Opens, Visitors int } }
	if err := json.Unmarshal(analytics.Body.Bytes(), &report); err != nil || report.Data.Opens != 2 || report.Data.Visitors != 1 {
		t.Fatalf("anonymous views: %s (%v)", analytics.Body.String(), err)
	}

	exec(`UPDATE courses SET status='hidden' WHERE id=$1`, f.Course)
	exec(`UPDATE academy_program_version_drafts SET content=jsonb_set(content,
 '{modules,0,lessons,0,blocks,0,data,text}', '"Draft only"') WHERE version_id=$1`, f.Version)
	private := fmt.Sprintf("/api/academy/courses/%d/free-previews/landing", f.Course)
	request("GET", private, "", 401, nil, nil)
	request("GET", private, "", 404, nil, map[string]string{"X-Test-User": strconv.FormatInt(f.Student, 10)})
	request("GET", public, "", 404, nil, nil)
	request("GET", public+"/media/1", "", 404, nil, nil)
	request("GET", overviewPath, "", 404, nil, nil)
	if list := request("GET", "/api/public/course-previews/by-course/stage-e", "", 200, nil, nil); strings.TrimSpace(list.Body.String()) != "[]" {
		t.Fatal("hidden course has a public preview", list.Body.String())
	}
	owner := map[string]string{"X-Test-User": strconv.FormatInt(f.Owner, 10)}
	landing := request("GET", private, "", 200, nil, owner)
	if body := landing.Body.String(); !strings.Contains(body, id) || !strings.Contains(body, `"text":"Text"`) || strings.Contains(body, "Draft only") {
		t.Fatalf("unexpected owner preview: %s", body)
	}
	exec(`UPDATE academy_free_previews SET enabled=false WHERE id=$1`, id)
	if list := request("GET", private, "", 200, nil, owner); strings.TrimSpace(list.Body.String()) != "[]" {
		t.Fatal("disabled preview visible to owner", list.Body.String())
	}
}
