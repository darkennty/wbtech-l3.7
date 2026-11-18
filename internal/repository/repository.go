package repository

import (
	"context"
	"time"

	"WBTech_L3.7/internal/model"
	"github.com/wb-go/wbf/dbpg"
	"github.com/wb-go/wbf/zlog"
)

type Warehouse interface {
	List(context.Context, model.ProductFilter) (model.ProductList, error)
	Image(context.Context, int, string) ([]byte, string, error)
	Create(ctx context.Context, item model.Item, user string) (int, string, error)
	GetAll(ctx context.Context) ([]model.Item, error)
	GetByID(ctx context.Context, id int) (*model.Item, error)
	GetLogs(ctx context.Context, from, to time.Time, user, action string, itemID int) ([]model.InventoryLog, error)
	Update(ctx context.Context, item model.Item, user string) error
	Delete(ctx context.Context, id int, user string) error
}

type Repository struct {
	Auth Auth
	WMS  *WMSRepository
	Warehouse
}

func NewRepository(db *dbpg.DB, logger zlog.Zerolog) *Repository {
	return &Repository{
		Auth:      NewAuthRepository(db.Master),
		WMS:       NewWMSRepository(db.Master),
		Warehouse: NewWarehouseRepository(db, logger),
	}
}
