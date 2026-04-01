package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"WBTech_L3.7/internal/model"
	"github.com/wb-go/wbf/dbpg"
	"github.com/wb-go/wbf/zlog"
)

type WarehouseRepository struct {
	db     *dbpg.DB
	logger zlog.Zerolog
}

func NewWarehouseRepository(db *dbpg.DB, logger zlog.Zerolog) *WarehouseRepository {
	return &WarehouseRepository{
		db:     db,
		logger: logger,
	}
}

func (r *WarehouseRepository) setDbUser(tx *sql.Tx, user string) {
	_, _ = tx.Exec(fmt.Sprintf("SET LOCAL my.username = '%s'", user))
}

func (r *WarehouseRepository) Create(ctx context.Context, item model.Item, user string) (int, error) {
	tx, _ := r.db.BeginTx(ctx, nil)
	defer func(tx *sql.Tx) {
		rollbackErr := tx.Rollback()
		if rollbackErr != nil && !errors.Is(rollbackErr, sql.ErrTxDone) {
			r.logger.Error().Err(rollbackErr).Msg("error rolling back transaction")
		}
	}(tx)

	r.setDbUser(tx, user)

	var id int
	err := tx.QueryRowContext(ctx, "INSERT INTO items (name, quantity, price) VALUES ($1, $2, $3) RETURNING id", item.Name, item.Quantity, item.Price).Scan(&id)
	if err != nil {
		return 0, err
	}

	return id, tx.Commit()
}

func (r *WarehouseRepository) Update(ctx context.Context, item model.Item, user string) error {
	tx, _ := r.db.BeginTx(ctx, nil)
	defer func(tx *sql.Tx) {
		rollbackErr := tx.Rollback()
		if rollbackErr != nil && !errors.Is(rollbackErr, sql.ErrTxDone) {
			r.logger.Error().Err(rollbackErr).Msg("error rolling back transaction")
		}
	}(tx)

	r.setDbUser(tx, user)

	_, err := tx.ExecContext(ctx, "UPDATE items SET name=$1, quantity=$2, price=$3, updated_at=NOW() WHERE id=$4", item.Name, item.Quantity, item.Price, item.ID)
	if err != nil {
		return err
	}

	return tx.Commit()
}

func (r *WarehouseRepository) Delete(ctx context.Context, id int, user string) error {
	tx, _ := r.db.BeginTx(ctx, nil)
	defer func(tx *sql.Tx) {
		rollbackErr := tx.Rollback()
		if rollbackErr != nil && !errors.Is(rollbackErr, sql.ErrTxDone) {
			r.logger.Error().Err(rollbackErr).Msg("error rolling back transaction")
		}
	}(tx)

	r.setDbUser(tx, user)

	_, err := tx.ExecContext(ctx, "DELETE FROM items WHERE id=$1", id)
	if err != nil {
		return err
	}

	return tx.Commit()
}

func (r *WarehouseRepository) GetAll(ctx context.Context) ([]model.Item, error) {
	rows, err := r.db.QueryContext(ctx, "SELECT id, name, quantity, price, COALESCE(updated_at, NOW()) FROM items ORDER BY id DESC")
	if err != nil {
		return nil, err
	}

	defer func(rows *sql.Rows) {
		closingRowsErr := rows.Close()
		if closingRowsErr != nil {
			r.logger.Error().Err(closingRowsErr).Msg("error closing rows")
		}
	}(rows)

	var items []model.Item
	for rows.Next() {
		var i model.Item
		if err := rows.Scan(&i.ID, &i.Name, &i.Quantity, &i.Price, &i.UpdatedAt); err == nil {
			items = append(items, i)
		}
	}

	return items, nil
}

func (r *WarehouseRepository) GetByID(ctx context.Context, id int) (*model.Item, error) {
	var i model.Item
	err := r.db.QueryRowContext(ctx, "SELECT id, name, quantity, price, updated_at FROM items WHERE id=$1", id).Scan(&i.ID, &i.Name, &i.Quantity, &i.Price, &i.UpdatedAt)
	return &i, err
}

func (r *WarehouseRepository) GetLogs(ctx context.Context, from, to time.Time, user, action string, itemID int) ([]model.InventoryLog, error) {
	query := `SELECT id, item_id, action, old_data, new_data, changed_by, changed_at FROM inventory_log WHERE changed_at BETWEEN $1 AND $2`
	args := []any{from, to}
	if user != "" {
		query += fmt.Sprintf(" AND changed_by ILIKE $%d", len(args)+1)
		args = append(args, "%"+user+"%")
	}
	if action != "" {
		query += fmt.Sprintf(" AND action = $%d", len(args)+1)
		args = append(args, action)
	}
	if itemID > 0 {
		query += fmt.Sprintf(" AND item_id = $%d", len(args)+1)
		args = append(args, itemID)
	}
	query += " ORDER BY id DESC"

	rows, _ := r.db.QueryContext(ctx, query, args...)
	defer func(rows *sql.Rows) {
		closingRowsErr := rows.Close()
		if closingRowsErr != nil {
			r.logger.Error().Err(closingRowsErr).Msg("error closing rows")
		}
	}(rows)

	var logs []model.InventoryLog
	for rows.Next() {
		var l model.InventoryLog
		var o, n []byte
		if err := rows.Scan(&l.ID, &l.ItemID, &l.Action, &o, &n, &l.ChangedBy, &l.ChangedAt); err == nil {
			_ = json.Unmarshal(o, &l.OldData)
			_ = json.Unmarshal(n, &l.NewData)
			logs = append(logs, l)
		}
	}
	return logs, nil
}
