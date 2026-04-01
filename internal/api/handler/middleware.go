package handler

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"WBTech_L3.7/internal/model"
	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"github.com/wb-go/wbf/zlog"
)

func handlerFunc(logger zlog.Zerolog, f gin.HandlerFunc, requiredRoles ...string) gin.HandlerFunc {
	return func(c *gin.Context) {
		logInfo := fmt.Sprintf("[%s] %s %s", time.Now().Format(time.RFC3339), c.Request.Method, c.Request.RequestURI)
		logger.Info().Msg(logInfo)

		authHeader := c.GetHeader("Authorization")
		if authHeader == "" {
			ReturnErrorResponse(c, logger, http.StatusUnauthorized, "unauthorized: missing header")
			return
		}

		tokenString := strings.TrimPrefix(authHeader, "Bearer ")
		claims := &model.Claims{}

		token, err := jwt.ParseWithClaims(tokenString, claims, func(token *jwt.Token) (interface{}, error) {
			return jwtKey, nil
		})

		if err != nil || !token.Valid {
			ReturnErrorResponse(c, logger, http.StatusUnauthorized, "invalid token")
			return
		}

		if len(requiredRoles) > 0 {
			allowed := false
			for _, role := range requiredRoles {
				if claims.Role == role {
					allowed = true
					break
				}
			}

			if !allowed {
				ReturnErrorResponse(c, logger, http.StatusForbidden, "access denied: insufficient permissions")
				return
			}
		}

		c.Set("username", claims.Username)
		c.Set("role", claims.Role)

		f(c)
	}
}
