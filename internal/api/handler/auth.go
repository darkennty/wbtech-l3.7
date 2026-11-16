package handler

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"

	"WBTech_L3.7/internal/model"
	"WBTech_L3.7/internal/repository"
	"WBTech_L3.7/internal/service"
	"github.com/gin-gonic/gin"
)

func (h *Handler) cookie(c *gin.Context, token string, maxAge int) {
	c.SetSameSite(http.SameSiteStrictMode)
	c.SetCookie(sessionCookie, token, maxAge, "/", "", h.CookieSecure, true)
}
func (h *Handler) authError(c *gin.Context, err error) {
	var validation *service.ValidationError
	switch {
	case errors.As(err, &validation):
		c.AbortWithStatusJSON(422, gin.H{"error": validation.Error(), "fields": validation.Fields})
	case errors.Is(err, service.ErrInvalidCredentials), errors.Is(err, service.ErrUnauthorized):
		c.AbortWithStatusJSON(401, gin.H{"error": err.Error()})
	case errors.Is(err, service.ErrAccountBlocked):
		c.AbortWithStatusJSON(403, gin.H{"error": err.Error()})
	case errors.Is(err, repository.ErrUserExists):
		c.AbortWithStatusJSON(409, gin.H{"error": "Этот логин уже занят.", "fields": gin.H{"username": "Выберите другой логин."}})
	case errors.Is(err, repository.ErrSelfAccess):
		c.AbortWithStatusJSON(409, gin.H{"error": "Нельзя изменять собственный доступ. Обратитесь к другому администратору."})
	case errors.Is(err, repository.ErrAccessDenied):
		c.AbortWithStatusJSON(403, gin.H{"error": "Права администратора изменились. Войдите снова."})
	case errors.Is(err, repository.ErrCredentialsChanged):
		c.AbortWithStatusJSON(409, gin.H{"error": "Учётная запись изменилась. Войдите снова."})
	case errors.Is(err, sql.ErrNoRows):
		c.AbortWithStatusJSON(404, gin.H{"error": "Сотрудник не найден. Обновите список."})
	default:
		h.logger.Error().Err(err).Msg("auth operation failed")
		c.AbortWithStatusJSON(500, gin.H{"error": "Не удалось выполнить действие. Попробуйте ещё раз."})
	}
}
func bind(c *gin.Context, v any) bool {
	if err := c.ShouldBindJSON(v); err != nil {
		c.AbortWithStatusJSON(400, gin.H{"error": "Не удалось прочитать данные. Проверьте заполнение формы."})
		return false
	}
	return true
}
func (h *Handler) handleLogin(c *gin.Context) {
	var in struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if !bind(c, &in) {
		return
	}
	u, token, err := h.services.Auth.Login(c.Request.Context(), in.Username, in.Password)
	if err != nil {
		h.authError(c, err)
		return
	}
	if old, _ := c.Cookie(sessionCookie); old != "" {
		if err = h.services.Auth.Logout(c.Request.Context(), old); err != nil {
			_ = h.services.Auth.Logout(c.Request.Context(), token)
			h.authError(c, err)
			return
		}
	}
	h.cookie(c, token, 8*60*60)
	ReturnResultResponse(c, 200, gin.H{"user": u})
}
func (h *Handler) handleLogout(c *gin.Context) {
	token, _ := c.Cookie(sessionCookie)
	if err := h.services.Auth.Logout(c.Request.Context(), token); err != nil {
		h.authError(c, err)
		return
	}
	h.cookie(c, "", -1)
	ReturnResultResponse(c, 200, gin.H{"message": "Вы вышли из системы."})
}
func (h *Handler) handleMe(c *gin.Context) {
	ReturnResultResponse(c, 200, gin.H{"user": currentUser(c)})
}
func (h *Handler) handleUsers(c *gin.Context) {
	users, err := h.services.Auth.Users(c.Request.Context())
	if err != nil {
		h.authError(c, err)
		return
	}
	ReturnResultResponse(c, 200, gin.H{"users": users})
}
func (h *Handler) handleCreateUser(c *gin.Context) {
	var in model.UserInput
	if !bind(c, &in) {
		return
	}
	u, err := h.services.Auth.CreateUser(c.Request.Context(), currentUser(c).ID, in)
	if err != nil {
		h.authError(c, err)
		return
	}
	ReturnResultResponse(c, 201, gin.H{"user": u})
}
func (h *Handler) handleUpdateUser(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id < 1 {
		c.AbortWithStatusJSON(400, gin.H{"error": "Некорректный сотрудник."})
		return
	}
	var in model.UserInput
	if !bind(c, &in) {
		return
	}
	if err = h.services.Auth.UpdateUser(c.Request.Context(), currentUser(c).ID, id, in); err != nil {
		h.authError(c, err)
		return
	}
	ReturnResultResponse(c, 200, gin.H{"message": "Доступ сохранён."})
}
func (h *Handler) handlePassword(c *gin.Context) {
	var in struct {
		Current string `json:"current_password"`
		New     string `json:"new_password"`
	}
	if !bind(c, &in) {
		return
	}
	if err := h.services.Auth.ChangePassword(c.Request.Context(), currentUser(c), in.Current, in.New); err != nil {
		h.authError(c, err)
		return
	}
	h.cookie(c, "", -1)
	ReturnResultResponse(c, 200, gin.H{"message": "Пароль изменён. Войдите с новым паролем."})
}
