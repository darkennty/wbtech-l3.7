package handler

import (
	"github.com/gin-gonic/gin"

	"wms_app/internal/service"
)

type Handler struct {
	services     *service.Service
	cookieSecure bool
}

func respond(c *gin.Context, status int, result any) {
	c.JSON(status, gin.H{"status": status, "result": result})
}

func NewRouter(services *service.Service, secure bool) *gin.Engine {
	h := &Handler{services: services, cookieSecure: secure}
	r := gin.New()
	_ = r.SetTrustedProxies(nil)
	r.Use(h.sameOrigin)

	r.POST("/login", h.handleLogin)
	r.POST("/auth/logout", h.handleLogout)
	r.GET("/auth/me", h.protected(h.handleMe))
	r.POST("/auth/password", h.protected(h.handlePassword))
	r.GET("/users", h.protected(h.handleUsers, "admin"))
	r.POST("/users", h.protected(h.handleCreateUser, "admin"))
	r.PATCH("/users/:id", h.protected(h.handleUpdateUser, "admin"))
	r.GET("/product-categories", h.protected(h.handleProductCategories))

	items := r.Group("/items")
	items.GET("", h.protected(h.handleGetAll))
	items.GET("/:id", h.protected(h.handleGetItem))
	items.GET("/:id/images/:image", h.protected(h.handleImage))
	items.GET("/logs", h.protected(h.handleGetLogs, "admin"))
	items.POST("", h.protected(h.handleCreate, "admin", "manager"))
	items.PUT("/:id", h.protected(h.handleUpdate, "admin", "manager"))
	items.DELETE("/:id", h.protected(h.handleDelete, "admin"))

	wms := r.Group("/wms")
	wms.GET("/workers", h.protected(h.wmsWorkers, "admin", "manager"))
	wms.GET("/sellers", h.protected(h.wmsSellers))
	wms.GET("/structure", h.protected(h.wmsStructure))
	wms.GET("/summary", h.protected(h.wmsSummary))
	wms.GET("/stock", h.protected(h.wmsStock))
	wms.GET("/stock/:id/history", h.protected(h.wmsStockHistory))
	wms.GET("/documents", h.protected(h.wmsDocuments))
	wms.GET("/documents/:id", h.protected(h.wmsDocument))
	wms.POST("/documents", h.protected(h.wmsSaveDocument, "admin", "manager"))
	wms.PUT("/documents/:id", h.protected(h.wmsSaveDocument, "admin", "manager"))
	wms.POST("/documents/:id/:action", h.protected(h.wmsAction, "admin", "manager"))
	wms.DELETE("/warehouses/:id", h.protected(h.wmsDeleteWarehouse, "admin"))
	wms.POST("/configuration/:entity", h.protected(h.wmsConfiguration, "admin"))
	wms.PUT("/configuration/:entity/:id", h.protected(h.wmsConfiguration, "admin"))

	r.Static("/static", "./web")
	r.GET("/", func(c *gin.Context) {
		c.File("./web/index.html")
	})

	return r
}
