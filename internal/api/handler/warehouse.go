package handler

import (
	"errors"
	"net/http"
	"strconv"
	"time"

	"WBTech_L3.7/internal/model"
	"WBTech_L3.7/internal/service"
	"github.com/golang-jwt/jwt/v5"

	"github.com/gin-gonic/gin"
)

var jwtKey = []byte("my_secret_key")

func (h *Handler) handleLogin(c *gin.Context) {
	var in struct{ Username, Role string }
	if err := c.ShouldBindJSON(&in); err != nil {
		ReturnErrorResponse(c, h.logger, http.StatusBadRequest, "некорректный json")
		return
	}

	clm := &model.Claims{
		Username: in.Username,
		Role:     in.Role,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(24 * time.Hour)),
		},
	}
	tStr, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, clm).SignedString(jwtKey)

	ReturnResultResponse(c, http.StatusOK, gin.H{"token": tStr, "role": in.Role, "username": in.Username})
}

func (h *Handler) handleCreate(c *gin.Context) {
	var i model.Item
	if err := c.ShouldBindJSON(&i); err != nil {
		ReturnErrorResponse(c, h.logger, http.StatusBadRequest, "invalid data")
		return
	}

	id, err := h.services.CreateItem(c.Request.Context(), i, c.GetString("username"))
	if err != nil {
		if errors.Is(err, service.ErrInvalidName) || errors.Is(err, service.ErrInvalidPrice) || errors.Is(err, service.ErrInvalidQty) {
			ReturnErrorResponse(c, h.logger, http.StatusBadRequest, err.Error())
		} else {
			ReturnErrorResponse(c, h.logger, http.StatusInternalServerError, "error creating item")
		}
		return
	}
	ReturnResultResponse(c, http.StatusCreated, gin.H{"id": id})
}

func (h *Handler) handleUpdate(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	var i model.Item
	if err := c.ShouldBindJSON(&i); err != nil {
		ReturnErrorResponse(c, h.logger, http.StatusBadRequest, "invalid data")
		return
	}
	i.ID = id
	if err := h.services.UpdateItem(c.Request.Context(), i, c.GetString("username")); err != nil {
		if errors.Is(err, service.ErrInvalidName) || errors.Is(err, service.ErrInvalidPrice) || errors.Is(err, service.ErrInvalidQty) {
			ReturnErrorResponse(c, h.logger, http.StatusBadRequest, err.Error())
		} else {
			ReturnErrorResponse(c, h.logger, http.StatusInternalServerError, "error updating item")
		}
		return
	}
	ReturnResultResponse(c, http.StatusOK, gin.H{"id": id})
}

func (h *Handler) handleGetAll(c *gin.Context) {
	res, err := h.services.GetAllItems(c.Request.Context())
	if err != nil {
		ReturnErrorResponse(c, h.logger, http.StatusInternalServerError, "error getting all items")
	}
	ReturnResultResponse(c, http.StatusOK, gin.H{"items": res})
}

func (h *Handler) handleGetLogs(c *gin.Context) {
	res, err := h.services.GetAuditLogs(c.Request.Context(), c.Query("from"), c.Query("to"), c.Query("user"), c.Query("action"), c.Query("item_id"))
	if err != nil {
		ReturnErrorResponse(c, h.logger, http.StatusInternalServerError, "error getting audit logs")
	}
	ReturnResultResponse(c, http.StatusOK, gin.H{"logs": res})
}

func (h *Handler) handleDelete(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if err := h.services.DeleteItem(c.Request.Context(), id, c.GetString("username")); err != nil {
		ReturnErrorResponse(c, h.logger, http.StatusInternalServerError, "error deleting item")
		return
	}
	ReturnResultResponse(c, http.StatusOK, gin.H{"id": id})
}
