package api

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func buildDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<html>app</html>"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "assets"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "assets", "app-abc123.js"), []byte("console.log(1)"), 0o644); err != nil {
		t.Fatal(err)
	}
	return dir
}

func fetch(t *testing.T, srv *httptest.Server, path string) (int, string, http.Header) {
	t.Helper()
	resp, err := http.Get(srv.URL + path)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(body), resp.Header
}

func staticServer(t *testing.T, dir string) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.Handle("/", StaticHandler(dir))

	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

func TestStaticServesAssets(t *testing.T) {
	srv := staticServer(t, buildDir(t))

	code, body, hdr := fetch(t, srv, "/assets/app-abc123.js")
	if code != http.StatusOK || body != "console.log(1)" {
		t.Fatalf("status %d body %q", code, body)
	}
	// Hashed filenames change every build, so they are safe to cache hard.
	if cc := hdr.Get("Cache-Control"); cc != "public, max-age=31536000, immutable" {
		t.Errorf("asset Cache-Control = %q", cc)
	}
}

// Reloading on a client-side route must render the app, not 404.
func TestStaticFallsBackToIndex(t *testing.T) {
	srv := staticServer(t, buildDir(t))

	for _, path := range []string{"/", "/dashboard", "/chapters/3/study"} {
		code, body, hdr := fetch(t, srv, path)
		if code != http.StatusOK || body != "<html>app</html>" {
			t.Errorf("%s: status %d body %q, want the app shell", path, code, body)
		}
		// index.html must never be cached, or a deploy is invisible until a
		// hard refresh.
		if cc := hdr.Get("Cache-Control"); cc != "no-store" {
			t.Errorf("%s: Cache-Control = %q, want no-store", path, cc)
		}
	}
}

// The frontend must never swallow an API route.
func TestStaticDoesNotShadowAPI(t *testing.T) {
	srv := staticServer(t, buildDir(t))

	code, body, _ := fetch(t, srv, "/api/health")
	if code != http.StatusOK {
		t.Fatalf("status = %d, want 200", code)
	}
	if body == "<html>app</html>" {
		t.Error("the static handler served the app shell for an API route")
	}
}

// A fresh checkout has no build. That must not stop the API from working.
func TestStaticMissingBuildStillServesAPI(t *testing.T) {
	srv := staticServer(t, filepath.Join(t.TempDir(), "never-built"))

	if code, _, _ := fetch(t, srv, "/api/health"); code != http.StatusOK {
		t.Errorf("api status = %d, want 200", code)
	}
	code, body, _ := fetch(t, srv, "/")
	if code != http.StatusNotFound {
		t.Errorf("root status = %d, want 404", code)
	}
	if body == "" {
		t.Error("root returned no explanation of why there is nothing to serve")
	}
}

// A tab left open across a rebuild asks for the previous build's hashed
// bundle. Serving index.html for it made the browser reject HTML as a script
// and show a blank page; a 404 is what lets the app recover. The assets
// directory itself must not be listed.
func TestStaticMissingAssetsAre404(t *testing.T) {
	srv := staticServer(t, buildDir(t))

	for _, path := range []string{"/assets/app-old999.js", "/assets/", "/assets", "/assets/nested/gone.css"} {
		code, body, _ := fetch(t, srv, path)
		if code != http.StatusNotFound {
			t.Errorf("%s: status %d, want 404", path, code)
		}
		if body == "<html>app</html>" {
			t.Errorf("%s: served the app shell", path)
		}
		if strings.Contains(body, "app-abc123.js") {
			t.Errorf("%s: listed the assets directory", path)
		}
	}
}

// A request for a file that is not there gets 404, not the app shell dressed up
// under a file's name. Client-side routes have no extension and still fall
// back.
func TestStaticMissingFilesAre404(t *testing.T) {
	srv := staticServer(t, buildDir(t))

	for _, path := range []string{"/favicon.ico", "/robots.txt", "/chapters/3/notes.json"} {
		if code, body, _ := fetch(t, srv, path); code != http.StatusNotFound || body == "<html>app</html>" {
			t.Errorf("%s: status %d body %q, want 404", path, code, body)
		}
	}
}

// A directory outside /assets is never listed either; it is treated as a
// client-side route.
func TestStaticDoesNotListDirectories(t *testing.T) {
	dir := buildDir(t)
	if err := os.MkdirAll(filepath.Join(dir, "img"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "img", "logo.svg"), []byte("<svg/>"), 0o644); err != nil {
		t.Fatal(err)
	}
	srv := staticServer(t, dir)

	code, body, _ := fetch(t, srv, "/img/")
	if strings.Contains(body, "logo.svg") {
		t.Errorf("/img/: status %d listed the directory", code)
	}
	if code, body, _ := fetch(t, srv, "/img/logo.svg"); code != http.StatusOK || body != "<svg/>" {
		t.Errorf("/img/logo.svg: status %d body %q, want the file", code, body)
	}
}

// Switching to a build whose files are older than the last one's must still
// show it: an If-Modified-Since from the newer page is not "unchanged".
func TestStaticServesAnOlderBuild(t *testing.T) {
	dir := buildDir(t)
	old := time.Now().Add(-48 * time.Hour)
	if err := os.Chtimes(filepath.Join(dir, "index.html"), old, old); err != nil {
		t.Fatal(err)
	}
	srv := staticServer(t, dir)
	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/", nil)
	req.Header.Set("If-Modified-Since", time.Now().UTC().Format(http.TimeFormat))
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Errorf("status %d, want the page itself", resp.StatusCode)
	}
}

// zipDir is a build whose files are long enough to be worth compressing.
func zipDir(t *testing.T) (dir, script string) {
	t.Helper()
	dir = buildDir(t)
	script = strings.Repeat("console.log('안녕하세요');\n", 200)
	for name, body := range map[string]string{"app-big.js": script, "clip.png": script} {
		if err := os.WriteFile(filepath.Join(dir, "assets", name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return dir, script
}

// ask sends the headers as given. Setting Accept-Encoding by hand also keeps the
// client from unpacking the answer behind our backs.
func ask(t *testing.T, srv *httptest.Server, method, path string, headers ...string) (*http.Response, []byte) {
	t.Helper()
	req, err := http.NewRequest(method, srv.URL+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Accept-Encoding", "identity")
	for i := 0; i < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	resp, err := http.DefaultTransport.RoundTrip(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return resp, body
}

func unzip(t *testing.T, data []byte) string {
	t.Helper()
	zr, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	plain, err := io.ReadAll(zr)
	if err != nil {
		t.Fatal(err)
	}
	return string(plain)
}

func TestStaticIsCompressedForThoseWhoTakeIt(t *testing.T) {
	dir, script := zipDir(t)
	srv := staticServer(t, dir)
	const path = "/assets/app-big.js"

	resp, body := ask(t, srv, "GET", path, "Accept-Encoding", "gzip, deflate, br, zstd")
	if resp.StatusCode != http.StatusOK || resp.Header.Get("Content-Encoding") != "gzip" {
		t.Fatalf("status %d, Content-Encoding %q", resp.StatusCode, resp.Header.Get("Content-Encoding"))
	}
	if unzip(t, body) != script {
		t.Error("the compressed file is not the file")
	}
	if len(body)*4 > len(script) {
		t.Errorf("%d bytes of %d is hardly compressed", len(body), len(script))
	}
	if resp.ContentLength != int64(len(body)) {
		t.Errorf("Content-Length %d, body %d", resp.ContentLength, len(body))
	}
	for name, want := range map[string]string{
		"Vary":          "Accept-Encoding",
		"Content-Type":  "text/javascript; charset=utf-8",
		"Cache-Control": "public, max-age=31536000, immutable",
	} {
		if got := resp.Header.Get(name); got != want {
			t.Errorf("%s = %q, want %q", name, got, want)
		}
	}

	// Asked again with the name it was given, there is nothing to send.
	etag := resp.Header.Get("ETag")
	if resp, body := ask(t, srv, "GET", path, "Accept-Encoding", "gzip", "If-None-Match", etag); resp.StatusCode != http.StatusNotModified || len(body) != 0 {
		t.Errorf("unchanged: status %d with %d bytes", resp.StatusCode, len(body))
	}
	if resp, body := ask(t, srv, "HEAD", path, "Accept-Encoding", "gzip"); resp.StatusCode != http.StatusOK || len(body) != 0 || resp.Header.Get("Content-Encoding") != "gzip" {
		t.Errorf("HEAD: status %d with %d bytes", resp.StatusCode, len(body))
	}
}

func TestStaticIsPlainOtherwise(t *testing.T) {
	dir, script := zipDir(t)
	srv := staticServer(t, dir)
	const path = "/assets/app-big.js"

	for _, accept := range []string{"identity", "br", "gzip;q=0", "gzip; q=0.0, br", ""} {
		resp, body := ask(t, srv, "GET", path, "Accept-Encoding", accept)
		if resp.Header.Get("Content-Encoding") != "" || string(body) != script {
			t.Errorf("Accept-Encoding %q was sent gzip", accept)
		}
		// Said here too, or a cache would hand the plain file to everyone.
		if resp.Header.Get("Vary") != "Accept-Encoding" {
			t.Errorf("Accept-Encoding %q: Vary = %q", accept, resp.Header.Get("Vary"))
		}
	}
	// A picture is compressed as it is.
	if resp, _ := ask(t, srv, "GET", "/assets/clip.png", "Accept-Encoding", "gzip"); resp.Header.Get("Content-Encoding") != "" || resp.Header.Get("Vary") != "" {
		t.Error("a picture was compressed")
	}
	// Parts are parts of the file itself, even with the name of the compressed
	// one, which is then not the same and gets all of it.
	resp, body := ask(t, srv, "GET", path, "Accept-Encoding", "gzip", "Range", "bytes=0-6")
	if resp.StatusCode != http.StatusPartialContent || string(body) != "console" || resp.Header.Get("Content-Encoding") != "" {
		t.Errorf("a part: status %d, %q", resp.StatusCode, body)
	}
	zipped, _ := ask(t, srv, "GET", path, "Accept-Encoding", "gzip")
	resp, body = ask(t, srv, "GET", path, "Accept-Encoding", "gzip", "Range", "bytes=0-6", "If-Range", zipped.Header.Get("ETag"))
	if resp.StatusCode != http.StatusOK || string(body) != script {
		t.Errorf("a part of the compressed file: status %d, %d bytes", resp.StatusCode, len(body))
	}
}

// A build copied over a running server is what is served from then on.
func TestStaticCompressesAFileAgainWhenItChanges(t *testing.T) {
	dir, _ := zipDir(t)
	srv := staticServer(t, dir)
	before, _ := ask(t, srv, "GET", "/assets/app-big.js", "Accept-Encoding", "gzip")
	if err := os.WriteFile(filepath.Join(dir, "assets", "app-big.js"), []byte("console.log('new')"), 0o644); err != nil {
		t.Fatal(err)
	}
	after, body := ask(t, srv, "GET", "/assets/app-big.js", "Accept-Encoding", "gzip")
	if got := unzip(t, body); got != "console.log('new')" {
		t.Errorf("still serving the old file: %.30q", got)
	}
	if before.Header.Get("ETag") == after.Header.Get("ETag") {
		t.Error("two files go by one ETag")
	}
}

// Building the frontend while the app runs is enough; no restart is needed.
func TestFrontendBuiltAfterStart(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "dist")
	srv := httptest.NewServer(StaticHandler(dir))
	defer srv.Close()
	if code, _, _ := fetch(t, srv, "/"); code != http.StatusNotFound {
		t.Errorf("before the build: %d", code)
	}
	if err := os.Rename(buildDir(t), dir); err != nil {
		t.Fatal(err)
	}
	if code, body, _ := fetch(t, srv, "/skills"); code != http.StatusOK || !strings.Contains(body, "app") {
		t.Errorf("after the build: %d %q", code, body)
	}
}
