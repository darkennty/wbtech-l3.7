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

func (h *Handler) handleProductCategories(c *gin.Context) {
	ReturnResultResponse(c, 200, gin.H{"categories": service.ProductCategories()})
}
func (h *Handler) productError(c *gin.Context, e error) {
	var validation *service.ValidationError
	var wmsValidation *repository.WMSError
	switch {
	case errors.As(e, &wmsValidation):
		c.AbortWithStatusJSON(wmsValidation.Status, gin.H{"error": wmsValidation.Message, "fields": wmsValidation.Fields})
	case errors.As(e, &validation):
		c.AbortWithStatusJSON(422, gin.H{"error": validation.Error(), "fields": validation.Fields})
	case errors.Is(e, sql.ErrNoRows):
		c.AbortWithStatusJSON(404, gin.H{"error": "Товар не найден. Обновите каталог."})
	case errors.Is(e, repository.ErrBarcodeExists):
		c.AbortWithStatusJSON(409, gin.H{"error": e.Error(), "fields": gin.H{"barcode": e.Error()}})
	case errors.Is(e, repository.ErrImagesTooLarge):
		c.AbortWithStatusJSON(422, gin.H{"error": e.Error(), "fields": gin.H{"images": e.Error()}})
	case errors.Is(e, repository.ErrStockRequirements), errors.Is(e, repository.ErrProductConflict), errors.Is(e, repository.ErrImageOwnership), errors.Is(e, repository.ErrHasStock):
		c.AbortWithStatusJSON(409, gin.H{"error": e.Error()})
	default:
		h.logger.Error().Err(e).Msg("product operation failed")
		c.AbortWithStatusJSON(500, gin.H{"error": "Не удалось выполнить операцию с товаром. Попробуйте ещё раз."})
	}
}
func productID(c *gin.Context) (int, bool) {
	id, e := strconv.Atoi(c.Param("id"))
	if e != nil || id <= 0 {
		c.AbortWithStatusJSON(400, gin.H{"error": "Некорректный номер товара."})
		return 0, false
	}
	return id, true
}
func bindProduct(c *gin.Context, i *model.Item) bool {
	if e := c.ShouldBindJSON(i); e != nil {
		var size *http.MaxBytesError
		if errors.As(e, &size) {
			c.AbortWithStatusJSON(413, gin.H{"error": "Слишком большой запрос. Фотографии должны занимать не более 20 МБ."})
		} else {
			c.AbortWithStatusJSON(400, gin.H{"error": "Проверьте числовые поля и формат данных карточки."})
		}
		return false
	}
	return true
}
func (h *Handler) handleCreate(c *gin.Context) {
	var i model.Item
	if !bindProduct(c, &i) {
		return
	}
	id, sku, e := h.services.CreateItem(c.Request.Context(), i, c.GetString("username"))
	if e != nil {
		h.productError(c, e)
		return
	}
	ReturnResultResponse(c, 201, gin.H{"id": id, "sku": sku})
}
func (h *Handler) handleUpdate(c *gin.Context) {
	id, ok := productID(c)
	if !ok {
		return
	}
	var i model.Item
	if !bindProduct(c, &i) {
		return
	}
	i.ID = id
	if e := h.services.UpdateItem(c.Request.Context(), i, c.GetString("username")); e != nil {
		h.productError(c, e)
		return
	}
	ReturnResultResponse(c, 200, gin.H{"id": id})
}
func (h *Handler) handleGetAll(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "24"))
	if page < 1 || page > 1000000 {
		page = 1
	}
	if limit < 1 || limit > 100 {
		limit = 24
	}
	q := c.Query("q")
	if runes := []rune(q); len(runes) > 200 {
		q = string(runes[:200])
	}
	res, e := h.services.ListItems(c.Request.Context(), model.ProductFilter{Query: q, Category: c.Query("category"), Status: c.Query("status"), Sort: c.Query("sort"), Page: page, Limit: limit})
	if e != nil {
		h.productError(c, e)
		return
	}
	ReturnResultResponse(c, 200, res)
}
func (h *Handler) handleGetItem(c *gin.Context) {
	id, ok := productID(c)
	if !ok {
		return
	}
	i, e := h.services.GetItem(c.Request.Context(), id)
	if e != nil {
		h.productError(c, e)
		return
	}
	ReturnResultResponse(c, 200, gin.H{"item": i})
}
func (h *Handler) handleImage(c *gin.Context) {
	id, ok := productID(c)
	if !ok {
		return
	}
	b, mime, e := h.services.GetImage(c.Request.Context(), id, c.Param("image"))
	if e != nil {
		h.productError(c, e)
		return
	}
	c.Data(200, mime, b)
}
func (h *Handler) handleGetLogs(c *gin.Context) {
	res, e := h.services.GetAuditLogs(c.Request.Context(), c.Query("from"), c.Query("to"), c.Query("user"), c.Query("action"), c.Query("item_id"))
	if e != nil {
		h.productError(c, e)
		return
	}
	ReturnResultResponse(c, 200, gin.H{"logs": res})
}
func (h *Handler) handleDelete(c *gin.Context) {
	id, ok := productID(c)
	if !ok {
		return
	}
	if e := h.services.DeleteItem(c.Request.Context(), id, c.GetString("username")); e != nil {
		h.productError(c, e)
		return
	}
	ReturnResultResponse(c, 200, gin.H{"id": id})
}
