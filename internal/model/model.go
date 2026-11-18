package model

import (
	"time"
)

type Item struct {
	ID              int               `json:"id"`
	SKU             string            `json:"sku"`
	Name            string            `json:"name"`
	Description     string            `json:"description"`
	Category        string            `json:"category"`
	Status          string            `json:"status"`
	Barcode         string            `json:"barcode"`
	Version         int               `json:"version"`
	Details         ProductDetails    `json:"details"`
	Images          []ProductImage    `json:"images"`
	CreatedAt       time.Time         `json:"created_at"`
	LengthMM        int               `json:"length_mm"`
	WidthMM         int               `json:"width_mm"`
	HeightMM        int               `json:"height_mm"`
	WeightG         int               `json:"weight_g"`
	Characteristics map[string]string `json:"characteristics"`
	Quantity        int               `json:"quantity"`
	Price           float64           `json:"price"`
	UpdatedAt       time.Time         `json:"updated_at"`
}

type InventoryLog struct {
	ItemName  string    `json:"item_name"`
	ID        int       `json:"id"`
	ItemID    int       `json:"item_id"`
	Action    string    `json:"action"`
	OldData   any       `json:"old_data"`
	NewData   any       `json:"new_data"`
	ChangedBy string    `json:"changed_by"`
	ChangedAt time.Time `json:"changed_at"`
}
