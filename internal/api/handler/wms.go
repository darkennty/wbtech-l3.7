package handler

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strconv"

	"WBTech_L3.7/internal/model"
	"WBTech_L3.7/internal/repository"
	"github.com/gin-gonic/gin"
)

func (h *Handler) wmsError(c *gin.Context, e error) {
	var issue *repository.WMSError
	switch {
	case errors.As(e, &issue):
		c.AbortWithStatusJSON(issue.Status, gin.H{"error": issue.Message, "fields": issue.Fields})
	case errors.Is(e, sql.ErrNoRows):
		c.AbortWithStatusJSON(404, gin.H{"error": "Запись не найдена. Обновите страницу."})
	default:
		h.logger.Error().Err(e).Msg("WMS operation failed")
		c.AbortWithStatusJSON(500, gin.H{"error": "Не удалось выполнить складскую операцию. Изменения не сохранены. Попробуйте ещё раз."})
	}
}
func wmsInt(c *gin.Context, key string) int {
	n, _ := strconv.Atoi(c.Query(key))
	if n < 0 {
		return 0
	}
	return n
}
func wmsPage(c *gin.Context) (int, int) {
	p, l := wmsInt(c, "page"), wmsInt(c, "limit")
	if p < 1 || p > 1000000 {
		p = 1
	}
	if l < 1 || l > 200 {
		l = 50
	}
	return p, l
}
func (h *Handler) wmsStructure(c *gin.Context) {
	v, e := h.services.WMS.Structure(c.Request.Context())
	if e != nil {
		h.wmsError(c, e)
		return
	}
	ReturnResultResponse(c, 200, v)
}
func (h *Handler) wmsSummary(c *gin.Context) {
	v, e := h.services.WMS.Summary(c.Request.Context())
	if e != nil {
		h.wmsError(c, e)
		return
	}
	ReturnResultResponse(c, 200, v)
}
func (h *Handler) wmsConfiguration(c *gin.Context) {
	var raw json.RawMessage
	if !bind(c, &raw) {
		return
	}
	id := 0
	var ok bool
	if c.Param("id") != "" {
		id, ok = productID(c)
		if !ok {
			return
		}
	}
	id, e := h.services.WMS.SaveConfiguration(c.Request.Context(), c.Param("entity"), id, raw, c.GetString("username"))
	if e != nil {
		h.wmsError(c, e)
		return
	}
	ReturnResultResponse(c, 200, gin.H{"id": id})
}
func (h *Handler) wmsStock(c *gin.Context) {
	p, l := wmsPage(c)
	v, e := h.services.WMS.Stock(c.Request.Context(), model.StockFilter{OwnerID: wmsInt(c, "owner_id"), Query: c.Query("q"), Condition: c.Query("condition"), WarehouseID: wmsInt(c, "warehouse_id"), CellID: wmsInt(c, "cell_id"), StockID: wmsInt(c, "stock_id"), ItemID: wmsInt(c, "item_id"), Page: p, Limit: l, AvailableOnly: c.Query("available") == "true"})
	if e != nil {
		h.wmsError(c, e)
		return
	}
	ReturnResultResponse(c, 200, v)
}
func (h *Handler) wmsStockHistory(c *gin.Context) {
	id, ok := productID(c)
	if !ok {
		return
	}
	v, e := h.services.WMS.StockHistory(c.Request.Context(), id)
	if e != nil {
		h.wmsError(c, e)
		return
	}
	ReturnResultResponse(c, 200, gin.H{"movements": v})
}
func (h *Handler) wmsDocuments(c *gin.Context) {
	p, l := wmsPage(c)
	v, e := h.services.WMS.Documents(c.Request.Context(), model.DocumentFilter{Query: c.Query("q"), Kind: c.Query("kind"), Status: c.Query("status"), AssignedTo: c.Query("assigned_to"), TasksOnly: c.Query("tasks") == "true", WarehouseID: wmsInt(c, "warehouse_id"), Page: p, Limit: l})
	if e != nil {
		h.wmsError(c, e)
		return
	}
	ReturnResultResponse(c, 200, v)
}
func (h *Handler) wmsDocument(c *gin.Context) {
	id, ok := productID(c)
	if !ok {
		return
	}
	v, e := h.services.WMS.Document(c.Request.Context(), id)
	if e != nil {
		h.wmsError(c, e)
		return
	}
	ReturnResultResponse(c, 200, gin.H{"document": v})
}
func (h *Handler) wmsSaveDocument(c *gin.Context) {
	var d model.WMSDocument
	if !bind(c, &d) {
		return
	}
	if c.Param("id") != "" {
		var ok bool
		d.ID, ok = productID(c)
		if !ok {
			return
		}
	} else {
		d.ID = 0
	}
	v, e := h.services.WMS.SaveDocument(c.Request.Context(), d, c.GetString("username"))
	if e != nil {
		h.wmsError(c, e)
		return
	}
	ReturnResultResponse(c, 200, gin.H{"document": v})
}
func (h *Handler) wmsAction(c *gin.Context) {
	id, ok := productID(c)
	if !ok {
		return
	}
	var a model.WMSAction
	if !bind(c, &a) {
		return
	}
	v, e := h.services.WMS.Act(c.Request.Context(), id, c.Param("action"), a, c.GetString("username"), c.GetString("role"))
	if e != nil {
		h.wmsError(c, e)
		return
	}
	ReturnResultResponse(c, 200, gin.H{"document": v})
}

func (h *Handler) wmsWorkers(c *gin.Context) {
	v, e := h.services.WMS.Workers(c.Request.Context())
	if e != nil {
		h.wmsError(c, e)
		return
	}
	ReturnResultResponse(c, 200, gin.H{"workers": v})
}

func (h *Handler) wmsSellers(c *gin.Context) {
	sellers, err := h.services.WMS.Sellers(c.Request.Context(), c.Query("q"), wmsInt(c, "id"))
	if err != nil {
		h.wmsError(c, err)
		return
	}
	ReturnResultResponse(c, 200, gin.H{"sellers": sellers})
}

func (h *Handler) wmsDeleteWarehouse(c *gin.Context) {
	id, ok := productID(c)
	if !ok {
		return
	}
	if err := h.services.WMS.DeleteWarehouse(c.Request.Context(), id, c.GetString("username")); err != nil {
		h.wmsError(c, err)
		return
	}
	ReturnResultResponse(c, 200, gin.H{"deleted": id})
}
