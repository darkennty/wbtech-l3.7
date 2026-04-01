package handler

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/wb-go/wbf/zlog"
)

type resultResponse struct {
	Status int         `json:"status"`
	Result interface{} `json:"result"`
}

type errorResponse struct {
	Error string `json:"error"`
}

func ReturnErrorResponse(ctx *gin.Context, logger zlog.Zerolog, statusCode int, message string) {
	logger.Error().Msg(message)
	ctx.AbortWithStatusJSON(statusCode, errorResponse{message})
}

func ReturnResultResponse(ctx *gin.Context, status int, payload interface{}) {
	ctx.JSON(http.StatusOK, resultResponse{
		Status: status,
		Result: payload,
	})
}
