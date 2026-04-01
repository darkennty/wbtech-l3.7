package handler

import (
	"WBTech_L3.7/internal/service"
	"github.com/gin-gonic/gin"
	"github.com/wb-go/wbf/ginext"
	"github.com/wb-go/wbf/zlog"
)

type Handler struct {
	services *service.Service
	logger   zlog.Zerolog
}

func NewHandler(services *service.Service, logger zlog.Zerolog) *Handler {
	return &Handler{
		services: services,
		logger:   logger,
	}
}

func (h *Handler) InitRoutes() *ginext.Engine {
	r := ginext.New("")

	r.POST("/login", h.handleLogin)

	items := r.Group("/items")
	{
		items.GET("", handlerFunc(h.logger, h.handleGetAll))
		items.GET("/logs", handlerFunc(h.logger, h.handleGetLogs, "admin"))

		items.POST("", handlerFunc(h.logger, h.handleCreate, "admin", "manager"))
		
		items.PUT("/:id", handlerFunc(h.logger, h.handleUpdate, "admin", "manager"))

		items.DELETE("/:id", handlerFunc(h.logger, h.handleDelete, "admin"))
	}

	r.Static("/static", "./web")
	r.GET("/", func(c *gin.Context) {
		c.File("./web/index.html")
	})

	return r
}
