package api

import (
	"net/http"
	"time"
)

func (s *Server) calendar(w http.ResponseWriter, r *http.Request) {
	days, err := s.stats.Calendar(r.Context(), r.URL.Query().Get("from"), r.URL.Query().Get("to"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not build calendar", err)
		return
	}
	writeJSON(w, http.StatusOK, days)
}

// can is what the learner can read, write, hear and say by now.
func (s *Server) can(w http.ResponseWriter, r *http.Request) {
	can, err := s.stats.Can(r.Context(), time.Now())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not list what you can do", err)
		return
	}
	writeJSON(w, http.StatusOK, can)
}
