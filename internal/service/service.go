package service

import (
	"context"

	"WBTech_L3.7/internal/model"
	"WBTech_L3.7/internal/repository"
)

type Warehouse interface {
	CreateItem(ctx context.Context, item model.Item, username string) (int, error)
	UpdateItem(ctx context.Context, item model.Item, username string) error
	DeleteItem(ctx context.Context, id int, username string) error
	GetAllItems(ctx context.Context) ([]model.Item, error)
	GetAuditLogs(ctx context.Context, fStr, tStr, user, action, idStr string) ([]model.InventoryLog, error)
}

type Service struct {
	Auth *AuthService
	Warehouse
}

func NewService(repo *repository.Repository) *Service {
	return &Service{
		Auth:      NewAuthService(repo.Auth),
		Warehouse: NewWarehouseService(repo),
	}
}
