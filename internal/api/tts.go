package api

import (
	"errors"
	"net/http"

	"github.com/dominicgodfrey/korLearn/internal/tts"
)

// speak serves synthesized audio for ?text=. The response is a plain wav file
// served from the cache directory, so the browser gets range requests and
// conditional GETs for free from net/http.
func (s *Server) speak(w http.ResponseWriter, r *http.Request) {
	if s.audio == nil {
		writeError(w, http.StatusServiceUnavailable, "audio is not configured", nil)
		return
	}

	text := r.URL.Query().Get("text")
	path, err := s.audio.Path(r.Context(), text)
	switch {
	case errors.Is(err, tts.ErrEmptyText):
		writeError(w, http.StatusBadRequest, "text is required", nil)
		return
	case errors.Is(err, tts.ErrTextTooLong):
		writeError(w, http.StatusBadRequest, err.Error(), nil)
		return
	case err != nil:
		// The sidecar is a separate process that may simply not be running.
		writeError(w, http.StatusBadGateway, "could not synthesize audio", err)
		return
	}

	// Revalidate rather than cache for good: the voice is a server setting and
	// not part of the URL, so after a change of -tts-voice a cached response
	// would keep playing the old one. An unchanged clip costs a 304.
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeFile(w, r, path)
}
