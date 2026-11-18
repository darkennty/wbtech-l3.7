package service

import (
	"context"

	"WBTech_L3.7/internal/model"
	"WBTech_L3.7/internal/repository"
)

type Warehouse interface {
	ListItems(context.Context, model.ProductFilter) (model.ProductList, error)
	GetItem(context.Context, int) (*model.Item, error)
	GetImage(context.Context, int, string) ([]byte, string, error)
	CreateItem(ctx context.Context, item model.Item, username string) (int, string, error)
	UpdateItem(ctx context.Context, item model.Item, username string) error
	DeleteItem(ctx context.Context, id int, username string) error
	GetAllItems(ctx context.Context) ([]model.Item, error)
	GetAuditLogs(ctx context.Context, fStr, tStr, user, action, idStr string) ([]model.InventoryLog, error)
}

type Service struct {
	Auth *AuthService
	WMS  *WMSService
	Warehouse
}

func NewService(repo *repository.Repository) *Service {
	return &Service{
		Auth:      NewAuthService(repo.Auth),
		WMS:       NewWMSService(repo.WMS),
		Warehouse: NewWarehouseService(repo),
	}
}
