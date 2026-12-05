package handler

import (
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"github.com/gin-gonic/gin"

	"wms_app/internal/model"
	"wms_app/internal/service"
)

const sessionCookie = "warehouse_session"

// SameSite cookies plus same-origin checks protect all state-changing routes.
func (h *Handler) sameOrigin(c *gin.Context) {
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("X-Frame-Options", "DENY")
	c.Header("Content-Security-Policy", "default-src 'self'; script-src 'self'; img-src 'self' data: blob:; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
	c.Header("Referrer-Policy", "same-origin")
	c.Header("Cache-Control", "no-store")
	limit := int64(65536)
	if c.Request.URL.Path == "/items" || (c.Request.Method == "PUT" && strings.HasPrefix(c.Request.URL.Path, "/items/")) {
		limit = 28 << 20
	}
	if strings.HasPrefix(c.Request.URL.Path, "/wms/documents") {
		limit = 512 << 10
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
	if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead && c.Request.Method != http.MethodOptions {
		origin := c.GetHeader("Origin")
		if origin != "" {
			u, err := url.Parse(origin)
			scheme := "http"
			if c.Request.TLS != nil {
				scheme = "https"
			}
			// Behind a TLS proxy Secure cookies explicitly enable the HTTPS origin.
			if err != nil || u.Host != c.Request.Host || (u.Scheme != scheme && !(u.Scheme == "https" && h.cookieSecure)) {
				c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "Запрос с другого сайта отклонён."})
				return
			}
		}
		if c.GetHeader("Sec-Fetch-Site") == "cross-site" {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "Запрос с другого сайта отклонён."})
			return
		}
	}
	c.Next()
}
func (h *Handler) protected(f gin.HandlerFunc, roles ...string) gin.HandlerFunc {
	return func(c *gin.Context) {
		token, _ := c.Cookie(sessionCookie)
		user, err := h.services.Auth.Authenticate(c.Request.Context(), token)
		if err != nil {
			if errors.Is(err, service.ErrUnauthorized) {
				h.cookie(c, "", -1)
			}
			h.authError(c, err)
			return
		}
		c.Set("user", user)
		if user.MustChangePassword && c.Request.URL.Path != "/auth/me" && c.Request.URL.Path != "/auth/password" {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "Сначала замените временный пароль.", "code": "password_change_required"})
			return
		}
		if len(roles) > 0 && !slices.Contains(roles, user.Role) {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "Недостаточно прав. Обратитесь к администратору."})
			return
		}
		f(c)
	}
}
func currentUser(c *gin.Context) model.User { return c.MustGet("user").(model.User) }
