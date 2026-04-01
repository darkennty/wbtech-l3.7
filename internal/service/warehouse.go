package service

import (
	"context"
	"errors"
	"strconv"
	"time"

	"WBTech_L3.7/internal/model"
	"WBTech_L3.7/internal/repository"
)

var ErrInvalidName = errors.New("incorrect item name (cannot be empty)")
var ErrInvalidPrice = errors.New("incorrect item price (must be greater than zero)")
var ErrInvalidQty = errors.New("incorrect item quantity (must be a non-negative number)")

type WarehouseService struct {
	repo repository.Warehouse
}

func NewWarehouseService(repo repository.Warehouse) *WarehouseService {
	return &WarehouseService{repo: repo}
}

func (s *WarehouseService) CreateItem(ctx context.Context, item model.Item, user string) (int, error) {
	if item.Name == "" {
		return -1, ErrInvalidName
	}
	if item.Price <= 0 {
		return -1, ErrInvalidPrice
	}
	if item.Quantity < 0 {
		return -1, ErrInvalidQty
	}

	return s.repo.Create(ctx, item, user)
}

func (s *WarehouseService) UpdateItem(ctx context.Context, item model.Item, user string) error {
	if item.Name == "" {
		return ErrInvalidName
	}
	if item.Price <= 0 {
		return ErrInvalidPrice
	}
	if item.Quantity < 0 {
		return ErrInvalidQty
	}

	return s.repo.Update(ctx, item, user)
}

func (s *WarehouseService) GetAuditLogs(ctx context.Context, fromStr, toStr, user, action, idStr string) ([]model.InventoryLog, error) {
	from, _ := time.Parse("2006-01-02", fromStr)
	if from.IsZero() {
		from = time.Now().AddDate(-10, 0, 0)
	}

	to, _ := time.Parse("2006-01-02", toStr)
	if to.IsZero() {
		to = time.Now().AddDate(0, 0, 1)
	} else {
		to = to.Add(24 * time.Hour)
	}

	itemID, _ := strconv.Atoi(idStr)
	return s.repo.GetLogs(ctx, from, to, user, action, itemID)
}

func (s *WarehouseService) GetAllItems(ctx context.Context) ([]model.Item, error) {
	return s.repo.GetAll(ctx)
}
func (s *WarehouseService) DeleteItem(ctx context.Context, id int, user string) error {
	return s.repo.Delete(ctx, id, user)
}
