package api

import (
	"log"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// StaticHandler serves the built frontend from dir, falling back to index.html
// so client-side routes survive a page reload.
//
// PLAN.md calls for embedding the assets in the binary. That has to wait:
// //go:embed fails to compile when the directory does not exist, so embedding
// now would mean nobody can build the project until a frontend is built first.
// Serving from disk keeps `go build` working on a fresh checkout, and switching
// to embed later touches only this file.
//
// A missing directory is not an error — it is the state of the project before
// the frontend exists — but it is logged once, with the command that fixes it,
// since a blank page with no explanation is a bad way to discover you forgot to
// run the build.
func StaticHandler(dir string) http.Handler {
	if dir == "" {
		return notBuilt()
	}
	index := filepath.Join(dir, "index.html")
	if _, err := os.Stat(index); err != nil {
		log.Printf("WARNING: frontend not built (no %s); serving the API only. Build it with: npm --prefix web ci, then npm --prefix web run build", index)
	}

	files := http.FileServer(http.Dir(dir))
	zip := &gzipped{files: map[string]zippedFile{}}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Looked for each time, so a build made while the app runs shows up.
		if _, err := os.Stat(index); err != nil {
			notBuilt().ServeHTTP(w, r)
			return
		}
		name := path.Clean(r.URL.Path)
		if name != "/" {
			info, err := os.Stat(filepath.Join(dir, filepath.FromSlash(name)))
			switch {
			case err == nil && !info.IsDir():
				// A real file wins. Hashed asset filenames change on every
				// build, so they are safe to cache hard; index.html must
				// never be.
				if strings.HasPrefix(name, "/assets/") {
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				}
				if !zip.serve(w, r, filepath.Join(dir, filepath.FromSlash(name)), info) {
					files.ServeHTTP(w, r)
				}
				return

			case name == "/assets" || strings.HasPrefix(name, "/assets/"):
				// Missing assets and the assets directory itself are 404s.
				// A tab left open across a rebuild asks for the old hashed
				// bundle; answering with index.html made the browser refuse
				// it as the wrong MIME type and render a blank page, where a
				// 404 lets the app notice and reload. And a directory request
				// must not become a file listing.
				http.NotFound(w, r)
				return

			case path.Ext(name) != "":
				// /favicon.ico, /robots.txt and the like: a request for a
				// file that is not there. Client-side routes have no
				// extension, so the app shell would only be served here as
				// the wrong content under a file's name.
				http.NotFound(w, r)
				return
			}
			// Anything else — including a directory outside /assets, which is
			// never listed — is a client-side route.
		}

		// Reloading on /dashboard must render the app, not 404.
		// Never stored: the date on the file is all a browser could compare, and
		// a build copied in or switched back to can be older than the one it
		// replaces, which would leave the old app on screen through every reload.
		w.Header().Set("Cache-Control", "no-store")
		r.Header.Del("If-Modified-Since")
		http.ServeFile(w, r, index)
	})
}

func notBuilt() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound,
			"the frontend has not been built yet; the API is available under /api", nil)
	})
}
