package model

import (
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type Item struct {
	ID        int       `json:"id"`
	Name      string    `json:"name" binding:"required"`
	Quantity  int       `json:"quantity" binding:"min=0"`
	Price     float64   `json:"price" binding:"gt=0"`
	UpdatedAt time.Time `json:"updated_at"`
}

type InventoryLog struct {
	ID        int       `json:"id"`
	ItemID    int       `json:"item_id"`
	Action    string    `json:"action"`
	OldData   any       `json:"old_data"`
	NewData   any       `json:"new_data"`
	ChangedBy string    `json:"changed_by"`
	ChangedAt time.Time `json:"changed_at"`
}

type Claims struct {
	Username string `json:"username"`
	Role     string `json:"role"`
	jwt.RegisteredClaims
}
