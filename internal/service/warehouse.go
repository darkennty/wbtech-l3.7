package service

import (
	"context"
	"strconv"
	"time"

	"wms_app/internal/model"
	"wms_app/internal/repository"
)

type Service struct {
	Auth  *AuthService
	Store *repository.Repository
}

func New(repo *repository.Repository) *Service {
	return &Service{Auth: NewAuthService(repo), Store: repo}
}

func (s *Service) CreateItem(ctx context.Context, item model.Item, user string) (int, string, error) {
	if item.Quantity != 0 {
		return -1, "", &ValidationError{Fields: map[string]string{"quantity": "Остаток создаётся документом приёмки в разделе складских операций."}}
	}
	for _, im := range item.Images {
		if im.ID != "" {
			return -1, "", repository.ErrImageOwnership
		}
	}
	if err := validateProduct(&item); err != nil {
		return -1, "", err
	}

	return s.Store.Create(ctx, item, user)
}

func (s *Service) UpdateItem(ctx context.Context, item model.Item, user string) error {
	if err := validateProduct(&item); err != nil {
		return err
	}

	return s.Store.Update(ctx, item, user)
}

func (s *Service) GetAuditLogs(ctx context.Context, fromStr, toStr, user, action, idStr string) ([]model.InventoryLog, error) {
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
	return s.Store.GetLogs(ctx, from, to, user, action, itemID)
}
