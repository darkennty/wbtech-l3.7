package handler

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestSameOrigin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := &Handler{}
	for _, tc := range []struct {
		origin, fetch string
		want          int
	}{{"http://warehouse.test", "same-origin", 200}, {"https://evil.test", "cross-site", 403}, {"null", "", 403}, {"", "cross-site", 403}, {"http://warehouse.test:9999", "", 403}} {
		r := gin.New()
		r.Use(h.sameOrigin)
		r.POST("/test", func(c *gin.Context) { c.Status(200) })
		req := httptest.NewRequest(http.MethodPost, "http://warehouse.test/test", nil)
		req.Header.Set("Origin", tc.origin)
		req.Header.Set("Sec-Fetch-Site", tc.fetch)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != tc.want {
			t.Errorf("origin %q: got %d want %d", tc.origin, w.Code, tc.want)
		}
	}
}
