package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"unicode/utf8"

	"WBTech_L3.7/internal/model"
	"github.com/lib/pq"
)

const inventoryLock = 71837001

type WMSError struct {
	Message string
	Fields  map[string]string
	Status  int
}

func (e *WMSError) Error() string  { return e.Message }
func wmsFail(message string) error { return &WMSError{Message: message, Status: 409} }
func wmsField(key, message string) error {
	return &WMSError{Message: "Проверьте отмеченные поля.", Fields: map[string]string{key: message}, Status: 422}
}
func wmsDBError(e error) error {
	var p *pq.Error
	if errors.As(e, &p) && p.Code == "23505" {
		return wmsFail("Такой код, адрес ячейки или серийный номер уже существует.")
	}
	if errors.As(e, &p) && p.Code == "23503" {
		return wmsFail("Связанная запись не найдена. Обновите данные и повторите действие.")
	}
	return e
}

type WMSRepository struct{ db *sql.DB }

func NewWMSRepository(db *sql.DB) *WMSRepository { return &WMSRepository{db: db} }
func (r *WMSRepository) begin(ctx context.Context, user string) (*sql.Tx, error) {
	tx, e := r.db.BeginTx(ctx, nil)
	if e != nil {
		return nil, e
	}
	if _, e = tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock($1)`, inventoryLock); e != nil {
		tx.Rollback()
		return nil, e
	}
	if _, e = tx.ExecContext(ctx, `SELECT set_config('my.username',$1,true)`, user); e != nil {
		tx.Rollback()
		return nil, e
	}
	return tx, nil
}

type queryer interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func (r *WMSRepository) Structure(ctx context.Context) (model.WMSStructure, error) {
	out := model.WMSStructure{Warehouses: []model.Facility{}, Partners: []model.Partner{}, Zones: []model.Zone{}, Cells: []model.Cell{}}
	rows, e := r.db.QueryContext(ctx, `SELECT id,code,name,address,active,city FROM wms_warehouses ORDER BY name,id`)
	if e != nil {
		return out, e
	}
	for rows.Next() {
		var v model.Facility
		if e = rows.Scan(&v.ID, &v.Code, &v.Name, &v.Address, &v.Active, &v.City); e != nil {
			rows.Close()
			return out, e
		}
		out.Warehouses = append(out.Warehouses, v)
	}
	e = rows.Err()
	rows.Close()
	if e != nil {
		return out, e
	}
	rows, e = r.db.QueryContext(ctx, `SELECT id,kind,code,name,address,contact,active,city FROM wms_partners ORDER BY name,id`)
	if e != nil {
		return out, e
	}
	for rows.Next() {
		var v model.Partner
		if e = rows.Scan(&v.ID, &v.Kind, &v.Code, &v.Name, &v.Address, &v.Contact, &v.Active, &v.City); e != nil {
			rows.Close()
			return out, e
		}
		out.Partners = append(out.Partners, v)
	}
	e = rows.Err()
	rows.Close()
	if e != nil {
		return out, e
	}
	rows, e = r.db.QueryContext(ctx, `SELECT id,warehouse_id,code,name,purpose,climate,categories,temperature_min,temperature_max,active FROM wms_zones ORDER BY code,id`)
	if e != nil {
		return out, e
	}
	for rows.Next() {
		var v model.Zone
		var cats []byte
		if e = rows.Scan(&v.ID, &v.WarehouseID, &v.Code, &v.Name, &v.Purpose, &v.Climate, &cats, &v.TemperatureMin, &v.TemperatureMax, &v.Active); e != nil {
			rows.Close()
			return out, e
		}
		if e = json.Unmarshal(cats, &v.Categories); e != nil {
			rows.Close()
			return out, e
		}
		out.Zones = append(out.Zones, v)
	}
	e = rows.Err()
	rows.Close()
	if e != nil {
		return out, e
	}
	rows, e = r.db.QueryContext(ctx, `SELECT c.id,c.zone_id,c.code,c.rack,c.tier,c.position,c.length_mm,c.width_mm,c.height_mm,c.max_weight_g,c.max_units,c.blocked,COALESCE(c.climate,''),c.temperature_min,c.temperature_max,
 COALESCE(sum(s.quantity),0),COALESCE(sum(s.reserved),0),COALESCE(sum(s.quantity::bigint*COALESCE((i.details->>'gross_weight_g')::bigint,0)),0),
 COALESCE(sum(s.quantity::numeric*COALESCE((i.details->>'package_length_mm')::bigint,0)*COALESCE((i.details->>'package_width_mm')::bigint,0)*COALESCE((i.details->>'package_height_mm')::bigint,0)),0)
 FROM wms_cells c LEFT JOIN wms_stock s ON s.cell_id=c.id LEFT JOIN wms_lots l ON l.id=s.lot_id LEFT JOIN items i ON i.id=l.item_id GROUP BY c.id ORDER BY c.zone_id,c.rack,c.tier,c.position`)
	if e != nil {
		return out, e
	}
	for rows.Next() {
		var v model.Cell
		if e = rows.Scan(&v.ID, &v.ZoneID, &v.Code, &v.Rack, &v.Tier, &v.Position, &v.LengthMM, &v.WidthMM, &v.HeightMM, &v.MaxWeightG, &v.MaxUnits, &v.Blocked, &v.Climate, &v.TemperatureMin, &v.TemperatureMax, &v.Quantity, &v.Reserved, &v.UsedWeightG, &v.UsedVolumeMM3); e != nil {
			rows.Close()
			return out, e
		}
		out.Cells = append(out.Cells, v)
	}
	e = rows.Err()
	rows.Close()
	return out, e
}
func validText(s string, min, max int) bool {
	n := utf8.RuneCountInString(strings.TrimSpace(s))
	return n >= min && n <= max
}
func (r *WMSRepository) SaveConfiguration(ctx context.Context, kind string, id int, raw json.RawMessage, user string) (int, error) {
	tx, e := r.begin(ctx, user)
	if e != nil {
		return 0, e
	}
	defer tx.Rollback()
	var exists bool
	if id > 0 {
		table := map[string]string{"warehouses": "wms_warehouses", "partners": "wms_partners", "zones": "wms_zones", "cells": "wms_cells"}[kind]
		if table == "" {
			return 0, sql.ErrNoRows
		}
		if e = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM `+table+` WHERE id=$1)`, id).Scan(&exists); e != nil {
			return 0, e
		}
		if !exists {
			return 0, sql.ErrNoRows
		}
	}
	codeName := func(code, name string) error {
		if !validText(code, 1, 32) {
			return wmsField("code", "Код: от 1 до 32 символов.")
		}
		if !validText(name, 2, 120) {
			return wmsField("name", "Название: от 2 до 120 символов.")
		}
		return nil
	}
	switch kind {
	case "warehouses":
		v := model.Facility{Active: true}
		if json.Unmarshal(raw, &v) != nil {
			return 0, wmsField("name", "Проверьте формат данных.")
		}
		v.Code = strings.TrimSpace(v.Code)
		v.Name = strings.TrimSpace(v.Name)
		v.City = strings.TrimSpace(v.City)
		if e = codeName(v.Code, v.Name); e != nil {
			return 0, e
		}
		if !validText(v.City, 2, 120) {
			return 0, wmsField("city", "Укажите город склада.")
		}
		if !validText(v.Address, 0, 500) {
			return 0, wmsField("address", "Адрес — до 500 символов.")
		}
		if id > 0 && !v.Active {
			if e = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM wms_stock s JOIN wms_cells c ON c.id=s.cell_id JOIN wms_zones z ON z.id=c.zone_id WHERE z.warehouse_id=$1 AND s.quantity>0) OR EXISTS(SELECT 1 FROM wms_documents WHERE (from_warehouse_id=$1 OR to_warehouse_id=$1) AND status NOT IN ('completed','cancelled','rejected'))`, id).Scan(&exists); e != nil {
				return 0, e
			}
			if exists {
				return 0, wmsFail("На складе есть остатки или незавершённые документы. Сначала завершите операции.")
			}
		}
		if id == 0 {
			e = tx.QueryRowContext(ctx, `INSERT INTO wms_warehouses(code,name,address,active,city) VALUES($1,$2,$3,$4,$5) RETURNING id`, v.Code, v.Name, v.Address, v.Active, v.City).Scan(&id)
		} else {
			_, e = tx.ExecContext(ctx, `UPDATE wms_warehouses SET code=$2,name=$3,address=$4,active=$5,city=$6 WHERE id=$1`, id, v.Code, v.Name, v.Address, v.Active, v.City)
		}
	case "partners":
		v := model.Partner{Facility: model.Facility{Active: true}}
		if json.Unmarshal(raw, &v) != nil {
			return 0, wmsField("name", "Проверьте формат данных.")
		}
		v.Code = strings.TrimSpace(v.Code)
		v.Name = strings.TrimSpace(v.Name)
		v.City = strings.TrimSpace(v.City)
		if e = codeName(v.Code, v.Name); e != nil {
			return 0, e
		}
		if !slices.Contains([]string{"supplier", "pickup", "seller"}, v.Kind) {
			return 0, wmsField("kind", "Выберите поставщика, продавца или ПВЗ.")
		}
		if (v.Kind == "pickup" && !validText(v.City, 2, 120)) || !validText(v.City, 0, 120) {
			return 0, wmsField("city", "Укажите город ПВЗ.")
		}
		if !validText(v.Address, 0, 500) || !validText(v.Contact, 0, 300) {
			return 0, wmsField("contact", "Адрес — до 500, контакт — до 300 символов.")
		}
		if id > 0 {
			var oldKind string
			if e = tx.QueryRowContext(ctx, `SELECT kind FROM wms_partners WHERE id=$1`, id).Scan(&oldKind); e != nil {
				return 0, e
			}
			if oldKind != v.Kind {
				return 0, wmsFail("Тип существующего контрагента менять нельзя. Создайте новую запись.")
			}
		}
		if id == 0 {
			e = tx.QueryRowContext(ctx, `INSERT INTO wms_partners(kind,code,name,address,contact,active,city) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`, v.Kind, v.Code, v.Name, v.Address, v.Contact, v.Active, v.City).Scan(&id)
		} else {
			_, e = tx.ExecContext(ctx, `UPDATE wms_partners SET code=$2,name=$3,address=$4,contact=$5,active=$6,city=$7 WHERE id=$1`, id, v.Code, v.Name, v.Address, v.Contact, v.Active, v.City)
		}
	case "zones":
		v := model.Zone{Active: true, Categories: []string{}}
		if json.Unmarshal(raw, &v) != nil {
			return 0, wmsField("name", "Проверьте формат данных.")
		}
		v.Code = strings.TrimSpace(v.Code)
		v.Name = strings.TrimSpace(v.Name)
		if e = codeName(v.Code, v.Name); e != nil {
			return 0, e
		}
		if !slices.Contains([]string{"storage", "receiving", "shipping", "quarantine"}, v.Purpose) {
			return 0, wmsField("purpose", "Выберите назначение зоны.")
		}
		if !slices.Contains([]string{"dry", "chilled", "frozen", "chemicals"}, v.Climate) {
			return 0, wmsField("climate", "Выберите условия хранения.")
		}
		if (v.TemperatureMin == nil) != (v.TemperatureMax == nil) {
			return 0, wmsField("temperature_min", "Укажите обе границы температуры.")
		}
		if v.TemperatureMin != nil && (math.IsNaN(*v.TemperatureMin) || math.IsNaN(*v.TemperatureMax) || *v.TemperatureMin < -100 || *v.TemperatureMax > 100 || *v.TemperatureMin > *v.TemperatureMax) {
			return 0, wmsField("temperature_min", "Допустимый диапазон от −100 до +100 °C, минимум не больше максимума.")
		}
		if slices.Contains([]string{"chilled", "frozen"}, v.Climate) && v.TemperatureMin == nil {
			return 0, wmsField("temperature_min", "Укажите рабочий диапазон зоны.")
		}
		if v.Climate == "frozen" && *v.TemperatureMax > 0 {
			return 0, wmsField("temperature_max", "Морозильная зона: максимум не выше 0 °C.")
		}
		for _, cat := range v.Categories {
			if !slices.Contains([]string{"clothing", "shoes", "chemicals", "food", "electronics", "furniture", "cosmetics", "other"}, cat) {
				return 0, wmsField("categories", "Неизвестная категория.")
			}
		}
		if e = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM wms_warehouses WHERE id=$1 AND active)`, v.WarehouseID).Scan(&exists); e != nil {
			return 0, e
		}
		if !exists {
			return 0, wmsField("warehouse_id", "Выберите действующий склад.")
		}
		cats, _ := json.Marshal(v.Categories)
		if id > 0 {
			var parent int
			var changed bool
			e = tx.QueryRowContext(ctx, `SELECT warehouse_id,(purpose<>$2 OR climate<>$3 OR categories<>$4::jsonb OR temperature_min IS DISTINCT FROM $5::numeric OR temperature_max IS DISTINCT FROM $6::numeric OR active<>$7) FROM wms_zones WHERE id=$1`, id, v.Purpose, v.Climate, string(cats), v.TemperatureMin, v.TemperatureMax, v.Active).Scan(&parent, &changed)
			if e != nil {
				return 0, e
			}
			if parent != v.WarehouseID {
				return 0, wmsFail("Перенос зоны на другой склад изменит адреса хранения. Создайте новую зону.")
			}
			if changed {
				e = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM wms_stock s JOIN wms_cells c ON c.id=s.cell_id WHERE c.zone_id=$1 AND s.quantity>0)`, id).Scan(&exists)
				if e != nil {
					return 0, e
				}
				if exists {
					return 0, wmsFail("Сначала освободите зону от товаров, затем меняйте её условия хранения.")
				}
			}
		}
		if id == 0 {
			e = tx.QueryRowContext(ctx, `INSERT INTO wms_zones(warehouse_id,code,name,purpose,climate,categories,temperature_min,temperature_max,active) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, v.WarehouseID, v.Code, v.Name, v.Purpose, v.Climate, string(cats), v.TemperatureMin, v.TemperatureMax, v.Active).Scan(&id)
		} else {
			_, e = tx.ExecContext(ctx, `UPDATE wms_zones SET code=$2,name=$3,purpose=$4,climate=$5,categories=$6,temperature_min=$7,temperature_max=$8,active=$9 WHERE id=$1`, id, v.Code, v.Name, v.Purpose, v.Climate, string(cats), v.TemperatureMin, v.TemperatureMax, v.Active)
		}
	case "cells":
		var v model.Cell
		if json.Unmarshal(raw, &v) != nil {
			return 0, wmsField("code", "Проверьте числовые поля.")
		}
		v.Code = strings.TrimSpace(v.Code)
		if !validText(v.Code, 1, 32) {
			return 0, wmsField("code", "Код: от 1 до 32 символов.")
		}
		for key, n := range map[string]int{"rack": v.Rack, "tier": v.Tier, "position": v.Position, "length_mm": v.LengthMM, "width_mm": v.WidthMM, "height_mm": v.HeightMM, "max_units": v.MaxUnits} {
			if n < 1 || n > 100000 {
				return 0, wmsField(key, "Целое число от 1 до 100 000.")
			}
		}

		if !slices.Contains([]string{"", "dry", "chilled", "frozen", "chemicals"}, v.Climate) {
			return 0, wmsField("climate", "Выберите условия ячейки или наследование от зоны.")
		}
		if v.Climate == "" && (v.TemperatureMin != nil || v.TemperatureMax != nil) {
			return 0, wmsField("climate", "Для собственного диапазона температуры укажите условия ячейки.")
		}
		if (v.TemperatureMin == nil) != (v.TemperatureMax == nil) {
			return 0, wmsField("temperature_min", "Укажите обе границы температуры.")
		}
		if v.TemperatureMin != nil && (*v.TemperatureMin < -100 || *v.TemperatureMax > 100 || *v.TemperatureMin > *v.TemperatureMax) {
			return 0, wmsField("temperature_min", "Температура от −100 до +100 °C, минимум не больше максимума.")
		}
		if (v.Climate == "chilled" || v.Climate == "frozen") && v.TemperatureMin == nil {
			return 0, wmsField("temperature_min", "Укажите рабочую температуру ячейки.")
		}
		if v.Climate == "frozen" && *v.TemperatureMax > 0 {
			return 0, wmsField("temperature_max", "Для морозильника максимум не выше 0 °C.")
		}
		if v.MaxWeightG < 1 || v.MaxWeightG > 100000000000 {
			return 0, wmsField("max_weight_g", "Грузоподъёмность: от 1 до 100 000 000 000 г.")
		}
		if e = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM wms_zones z JOIN wms_warehouses w ON w.id=z.warehouse_id WHERE z.id=$1 AND z.active AND w.active)`, v.ZoneID).Scan(&exists); e != nil {
			return 0, e
		}
		if !exists {
			return 0, wmsField("zone_id", "Выберите действующую зону.")
		}
		if id > 0 {
			var parent int
			var changed bool
			e = tx.QueryRowContext(ctx, `SELECT zone_id,(rack<>$2 OR tier<>$3 OR position<>$4 OR length_mm<>$5 OR width_mm<>$6 OR height_mm<>$7 OR max_weight_g<>$8 OR max_units<>$9 OR climate IS DISTINCT FROM NULLIF($10,'') OR temperature_min IS DISTINCT FROM $11::numeric OR temperature_max IS DISTINCT FROM $12::numeric) FROM wms_cells WHERE id=$1`, id, v.Rack, v.Tier, v.Position, v.LengthMM, v.WidthMM, v.HeightMM, v.MaxWeightG, v.MaxUnits, v.Climate, v.TemperatureMin, v.TemperatureMax).Scan(&parent, &changed)
			if e != nil {
				return 0, e
			}
			if parent != v.ZoneID {
				return 0, wmsFail("Ячейка привязана к своей зоне. Создайте новую ячейку.")
			}
			if changed || v.Blocked {
				e = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM wms_stock WHERE cell_id=$1 AND (reserved>0 OR ($2 AND quantity>0)))`, id, changed).Scan(&exists)
				if e != nil {
					return 0, e
				}
				if exists {
					return 0, wmsFail("Для изменения параметров освободите ячейку; для блокировки сначала снимите резервы.")
				}
			}
		}
		if id == 0 {
			e = tx.QueryRowContext(ctx, `INSERT INTO wms_cells(zone_id,code,rack,tier,position,length_mm,width_mm,height_mm,max_weight_g,max_units,blocked,climate,temperature_min,temperature_max) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NULLIF($12,''),$13,$14) RETURNING id`, v.ZoneID, v.Code, v.Rack, v.Tier, v.Position, v.LengthMM, v.WidthMM, v.HeightMM, v.MaxWeightG, v.MaxUnits, v.Blocked, v.Climate, v.TemperatureMin, v.TemperatureMax).Scan(&id)
		} else {
			_, e = tx.ExecContext(ctx, `UPDATE wms_cells SET code=$2,rack=$3,tier=$4,position=$5,length_mm=$6,width_mm=$7,height_mm=$8,max_weight_g=$9,max_units=$10,blocked=$11,climate=NULLIF($12,''),temperature_min=$13,temperature_max=$14 WHERE id=$1`, id, v.Code, v.Rack, v.Tier, v.Position, v.LengthMM, v.WidthMM, v.HeightMM, v.MaxWeightG, v.MaxUnits, v.Blocked, v.Climate, v.TemperatureMin, v.TemperatureMax)
		}
	default:
		return 0, sql.ErrNoRows
	}
	if e != nil {
		return 0, wmsDBError(e)
	}
	if _, e = tx.ExecContext(ctx, `INSERT INTO wms_setup_log(entity,entity_id,actor,data) VALUES($1,$2,$3,$4)`, kind, id, user, string(raw)); e != nil {
		return 0, e
	}
	return id, tx.Commit()
}

const stockSelect = `SELECT s.id,l.item_id,i.sku,i.name,i.category,i.details,w.id,w.name,c.id,c.code,z.name,l.id,l.number,l.serial,COALESCE(l.manufactured_on::text,''),COALESCE(l.expires_on::text,''),COALESCE(l.supplier_id,0),COALESCE(p.name,''),s.condition,s.quantity,s.reserved,s.quantity-s.reserved,s.version,COALESCE(l.owner_id,0),COALESCE(o.name,'') FROM wms_stock s JOIN wms_lots l ON l.id=s.lot_id JOIN items i ON i.id=l.item_id JOIN wms_cells c ON c.id=s.cell_id JOIN wms_zones z ON z.id=c.zone_id JOIN wms_warehouses w ON w.id=z.warehouse_id LEFT JOIN wms_partners p ON p.id=l.supplier_id LEFT JOIN wms_partners o ON o.id=l.owner_id `

func scanStock(row scanner) (model.Stock, error) {
	var v model.Stock
	var d []byte
	e := row.Scan(&v.ID, &v.ItemID, &v.SKU, &v.Name, &v.Category, &d, &v.WarehouseID, &v.Warehouse, &v.CellID, &v.Cell, &v.Zone, &v.LotID, &v.LotNumber, &v.Serial, &v.ManufacturedOn, &v.ExpiresOn, &v.SupplierID, &v.Supplier, &v.Condition, &v.Quantity, &v.Reserved, &v.Available, &v.Version, &v.OwnerID, &v.Owner)
	if e == nil {
		e = json.Unmarshal(d, &v.Details)
	}
	return v, e
}
func getStock(ctx context.Context, q queryer, id int) (model.Stock, error) {
	return scanStock(q.QueryRowContext(ctx, stockSelect+`WHERE s.id=$1`, id))
}
func (r *WMSRepository) Stock(ctx context.Context, f model.StockFilter) (model.StockList, error) {
	out := model.StockList{Stock: []model.Stock{}, Page: f.Page, Limit: f.Limit}
	where := ` WHERE (s.quantity>0 OR $7>0) AND ($7=0 OR s.id=$7) AND ($8=0 OR l.owner_id=$8) AND ($1=0 OR w.id=$1) AND ($2=0 OR c.id=$2) AND ($3=0 OR i.id=$3) AND ($4='' OR s.condition=$4) AND (NOT $5 OR s.quantity>s.reserved) AND ($6='%%' OR i.name ILIKE $6 OR i.sku ILIKE $6 OR i.barcode ILIKE $6 OR l.number ILIKE $6 OR l.serial ILIKE $6 OR c.code ILIKE $6)`
	args := []any{f.WarehouseID, f.CellID, f.ItemID, f.Condition, f.AvailableOnly, "%" + f.Query + "%", f.StockID, f.OwnerID}
	e := r.db.QueryRowContext(ctx, `SELECT count(*) FROM (`+stockSelect+where+`) q`, args...).Scan(&out.Total)
	if e != nil {
		return out, e
	}
	args = append(args, f.Limit, (f.Page-1)*f.Limit)
	rows, e := r.db.QueryContext(ctx, stockSelect+where+` ORDER BY l.expires_on NULLS LAST,l.id,c.code LIMIT $9 OFFSET $10`, args...)
	if e != nil {
		return out, e
	}
	defer rows.Close()
	for rows.Next() {
		v, e := scanStock(rows)
		if e != nil {
			return out, e
		}
		out.Stock = append(out.Stock, v)
	}
	return out, rows.Err()
}
func (r *WMSRepository) StockHistory(ctx context.Context, id int) ([]map[string]any, error) {
	rows, e := r.db.QueryContext(ctx, `SELECT l.id,COALESCE(d.id,0),COALESCE(d.number,'Начальный остаток'),l.delta,l.balance,l.actor,l.created_at FROM wms_ledger l LEFT JOIN wms_documents d ON d.id=l.document_id WHERE l.stock_id=$1 ORDER BY l.id DESC LIMIT 200`, id)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var lid, did, delta, balance int
		var number, actor string
		var stamp any
		if e = rows.Scan(&lid, &did, &number, &delta, &balance, &actor, &stamp); e != nil {
			return nil, e
		}
		out = append(out, map[string]any{"id": lid, "document_id": did, "number": number, "delta": delta, "balance": balance, "actor": actor, "created_at": stamp})
	}
	return out, rows.Err()
}
func lineField(n int, key, message string) error {
	return wmsField(fmt.Sprintf("line_%d_%s", n, key), message)
}

// Workers exposes only the public identity needed to assign warehouse work.
func (r *WMSRepository) Workers(ctx context.Context) ([]map[string]string, error) {
	rows, e := r.db.QueryContext(ctx, `SELECT username,name FROM users WHERE active AND role IN ('admin','manager') ORDER BY name,username`)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	out := []map[string]string{}
	for rows.Next() {
		var username, name string
		if e = rows.Scan(&username, &name); e != nil {
			return nil, e
		}
		out = append(out, map[string]string{"username": username, "name": name})
	}
	return out, rows.Err()
}

// Sellers returns a bounded lookup result; an explicit id also resolves inactive historical entries.
func (r *WMSRepository) Sellers(ctx context.Context, query string, id int) ([]model.Partner, error) {
	out := []model.Partner{}
	if len([]rune(query)) > 120 {
		return out, wmsField("seller_id", "Поиск — до 120 символов.")
	}
	rows, err := r.db.QueryContext(ctx, `SELECT id,kind,code,name,address,contact,active,city FROM wms_partners WHERE kind='seller' AND (($2>0 AND id=$2) OR ($2=0 AND active AND (strpos(lower(name),lower($1))>0 OR strpos(lower(code),lower($1))>0))) ORDER BY name,id LIMIT 20`, strings.TrimSpace(query), id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var p model.Partner
		if err = rows.Scan(&p.ID, &p.Kind, &p.Code, &p.Name, &p.Address, &p.Contact, &p.Active, &p.City); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// DeleteWarehouse removes only unused structure, preserving every stock/audit link.
func (r *WMSRepository) DeleteWarehouse(ctx context.Context, id int, user string) error {
	tx, err := r.begin(ctx, user)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var legacy bool
	var raw []byte
	if err = tx.QueryRowContext(ctx, `SELECT legacy,to_jsonb(w) FROM wms_warehouses w WHERE id=$1 FOR UPDATE`, id).Scan(&legacy, &raw); err != nil {
		return err
	}
	if legacy {
		return wmsFail("Системный склад удалить нельзя.")
	}
	var used bool
	err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM wms_documents WHERE from_warehouse_id=$1 OR to_warehouse_id=$1) OR EXISTS(SELECT 1 FROM wms_stock s JOIN wms_cells c ON c.id=s.cell_id JOIN wms_zones z ON z.id=c.zone_id WHERE z.warehouse_id=$1) OR EXISTS(SELECT 1 FROM wms_document_lines l JOIN wms_cells c ON c.id=l.to_cell_id JOIN wms_zones z ON z.id=c.zone_id WHERE z.warehouse_id=$1)`, id).Scan(&used)
	if err != nil {
		return err
	}
	if used {
		return wmsFail("У склада есть остатки или история операций. Удаление недоступно. Чтобы скрыть склад из новых операций, отключите его в параметрах после завершения работ.")
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wms_cells WHERE zone_id IN (SELECT id FROM wms_zones WHERE warehouse_id=$1)`, id); err != nil {
		return wmsFail("Структура склада связана с операциями и не может быть удалена.")
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wms_zones WHERE warehouse_id=$1`, id); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wms_warehouses WHERE id=$1`, id); err != nil {
		return wmsFail("Склад связан с операциями и не может быть удалён.")
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO wms_setup_log(entity,entity_id,actor,data) VALUES('warehouses',$1,$2,jsonb_build_object('action','delete','before',$3::jsonb))`, id, user, string(raw)); err != nil {
		return err
	}
	return tx.Commit()
}
