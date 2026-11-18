package service

import (
	"context"
	"strconv"
	"time"

	"WBTech_L3.7/internal/model"
	"WBTech_L3.7/internal/repository"
)

type WarehouseService struct {
	repo repository.Warehouse
}

func NewWarehouseService(repo repository.Warehouse) *WarehouseService {
	return &WarehouseService{repo: repo}
}

func (s *WarehouseService) CreateItem(ctx context.Context, item model.Item, user string) (int, string, error) {
	if item.Quantity != 0 {
		return -1, "", &ValidationError{Fields: map[string]string{"quantity": "Остаток создаётся документом приёмки в разделе складских операций."}}
	}
	for _, im := range item.Images {
		if im.ID != "" {
			return -1, "", repository.ErrImageOwnership
		}
	}
	if item.Status == "archived" && item.Quantity > 0 {
		return -1, "", repository.ErrHasStock
	}
	if err := validateProduct(&item); err != nil {
		return -1, "", err
	}

	return s.repo.Create(ctx, item, user)
}

func (s *WarehouseService) UpdateItem(ctx context.Context, item model.Item, user string) error {
	if err := validateProduct(&item); err != nil {
		return err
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

func (s *WarehouseService) ListItems(ctx context.Context, f model.ProductFilter) (model.ProductList, error) {
	return s.repo.List(ctx, f)
}
func (s *WarehouseService) GetItem(ctx context.Context, id int) (*model.Item, error) {
	return s.repo.GetByID(ctx, id)
}
func (s *WarehouseService) GetImage(ctx context.Context, id int, key string) ([]byte, string, error) {
	return s.repo.Image(ctx, id, key)
}
