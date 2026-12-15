package main

import (
	"net/http"
	"os"
	"strings"
)

const reactFrontendIndex = "static/react/index.html"

func serveReactPreviewPage(w http.ResponseWriter, r *http.Request, metadata string, status int) {
	content, err := os.ReadFile(reactFrontendIndex)
	if reactFrontendDisabled() || err != nil {
		http.Error(w, "Этот ознакомительный урок больше недоступен", http.StatusServiceUnavailable)
		return
	}
	page := string(injectErrorCollector(content))
	if start := strings.Index(page, "<title>"); start >= 0 {
		if end := strings.Index(page[start:], "</title>"); end >= 0 {
			page = page[:start] + page[start+end+len("</title>"):]
		}
	}
	if start := strings.Index(page, `<meta name="description"`); start >= 0 {
		if end := strings.IndexByte(page[start:], '>'); end >= 0 {
			page = page[:start] + page[start+end+1:]
		}
	}
	page = strings.Replace(page, "</head>", metadata+"</head>", 1)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("X-FinTalent-Frontend", "react")
	w.WriteHeader(status)
	if r.Method != http.MethodHead {
		_, _ = w.Write([]byte(page))
	}
}

func serveFrontendPage(legacyFilename string) http.HandlerFunc {
	legacyHandler := servePage(legacyFilename)
	return func(w http.ResponseWriter, r *http.Request) {
		if reactFrontendDisabled() {
			legacyHandler(w, r)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "Метод не поддерживается", http.StatusMethodNotAllowed)
			return
		}
		content, err := os.ReadFile(reactFrontendIndex)
		if err != nil {
			legacyHandler(w, r)
			return
		}
		if !isAdminFrontendPath(r.URL.Path) {
			content = injectYandexMetrika(content)
		}
		content = injectErrorCollector(content)
		w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("X-FinTalent-Frontend", "react")
		if r.Method == http.MethodHead {
			return
		}
		_, _ = w.Write(content)
	}
}

func isAdminFrontendPath(path string) bool {
	return path == "/admin" || strings.HasPrefix(path, "/admin/")
}

func redirectFrontendPath(target string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		destination := target
		if r.URL.RawQuery != "" {
			destination += "?" + r.URL.RawQuery
		}
		http.Redirect(w, r, destination, http.StatusPermanentRedirect)
	}
}

func redirectFrontendPrefix(sourcePrefix, targetPrefix string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		destination := targetPrefix + strings.TrimPrefix(r.URL.Path, sourcePrefix)
		if r.URL.RawQuery != "" {
			destination += "?" + r.URL.RawQuery
		}
		http.Redirect(w, r, destination, http.StatusPermanentRedirect)
	}
}

func serveFrontendRoot(legacyFilename string) http.HandlerFunc {
	reactHandler := serveFrontendPage(legacyFilename)
	return func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		reactHandler(w, r)
	}
}

func reactFrontendDisabled() bool {
	value := strings.ToLower(strings.TrimSpace(os.Getenv("REACT_FRONTEND")))
	return value == "false" || value == "0" || value == "off"
}
