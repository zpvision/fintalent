package academy

import (
	"FinTalent/internal/objectstorage"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	stdsync "sync"
	"testing"
)

func TestPublicPreviewVideoPolicy(t *testing.T) {
	const rutube = "425213cb998dbf67aee80c6d42be0a4f"
	cases := []struct{ input, want string }{
		{"https://rutube.ru/video/" + rutube + "/", "https://rutube.ru/play/embed/" + rutube},
		{"https://www.rutube.ru/play/embed/" + rutube, "https://rutube.ru/play/embed/" + rutube},
		{"https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"},
		{"https://youtu.be/dQw4w9WgXcQ", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"},
		{"https://vimeo.com/123456", "https://player.vimeo.com/video/123456"},
		{"https://rutube.ru/video/" + rutube + "?p=secret", ""},
		{"https://rutube.ru/video/" + rutube + "?%70=secret", ""},
		{"https://rutube.ru/play/embed/" + rutube + "?token=secret", ""},
		{"https://rutube.ru/video/" + rutube + "#token", ""},
		{"https://rutube.ru:443/video/" + rutube, ""},
		{"https://rutube.ru@somewhere.invalid/video/" + rutube, ""},
		{"https://rutube.ru.somewhere.invalid/video/" + rutube, ""},
		{"https://rutube.ru/play/private/" + rutube, ""},
		{"https://rutube.ru/video/" + rutube + "/extra", ""},
		{"https://youtu.be/dQw4w9WgXcQ?token=secret", ""},
		{"https://youtube.com/watch?v=dQw4w9WgXcQ&v=another", ""},
		{"https://vimeo.com/123456/private-hash", ""},
		{"https://vimeo.com/123456?h=private", ""},
		{"https://example.test/video.mp4?signature=secret", ""},
		{"https://example.test/video.webm", ""},
	}
	for _, c := range cases {
		t.Run(c.input, func(t *testing.T) {
			got, err := publicVideoURL(c.input)
			if got != c.want || (err != nil) != (c.want == "") {
				t.Fatalf("URL = %q, error = %v, want %q", got, err, c.want)
			}
		})
	}
}

func TestPublicPreviewRejectsUnconfirmedAndChangedSources(t *testing.T) {
	lesson := Lesson{Blocks: []Block{{Type: "video", Data: BlockData{URL: "https://vimeo.com/123"}}}}
	if _, err := previewExternalSources(lesson, false); err == nil {
		t.Fatal("unconfirmed video accepted")
	}
	approved, err := previewExternalSources(lesson, true)
	if err != nil {
		t.Fatal(err)
	}
	lesson.Blocks[0].Data.URL = "https://player.vimeo.com/video/123"
	if err = checkPreviewLesson(lesson, true, approved); err != nil {
		t.Fatal(err)
	}
	lesson.Blocks[0].Data.URL = "https://vimeo.com/423"
	if err = checkPreviewLesson(lesson, true, approved); err == nil {
		t.Fatal("replacement video accepted without confirmation")
	}
	lesson.Blocks[0].Data.URL = "https://rutube.ru/video/425213cb998dbf67aee80c6d42be0a4f?p=secret"
	if err = checkPreviewLesson(lesson, true, approved); err == nil || !strings.Contains(err.Error(), "закрытое видео Rutube") {
		t.Fatal(err)
	}
}

func TestPublicPreviewMaterialsAllowlist(t *testing.T) {
	p := publicPreview{ID: "PublicPreviewID", blocks: []Block{
		{Type: "text", Data: BlockData{Text: `<a href="https://example.test?token=secret" onclick="bad()">visible</a><script>hidden</script><em>visible</em>`, MaterialIDs: []int64{999}}},
		{Type: "video", Data: BlockData{AssetID: 1, MaterialIDs: []int64{999}}},
		{Type: "video", Data: BlockData{URL: "https://vimeo.com/123"}},
		{Type: "image", Data: BlockData{AssetID: 2}},
		{Type: "file", Data: BlockData{AssetID: 999}},
		{Type: "assignment", Data: BlockData{Text: "secret"}},
		{Type: "test", Data: BlockData{TestVersionID: 999}},
		{Type: "link", Data: BlockData{URL: "https://example.test?token=secret"}},
		{Type: "note", Data: BlockData{Text: "secret"}},
	}}
	blocks := p.materials()
	if len(blocks) != 4 {
		t.Fatalf("got %d blocks", len(blocks))
	}
	encoded, _ := json.Marshal(blocks)
	if strings.Contains(string(encoded), "secret") || strings.Contains(string(encoded), "999") || strings.Contains(string(encoded), "hidden") {
		t.Fatalf("unexpected public content %s", encoded)
	}
	if blocks[1].URL != "/api/public/course-previews/PublicPreviewID/media/1" || blocks[2].URL != "https://player.vimeo.com/video/123" {
		t.Fatalf("unexpected material URLs: %#v", blocks)
	}
}

func TestPublicPreviewRedactsCopiedCredentials(t *testing.T) {
	raw := `Видео https://rutube.ru/video/425213cb998dbf67aee80c6d42be0a4f?p=secret и https://vimeo.com/123456/private-hash`
	signed := `https://files.example.test/video.mp4?expires=123&amp;request-signature=signed-secret`
	public := `https://www.youtube.com/watch?v=dQw4w9WgXcQ`
	p := publicPreview{ID: "PreviewID", blocks: []Block{
		{Type: "text", Data: BlockData{Text: raw, Rich: []RichBlock{{Items: []string{signed, public}}}}},
		{Type: "text", Data: BlockData{Text: `https://files.example.test/video?signature=<strong>split-secret</strong>`}},
		{Type: "image", Data: BlockData{AssetID: 1, Caption: signed}},
	}}
	encoded, err := json.Marshal(p.materials())
	if err != nil {
		t.Fatal(err)
	}
	for _, private := range []string{"secret", "private-hash", "request-signature"} {
		if strings.Contains(string(encoded), private) {
			t.Fatalf("copied credentials in materials: %s", encoded)
		}
	}
	if !strings.Contains(string(encoded), public) || publicPreviewText(raw) != "Видео [ссылка скрыта] и [ссылка скрыта]" {
		t.Fatalf("unexpected public text: %s", encoded)
	}
}

type previewStreamStore struct {
	objectstorage.Store
	data []byte
}

func (s previewStreamStore) Open(ctx context.Context, key, span string) (io.ReadCloser, objectstorage.Info, error) {
	if err := ctx.Err(); err != nil {
		return nil, objectstorage.Info{}, err
	}
	data := s.data
	if span != "" {
		start, end, ok := previewByteRange(span, int64(len(data)))
		if !ok {
			return nil, objectstorage.Info{}, objectstorage.ErrInvalid
		}
		data = data[start : end+1]
	}
	return io.NopCloser(bytes.NewReader(data)), objectstorage.Info{Size: int64(len(data))}, nil
}

func TestPublicPreviewStreamsConcurrentRanges(t *testing.T) {
	h := New(nil, nil, nil, t.TempDir())
	data := bytes.Repeat([]byte("0123456789"), 1<<18)
	store := previewStreamStore{data: data}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h.streamPublicPreview(w, r, store, "s3", "asset", "video/mp4", int64(len(data)))
	}))
	defer srv.Close()

	var wg stdsync.WaitGroup
	for i := range 16 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			start := i * 1000
			end := start + 499
			req, err := http.NewRequest(http.MethodGet, srv.URL, nil)
			if err != nil {
				t.Error(err)
				return
			}
			req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", start, end))
			res, err := srv.Client().Do(req)
			if err != nil {
				t.Error(err)
				return
			}
			defer res.Body.Close()
			contents, err := io.ReadAll(res.Body)
			if err != nil || res.StatusCode != 206 || res.ContentLength != 500 ||
				res.Header.Get("Content-Range") != fmt.Sprintf("bytes %d-%d/%d", start, end, len(data)) ||
				!bytes.Equal(contents, data[start:end+1]) {
				t.Errorf("range %d-%d: status %d, length %d, headers %v, error %v", start, end, res.StatusCode, res.ContentLength, res.Header, err)
			}
		}()
	}
	wg.Wait()
	for _, tc := range []struct {
		header string
		status int
		length int
	}{
		{"bytes=-10", 206, 10}, {"bytes=2621439-", 206, 1}, {"bytes=2621440-", 416, 0}, {"bytes=0-4,9-20", 416, 0},
	} {
		req := httptest.NewRequest(http.MethodGet, "/test", nil)
		req.Header.Set("Range", tc.header)
		w := httptest.NewRecorder()
		h.streamPublicPreview(w, req, store, "s3", "asset", "video/mp4", int64(len(data)))
		if w.Code != tc.status || w.Body.Len() != tc.length {
			t.Errorf("%s: status=%d length=%d", tc.header, w.Code, w.Body.Len())
		}
	}
}
