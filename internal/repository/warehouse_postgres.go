package repository

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"time"

	"WBTech_L3.7/internal/model"
	"github.com/lib/pq"
	"github.com/wb-go/wbf/dbpg"
	"github.com/wb-go/wbf/zlog"
)

var ErrProductConflict = errors.New("Карточка уже изменена другим сотрудником. Закройте редактор и откройте карточку заново; ваши изменения пока не сохранены.")
var ErrBarcodeExists = errors.New("Этот штрихкод уже используется другим товаром.")
var ErrImageOwnership = errors.New("Фотография не принадлежит этому товару. Откройте карточку заново.")
var ErrImagesTooLarge = errors.New("Общий размер фотографий карточки не должен превышать 20 МБ.")
var ErrStockRequirements = errors.New("Нельзя менять категорию и требования хранения товара с остатком или незавершённой отправкой. Создайте отдельный артикул либо сначала завершите складские операции.")
var ErrHasStock = errors.New("Нельзя архивировать товар с остатком. Сначала завершите складские операции.")

type WarehouseRepository struct {
	db     *dbpg.DB
	logger zlog.Zerolog
}

func NewWarehouseRepository(db *dbpg.DB, logger zlog.Zerolog) *WarehouseRepository {
	return &WarehouseRepository{db: db, logger: logger}
}
func productDBError(err error) error {
	var e *pq.Error
	if errors.As(err, &e) && e.Code == "23505" && e.Constraint == "items_barcode_unique" {
		return ErrBarcodeExists
	}
	return err
}
func (r *WarehouseRepository) transaction(ctx context.Context, user string) (*sql.Tx, error) {
	tx, e := r.db.Master.BeginTx(ctx, nil)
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
func (r *WarehouseRepository) Create(ctx context.Context, i model.Item, user string) (int, string, error) {
	tx, e := r.transaction(ctx, user)
	if e != nil {
		return 0, "", e
	}
	defer tx.Rollback()
	if e = validateCardSeller(ctx, tx, i.Details.SellerID); e != nil {
		return 0, "", e
	}
	attrs, _ := json.Marshal(i.Characteristics)
	details, _ := json.Marshal(i.Details)
	e = tx.QueryRowContext(ctx, `INSERT INTO items(sku,name,description,category,length_mm,width_mm,height_mm,weight_g,characteristics,quantity,price,status,barcode,details)
 VALUES('SKU-'||to_char(nextval('item_sku_seq'),'FM000000000000'),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id,sku`, i.Name, i.Description, i.Category, i.LengthMM, i.WidthMM, i.HeightMM, i.WeightG, string(attrs), i.Quantity, i.Price, i.Status, i.Barcode, string(details)).Scan(&i.ID, &i.SKU)
	if e != nil {
		return 0, "", productDBError(e)
	}
	if e = saveImages(ctx, tx, i.ID, i.Images, user); e != nil {
		return 0, "", e
	}
	return i.ID, i.SKU, tx.Commit()
}
func (r *WarehouseRepository) Update(ctx context.Context, i model.Item, user string) error {
	tx, e := r.transaction(ctx, user)
	if e != nil {
		return e
	}
	defer tx.Rollback()
	if e = validateCardSeller(ctx, tx, i.Details.SellerID); e != nil {
		return e
	}
	var version, qty int
	if e = tx.QueryRowContext(ctx, `SELECT version,quantity FROM items WHERE id=$1 FOR UPDATE`, i.ID).Scan(&version, &qty); e != nil {
		return e
	}
	if version != i.Version {
		return ErrProductConflict
	}
	var raw []byte
	if e = tx.QueryRowContext(ctx, `SELECT to_jsonb(items) FROM items WHERE id=$1`, i.ID).Scan(&raw); e != nil {
		return e
	}
	var previous model.Item
	if e = json.Unmarshal(raw, &previous); e != nil {
		return e
	}
	if sameProductFields(previous, i) {
		rows, err := tx.QueryContext(ctx, `SELECT id FROM product_images WHERE item_id=$1 ORDER BY position`, i.ID)
		if err != nil {
			return err
		}
		ids := []string{}
		for rows.Next() {
			var id string
			if err = rows.Scan(&id); err != nil {
				rows.Close()
				return err
			}
			ids = append(ids, id)
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return err
		}
		same := len(ids) == len(i.Images)
		for n, im := range i.Images {
			if n >= len(ids) || im.ID != ids[n] || len(im.Bytes) > 0 {
				same = false
			}
		}
		if same {
			return tx.Commit()
		}
	}

	if i.Status == "archived" && qty > 0 {
		return ErrHasStock
	}

	var sensitive bool
	var oldCategory string
	var oldRaw []byte
	if e = tx.QueryRowContext(ctx, `SELECT category,details FROM items WHERE id=$1`, i.ID).Scan(&oldCategory, &oldRaw); e != nil {
		return e
	}
	var old model.ProductDetails
	if e = json.Unmarshal(oldRaw, &old); e != nil {
		return e
	}
	physical := func(d model.ProductDetails) string {
		b, _ := json.Marshal([]any{d.Unit, d.PackageLengthMM, d.PackageWidthMM, d.PackageHeightMM, d.GrossWeightG, d.StorageZone, d.TemperatureMin, d.TemperatureMax, d.ShelfLifeDays, d.BatchTracking, d.SerialTracking, d.Fragile, d.Hazardous, d.Stackable})
		return string(b)
	}
	if oldCategory != i.Category || physical(old) != physical(i.Details) {
		e = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM wms_stock s JOIN wms_lots l ON l.id=s.lot_id JOIN wms_cells c ON c.id=s.cell_id JOIN wms_zones z ON z.id=c.zone_id JOIN wms_warehouses w ON w.id=z.warehouse_id WHERE l.item_id=$1 AND s.quantity>0 AND NOT w.legacy) OR EXISTS(SELECT 1 FROM wms_document_lines l JOIN wms_documents d ON d.id=l.document_id WHERE l.item_id=$1 AND d.status IN ('reserved','shipped','partial'))`, i.ID).Scan(&sensitive)
		if e != nil {
			return e
		}
		if sensitive {
			return ErrStockRequirements
		}
	}
	attrs, _ := json.Marshal(i.Characteristics)
	details, _ := json.Marshal(i.Details)
	// Quantity is read-only on card updates: stock belongs to warehouse operations.
	_, e = tx.ExecContext(ctx, `UPDATE items SET name=$1,description=$2,category=$3,length_mm=$4,width_mm=$5,height_mm=$6,weight_g=$7,characteristics=$8,price=$9,status=$10,barcode=$11,details=$12,version=version+1,updated_at=now() WHERE id=$13`, i.Name, i.Description, i.Category, i.LengthMM, i.WidthMM, i.HeightMM, i.WeightG, string(attrs), i.Price, i.Status, i.Barcode, string(details), i.ID)
	if e != nil {
		return productDBError(e)
	}
	if e = saveImages(ctx, tx, i.ID, i.Images, user); e != nil {
		return e
	}
	return tx.Commit()
}
func saveImages(ctx context.Context, tx *sql.Tx, id int, images []model.ProductImage, user string) error {
	rows, e := tx.QueryContext(ctx, `SELECT id,octet_length(content) FROM product_images WHERE item_id=$1 ORDER BY position`, id)
	if e != nil {
		return e
	}
	before := []string{}
	owned := map[string]bool{}
	sizes := map[string]int{}
	for rows.Next() {
		var key string
		var size int
		if e = rows.Scan(&key, &size); e != nil {
			rows.Close()
			return e
		}
		owned[key] = true
		sizes[key] = size
		before = append(before, key)
	}
	e = rows.Err()
	rows.Close()
	if e != nil {
		return e
	}
	after := []string{}
	total := 0
	for pos, im := range images {
		total += len(im.Bytes) + sizes[im.ID]
		if total > 20<<20 {
			return ErrImagesTooLarge
		}
		if im.ID != "" {
			if !owned[im.ID] {
				return ErrImageOwnership
			}
			delete(owned, im.ID)
			if _, e = tx.ExecContext(ctx, `UPDATE product_images SET position=$2 WHERE id=$1`, im.ID, pos); e != nil {
				return e
			}
		} else {
			buf := make([]byte, 16)
			if _, e = rand.Read(buf); e != nil {
				return e
			}
			im.ID = hex.EncodeToString(buf)
			if _, e = tx.ExecContext(ctx, `INSERT INTO product_images(id,item_id,position,mime,content) VALUES($1,$2,$3,$4,$5)`, im.ID, id, pos, im.Mime, im.Bytes); e != nil {
				return e
			}
		}
		after = append(after, im.ID)
	}
	for key := range owned {
		if _, e = tx.ExecContext(ctx, `DELETE FROM product_images WHERE id=$1`, key); e != nil {
			return e
		}
	}
	oldJSON, _ := json.Marshal(map[string]any{"images": before})
	newJSON, _ := json.Marshal(map[string]any{"images": after})
	if string(oldJSON) != string(newJSON) {
		_, e = tx.ExecContext(ctx, `INSERT INTO inventory_log(item_id,action,old_data,new_data,changed_by) VALUES($1,'UPDATE',$2,$3,$4)`, id, string(oldJSON), string(newJSON), user)
	}
	return e
}

// DELETE is retained for old clients, but now archives instead of losing product history.
func (r *WarehouseRepository) Delete(ctx context.Context, id int, user string) error {
	tx, e := r.transaction(ctx, user)
	if e != nil {
		return e
	}
	defer tx.Rollback()
	var qty int
	if e = tx.QueryRowContext(ctx, `SELECT quantity FROM items WHERE id=$1 FOR UPDATE`, id).Scan(&qty); e != nil {
		return e
	}
	if qty > 0 {
		return ErrHasStock
	}
	if _, e = tx.ExecContext(ctx, `UPDATE items SET status='archived',version=version+1,updated_at=now() WHERE id=$1`, id); e != nil {
		return e
	}
	return tx.Commit()
}

const productSelect = `SELECT i.id,i.sku,i.name,i.description,i.category,i.length_mm,i.width_mm,i.height_mm,i.weight_g,i.characteristics,i.quantity,i.price,i.updated_at,i.status,i.barcode,i.version,i.details,i.created_at,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.id,'url','/items/'||i.id||'/images/'||p.id) ORDER BY p.position) FROM product_images p WHERE p.item_id=i.id),'[]') FROM items i `

func scanProduct(row scanner) (model.Item, error) {
	var i model.Item
	var attrs, details, images []byte
	e := row.Scan(&i.ID, &i.SKU, &i.Name, &i.Description, &i.Category, &i.LengthMM, &i.WidthMM, &i.HeightMM, &i.WeightG, &attrs, &i.Quantity, &i.Price, &i.UpdatedAt, &i.Status, &i.Barcode, &i.Version, &details, &i.CreatedAt, &images)
	if e != nil {
		return i, e
	}
	if e = json.Unmarshal(attrs, &i.Characteristics); e != nil {
		return i, e
	}
	if e = json.Unmarshal(details, &i.Details); e != nil {
		return i, e
	}
	e = json.Unmarshal(images, &i.Images)
	return i, e
}
func (r *WarehouseRepository) GetByID(ctx context.Context, id int) (*model.Item, error) {
	i, e := scanProduct(r.db.Master.QueryRowContext(ctx, productSelect+`WHERE i.id=$1`, id))
	return &i, e
}
func (r *WarehouseRepository) GetAll(ctx context.Context) ([]model.Item, error) {
	list, e := r.List(ctx, model.ProductFilter{Page: 1, Limit: 50})
	return list.Items, e
}
func (r *WarehouseRepository) List(ctx context.Context, f model.ProductFilter) (model.ProductList, error) {
	out := model.ProductList{Items: []model.Item{}, Page: f.Page, Limit: f.Limit}
	q := "%" + f.Query + "%"
	where := `WHERE ($1='%%' OR i.name ILIKE $1 OR i.sku ILIKE $1 OR i.barcode ILIKE $1 OR i.details->>'vendor_code' ILIKE $1 OR i.details->>'group_code' ILIKE $1) AND ($2='' OR i.category=$2) AND ($3='' OR i.status=$3)`
	if e := r.db.Master.QueryRowContext(ctx, `SELECT count(*) FROM items i `+where, q, f.Category, f.Status).Scan(&out.Total); e != nil {
		return out, e
	}
	order := map[string]string{"name": "i.name,i.id", "price_asc": "i.price,i.id", "price_desc": "i.price DESC,i.id", "updated": "i.updated_at DESC,i.id DESC"}[f.Sort]
	if order == "" {
		order = "i.updated_at DESC,i.id DESC"
	}
	rows, e := r.db.Master.QueryContext(ctx, productSelect+where+` ORDER BY `+order+` LIMIT $4 OFFSET $5`, q, f.Category, f.Status, f.Limit, (f.Page-1)*f.Limit)
	if e != nil {
		return out, e
	}
	defer rows.Close()
	for rows.Next() {
		i, e := scanProduct(rows)
		if e != nil {
			return out, e
		}
		out.Items = append(out.Items, i)
	}
	return out, rows.Err()
}
func (r *WarehouseRepository) Image(ctx context.Context, id int, imageID string) ([]byte, string, error) {
	var b []byte
	var mime string
	e := r.db.Master.QueryRowContext(ctx, `SELECT content,mime FROM product_images WHERE item_id=$1 AND id=$2`, id, imageID).Scan(&b, &mime)
	return b, mime, e
}
func (r *WarehouseRepository) GetLogs(ctx context.Context, from, to time.Time, user, action string, itemID int) ([]model.InventoryLog, error) {
	query := `SELECT id,item_id,action,old_data-'image_data',new_data-'image_data',changed_by,changed_at,COALESCE(new_data->>'name',old_data->>'name',(SELECT name FROM items WHERE items.id=l.item_id),(SELECT COALESCE(h.new_data->>'name',h.old_data->>'name') FROM inventory_log h WHERE h.item_id=l.item_id AND COALESCE(h.new_data->>'name',h.old_data->>'name') IS NOT NULL ORDER BY h.id DESC LIMIT 1),'Товар удалён') FROM inventory_log l WHERE changed_at BETWEEN $1 AND $2 AND EXISTS (SELECT 1 FROM users u WHERE u.username=l.changed_by)`
	args := []any{from, to}
	if user != "" {
		args = append(args, "%"+user+"%")
		query += fmt.Sprintf(" AND changed_by ILIKE $%d", len(args))
	}
	if action != "" {
		args = append(args, action)
		query += fmt.Sprintf(" AND action=$%d", len(args))
	}
	if itemID > 0 {
		args = append(args, itemID)
		query += fmt.Sprintf(" AND item_id=$%d", len(args))
	}
	rows, e := r.db.Master.QueryContext(ctx, query+` ORDER BY id DESC LIMIT 200`, args...)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	logs := []model.InventoryLog{}
	for rows.Next() {
		var l model.InventoryLog
		var o, n []byte
		if e = rows.Scan(&l.ID, &l.ItemID, &l.Action, &o, &n, &l.ChangedBy, &l.ChangedAt, &l.ItemName); e != nil {
			return nil, e
		}
		if len(o) > 0 {
			if e = json.Unmarshal(o, &l.OldData); e != nil {
				return nil, e
			}
		}
		if len(n) > 0 {
			if e = json.Unmarshal(n, &l.NewData); e != nil {
				return nil, e
			}
		}
		logs = append(logs, l)
	}
	return logs, rows.Err()
}

func validateCardSeller(ctx context.Context, tx *sql.Tx, id int) error {
	if id == 0 {
		return nil
	}
	var valid bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM wms_partners WHERE id=$1 AND kind='seller' AND active)`, id).Scan(&valid); err != nil {
		return err
	}
	if !valid {
		return wmsField("seller_id", "Выберите действующего продавца из списка.")
	}
	return nil
}

// Compare editable content, ignoring missing optional keys and read-only stock metadata.
func sameProductFields(a, b model.Item) bool {
	clean := func(attrs map[string]string) map[string]string {
		out := map[string]string{}
		for k, v := range attrs {
			if v != "" {
				out[k] = v
			}
		}
		return out
	}
	fields := func(i model.Item) []any {
		return []any{i.Name, i.Description, i.Category, i.Price, i.Status, i.Barcode, i.LengthMM, i.WidthMM, i.HeightMM, i.WeightG, i.Details, clean(i.Characteristics)}
	}
	return reflect.DeepEqual(fields(a), fields(b))
}
