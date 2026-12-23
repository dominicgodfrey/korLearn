package api

import (
	"bytes"
	"compress/gzip"
	"fmt"
	"hash/crc32"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// gzipTypes are the built files worth compressing, by extension. Pictures and
// sounds are compressed already.
var gzipTypes = map[string]string{
	".js":  "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".svg": "image/svg+xml",
}

// gzipped serves files compressed to browsers that take it, which is three
// quarters of the app's code not sent. Each is compressed once, when it is
// first asked for, and again only if the file changes.
type gzipped struct {
	mu    sync.Mutex
	files map[string]zippedFile
}

type zippedFile struct {
	modTime time.Time
	size    int64
	data    []byte
	etag    string
}

// serve answers with the compressed file and reports whether it did. When it
// did not, nothing but headers true of the plain file too has been set, and the
// file is to be served as it is: to a browser that does not take gzip, to one
// asking for a part, which counts in the file's own bytes, or if it cannot be
// read.
func (g *gzipped) serve(w http.ResponseWriter, r *http.Request, file string, info os.FileInfo) bool {
	contentType, ok := gzipTypes[filepath.Ext(file)]
	if !ok {
		return false
	}
	// Both answers say it, so a cache in between never mixes them up.
	w.Header().Add("Vary", "Accept-Encoding")
	if !takesGzip(r.Header.Values("Accept-Encoding")) || r.Header.Get("Range") != "" {
		return false
	}
	z, err := g.get(file, info)
	if err != nil {
		return false
	}
	h := w.Header()
	h.Set("Content-Type", contentType)
	h.Set("Content-Encoding", "gzip")
	// Its own name for these bytes: the plain file goes by its date alone.
	h.Set("ETag", z.etag)
	h.Set("Content-Length", strconv.Itoa(len(z.data)))
	http.ServeContent(w, r, "", z.modTime, bytes.NewReader(z.data))
	return true
}

func (g *gzipped) get(file string, info os.FileInfo) (zippedFile, error) {
	// Held while compressing, so a page's first visitors do not all do the work.
	g.mu.Lock()
	defer g.mu.Unlock()
	if z, ok := g.files[file]; ok && z.modTime.Equal(info.ModTime()) && z.size == info.Size() {
		return z, nil
	}
	plain, err := os.ReadFile(file)
	if err != nil {
		return zippedFile{}, err
	}
	var buf bytes.Buffer
	zw, err := gzip.NewWriterLevel(&buf, gzip.BestCompression)
	if err != nil {
		return zippedFile{}, err
	}
	if _, err := zw.Write(plain); err != nil {
		return zippedFile{}, err
	}
	if err := zw.Close(); err != nil {
		return zippedFile{}, err
	}
	z := zippedFile{
		modTime: info.ModTime(),
		size:    info.Size(),
		data:    buf.Bytes(),
		etag:    fmt.Sprintf(`"%x-%x-gzip"`, len(plain), crc32.ChecksumIEEE(plain)),
	}
	g.files[file] = z
	return z, nil
}

// takesGzip reads Accept-Encoding, where "gzip;q=0" is a refusal.
func takesGzip(accept []string) bool {
	for _, part := range strings.Split(strings.Join(accept, ","), ",") {
		coding, params, _ := strings.Cut(part, ";")
		if !strings.EqualFold(strings.TrimSpace(coding), "gzip") {
			continue
		}
		name, value, given := strings.Cut(params, "=")
		if !given || !strings.EqualFold(strings.TrimSpace(name), "q") {
			return true
		}
		q, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		return err == nil && q > 0
	}
	return false
}
