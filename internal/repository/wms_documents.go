package repository

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"

	"WBTech_L3.7/internal/model"
)

const documentSelect = `SELECT id,number,kind,status,COALESCE(from_warehouse_id,0),COALESCE(to_warehouse_id,0),COALESCE(partner_id,0),COALESCE(source_document_id,0),reference,reason,version,created_by,created_at,updated_at,COALESCE(assigned_to,''),COALESCE(owner_id,0) FROM wms_documents `

func scanDocument(row scanner) (model.WMSDocument, error) {
	var d model.WMSDocument
	d.Lines = []model.WMSLine{}
	d.Events = []model.WMSEvent{}
	e := row.Scan(&d.ID, &d.Number, &d.Kind, &d.Status, &d.FromWarehouseID, &d.ToWarehouseID, &d.PartnerID, &d.SourceDocumentID, &d.Reference, &d.Reason, &d.Version, &d.CreatedBy, &d.CreatedAt, &d.UpdatedAt, &d.AssignedTo, &d.OwnerID)
	return d, e
}
func readDocument(ctx context.Context, q queryer, id int) (model.WMSDocument, error) {
	d, e := scanDocument(q.QueryRowContext(ctx, documentSelect+`WHERE id=$1`, id))
	if e != nil {
		return d, e
	}
	rows, e := q.QueryContext(ctx, `SELECT l.id,l.item_id,COALESCE(l.stock_id,0),COALESCE(l.to_cell_id,0),l.quantity,l.lot_number,l.serial,COALESCE(l.manufactured_on::text,''),COALESCE(l.expires_on::text,''),l.condition,l.expected_quantity,l.stock_version,l.received_quantity,l.lost_quantity,i.sku,i.name,COALESCE(fc.code,''),COALESCE(tc.code,''),COALESCE(l.source_line_id,0),(SELECT COALESCE(sum(rl.quantity),0) FROM wms_document_lines rl JOIN wms_documents rd ON rd.id=rl.document_id WHERE rd.kind='return' AND rd.status='completed' AND rl.source_line_id=l.id) FROM wms_document_lines l JOIN items i ON i.id=l.item_id LEFT JOIN wms_stock s ON s.id=l.stock_id LEFT JOIN wms_cells fc ON fc.id=s.cell_id LEFT JOIN wms_cells tc ON tc.id=l.to_cell_id WHERE l.document_id=$1 ORDER BY l.id`, id)
	if e != nil {
		return d, e
	}
	for rows.Next() {
		var l model.WMSLine
		if e = rows.Scan(&l.ID, &l.ItemID, &l.StockID, &l.ToCellID, &l.Quantity, &l.LotNumber, &l.Serial, &l.ManufacturedOn, &l.ExpiresOn, &l.Condition, &l.ExpectedQuantity, &l.StockVersion, &l.ReceivedQuantity, &l.LostQuantity, &l.SKU, &l.Name, &l.FromCell, &l.ToCell, &l.SourceLineID, &l.ReturnedQuantity); e != nil {
			rows.Close()
			return d, e
		}
		d.Lines = append(d.Lines, l)
	}
	e = rows.Err()
	rows.Close()
	if e != nil {
		return d, e
	}
	rows, e = q.QueryContext(ctx, `SELECT action,actor,detail,created_at FROM wms_events WHERE document_id=$1 ORDER BY id`, id)
	if e != nil {
		return d, e
	}
	defer rows.Close()
	for rows.Next() {
		var v model.WMSEvent
		var raw []byte
		if e = rows.Scan(&v.Action, &v.Actor, &raw, &v.CreatedAt); e != nil {
			return d, e
		}
		if e = json.Unmarshal(raw, &v.Detail); e != nil {
			return d, e
		}
		d.Events = append(d.Events, v)
	}
	return d, rows.Err()
}
func (r *WMSRepository) Document(ctx context.Context, id int) (model.WMSDocument, error) {
	return readDocument(ctx, r.db, id)
}
func (r *WMSRepository) Documents(ctx context.Context, f model.DocumentFilter) (model.DocumentList, error) {
	out := model.DocumentList{Documents: []model.WMSDocument{}, Page: f.Page, Limit: f.Limit}
	where := `WHERE ($1='' OR kind=$1) AND ($2='' OR status=$2) AND ($3=0 OR from_warehouse_id=$3 OR to_warehouse_id=$3) AND ($4='%%' OR number ILIKE $4 OR reference ILIKE $4 OR reason ILIKE $4) AND ($5='' OR assigned_to=$5) AND (NOT $6 OR (kind='move' AND assigned_to IS NOT NULL))`
	args := []any{f.Kind, f.Status, f.WarehouseID, "%" + f.Query + "%", f.AssignedTo, f.TasksOnly}
	if e := r.db.QueryRowContext(ctx, `SELECT count(*) FROM wms_documents `+where, args...).Scan(&out.Total); e != nil {
		return out, e
	}
	args = append(args, f.Limit, (f.Page-1)*f.Limit)
	rows, e := r.db.QueryContext(ctx, documentSelect+where+` ORDER BY id DESC LIMIT $7 OFFSET $8`, args...)
	if e != nil {
		return out, e
	}
	defer rows.Close()
	for rows.Next() {
		d, e := scanDocument(rows)
		if e != nil {
			return out, e
		}
		out.Documents = append(out.Documents, d)
	}
	return out, rows.Err()
}
func (r *WMSRepository) Summary(ctx context.Context) (map[string]any, error) {
	var raw []byte
	e := r.db.QueryRowContext(ctx, `SELECT jsonb_build_object(
 'on_hand',(SELECT COALESCE(sum(quantity),0) FROM wms_stock),
 'reserved',(SELECT COALESCE(sum(reserved),0) FROM wms_stock),
 'available',(SELECT COALESCE(sum(s.quantity-s.reserved),0) FROM wms_stock s JOIN wms_lots l ON l.id=s.lot_id JOIN wms_cells c ON c.id=s.cell_id JOIN wms_zones z ON z.id=c.zone_id JOIN wms_warehouses w ON w.id=z.warehouse_id WHERE s.condition='good' AND (l.expires_on IS NULL OR l.expires_on>CURRENT_DATE) AND NOT c.blocked AND z.active AND w.active),
 'quarantine',(SELECT COALESCE(sum(quantity),0) FROM wms_stock WHERE condition<>'good'),
 'expiring',(SELECT COALESCE(sum(s.quantity),0) FROM wms_stock s JOIN wms_lots l ON l.id=s.lot_id WHERE l.expires_on>CURRENT_DATE AND l.expires_on<=CURRENT_DATE+30),
 'in_transit',(SELECT COALESCE(sum(l.quantity-l.received_quantity-l.lost_quantity),0) FROM wms_document_lines l JOIN wms_documents d ON d.id=l.document_id WHERE d.kind='transfer' AND d.status IN ('shipped','partial')),
 'open_documents',(SELECT count(*) FROM wms_documents WHERE status NOT IN ('completed','cancelled','rejected')))`).Scan(&raw)
	out := map[string]any{}
	if e == nil {
		e = json.Unmarshal(raw, &out)
	}
	return out, e
}
func (r *WMSRepository) SaveDocument(ctx context.Context, d model.WMSDocument, user string) (model.WMSDocument, error) {
	tx, e := r.begin(ctx, user)
	if e != nil {
		return d, e
	}
	defer tx.Rollback()
	if !slices.Contains([]string{"receipt", "return", "move", "transfer", "shipment", "supplier_return", "writeoff", "count", "inspection"}, d.Kind) {
		return d, wmsField("kind", "Выберите тип операции.")
	}
	if len(d.Lines) < 1 || len(d.Lines) > 100 {
		return d, wmsField("lines", "Добавьте от 1 до 100 строк.")
	}
	d.Reference = strings.TrimSpace(d.Reference)
	d.Reason = strings.TrimSpace(d.Reason)
	if !validText(d.Reference, 0, 200) {
		return d, wmsField("reference", "Основание — до 200 символов.")
	}
	if !validText(d.Reason, 0, 1000) {
		return d, wmsField("reason", "Комментарий — до 1000 символов.")
	}
	if slices.Contains([]string{"writeoff", "count", "inspection", "return", "supplier_return"}, d.Kind) && !validText(d.Reason, 3, 1000) {
		return d, wmsField("reason", "Укажите причину операции (не менее трёх символов).")
	}
	incoming := d.Kind == "receipt" || d.Kind == "return"
	if incoming {
		d.FromWarehouseID = 0
	} else if d.FromWarehouseID <= 0 {
		return d, wmsField("from_warehouse_id", "Выберите склад-отправитель.")
	}
	if slices.Contains([]string{"move", "inspection", "count", "writeoff"}, d.Kind) {
		d.ToWarehouseID = d.FromWarehouseID
	}
	if slices.Contains([]string{"shipment", "supplier_return"}, d.Kind) {
		d.ToWarehouseID = 0
	}
	if (incoming || d.Kind == "transfer") && d.ToWarehouseID <= 0 {
		return d, wmsField("to_warehouse_id", "Выберите склад-получатель.")
	}
	if d.Kind == "transfer" && d.FromWarehouseID == d.ToWarehouseID {
		return d, wmsField("to_warehouse_id", "Для одного склада используйте внутреннее перемещение.")
	}
	for key, id := range map[string]int{"from_warehouse_id": d.FromWarehouseID, "to_warehouse_id": d.ToWarehouseID} {
		if id > 0 {
			var active bool
			e = tx.QueryRowContext(ctx, `SELECT active FROM wms_warehouses WHERE id=$1`, id).Scan(&active)
			if e == sql.ErrNoRows || !active {
				return d, wmsField(key, "Склад не найден или отключён.")
			}
			if e != nil {
				return d, e
			}
		}
	}
	if d.Kind == "receipt" {
		var valid bool
		if e = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM wms_partners WHERE id=$1 AND kind='seller' AND active)`, d.OwnerID).Scan(&valid); e != nil {
			return d, e
		}
		if !valid {
			return d, wmsField("owner_id", "Выберите действующего продавца — владельца товара.")
		}
	} else {
		d.OwnerID = 0
	}

	partnerKind := ""
	if d.Kind == "receipt" || d.Kind == "supplier_return" {
		partnerKind = "supplier"
	}
	if d.Kind == "shipment" || d.Kind == "return" {
		partnerKind = "pickup"
	}
	if partnerKind != "" {
		var valid bool
		e = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM wms_partners WHERE id=$1 AND active AND kind=$2)`, d.PartnerID, partnerKind).Scan(&valid)
		if e != nil {
			return d, e
		}
		if !valid {
			return d, wmsField("partner_id", "Выберите действующего контрагента соответствующего типа.")
		}
	} else {
		d.PartnerID = 0
	}
	if e = validatePickupCity(ctx, tx, d); e != nil {
		return d, e
	}
	if d.Kind == "return" {
		original, err := readDocument(ctx, tx, d.SourceDocumentID)
		if err != nil {
			return d, wmsField("source_document_id", "Выберите исходную отгрузку в ПВЗ.")
		}
		if original.Kind != "shipment" || !slices.Contains([]string{"shipped", "completed"}, original.Status) || original.PartnerID != d.PartnerID {
			return d, wmsField("source_document_id", "Возврат должен ссылаться на отправленную отгрузку в выбранный ПВЗ.")
		}
	} else {
		d.SourceDocumentID = 0
	}
	countIDs := map[int]bool{}
	returnIDs := map[int]bool{}
	requested := map[int]int{}
	for n := range d.Lines {
		l := &d.Lines[n]
		if d.Kind == "return" {
			if returnIDs[l.SourceLineID] {
				return d, lineField(n, "quantity", "Строка отгрузки уже добавлена в возврат.")
			}
			returnIDs[l.SourceLineID] = true
			var source model.WMSLine
			err := tx.QueryRowContext(ctx, `SELECT item_id,quantity-COALESCE((SELECT sum(rl.quantity) FROM wms_document_lines rl JOIN wms_documents rd ON rd.id=rl.document_id WHERE rl.source_line_id=source.id AND rd.kind='return' AND rd.status='completed'),0),lot_number,serial,COALESCE(manufactured_on::text,''),COALESCE(expires_on::text,'') FROM wms_document_lines source WHERE id=$1 AND document_id=$2`, l.SourceLineID, d.SourceDocumentID).Scan(&source.ItemID, &source.Quantity, &source.LotNumber, &source.Serial, &source.ManufacturedOn, &source.ExpiresOn)
			if err != nil {
				return d, lineField(n, "item_id", "Выберите строку исходной отгрузки.")
			}
			if l.ItemID != source.ItemID || l.Quantity > source.Quantity {
				return d, lineField(n, "quantity", "Выберите товар из исходной отгрузки и количество не больше ещё не возвращённого остатка.")
			}
			l.LotNumber = source.LotNumber
			l.Serial = source.Serial
			l.ManufacturedOn = source.ManufacturedOn
			l.ExpiresOn = source.ExpiresOn
		} else {
			l.SourceLineID = 0
		}
		l.LotNumber = strings.TrimSpace(l.LotNumber)
		l.Serial = strings.TrimSpace(l.Serial)
		if l.Quantity < 0 || l.Quantity > 1000000 || l.Quantity == 0 && d.Kind != "count" {
			return d, lineField(n, "quantity", "Количество: целое число от 1 до 1 000 000 (при инвентаризации допустим 0).")
		}
		if incoming {
			l.StockID = 0
			l.ExpectedQuantity = 0
			l.StockVersion = 0
			if l.Condition == "" {
				l.Condition = "good"
				if d.Kind == "return" {
					l.Condition = "quarantine"
				}
			}
		} else {
			s, err := getStock(ctx, tx, l.StockID)
			if err == sql.ErrNoRows {
				return d, lineField(n, "stock_id", "Выберите остаток в ячейке.")
			}
			if err != nil {
				return d, err
			}
			if s.WarehouseID != d.FromWarehouseID {
				return d, lineField(n, "stock_id", "Ячейка принадлежит другому складу.")
			}
			if l.ItemID != 0 && l.ItemID != s.ItemID {
				return d, lineField(n, "item_id", "Товар не соответствует выбранному остатку. Выберите товар и партию заново.")
			}
			if d.Kind != "count" {
				requested[s.ID] += l.Quantity
				if requested[s.ID] > s.Available {
					return d, lineField(n, "quantity", fmt.Sprintf("Свободно %d ед. Все строки этой партии вместе не должны превышать свободный остаток.", s.Available))
				}
			}
			if s.Details.SerialTracking && l.Quantity > 1 {
				return d, lineField(n, "quantity", "Для серийного товара допустима только одна единица (при пересчёте также ноль).")
			}
			if d.Kind == "move" && s.CellID == l.ToCellID {
				return d, lineField(n, "to_cell_id", "Выберите другую ячейку: товар уже находится здесь.")
			}
			l.ItemID = s.ItemID
			l.LotNumber = s.LotNumber
			l.Serial = s.Serial
			l.ManufacturedOn = s.ManufacturedOn
			l.ExpiresOn = s.ExpiresOn
			l.ExpectedQuantity = s.Quantity
			l.StockVersion = s.Version
			if d.Kind != "inspection" {
				l.Condition = s.Condition
			}
			if d.Kind == "count" {
				if countIDs[s.ID] {
					return d, lineField(n, "stock_id", "Один остаток нельзя пересчитать дважды в документе.")
				}
				countIDs[s.ID] = true
			}
		}
		if !slices.Contains([]string{"good", "quarantine", "damaged"}, l.Condition) {
			return d, lineField(n, "condition", "Укажите состояние товара.")
		}
		if d.Kind == "return" && l.Condition == "good" {
			return d, lineField(n, "condition", "Возврат сначала принимается на проверку или как повреждённый.")
		}
		if !validText(l.LotNumber, 0, 120) || !validText(l.Serial, 0, 120) {
			return d, lineField(n, "lot_number", "Партия и серийный номер — до 120 символов.")
		}
		var exists bool
		if e = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM items WHERE id=$1)`, l.ItemID).Scan(&exists); e != nil {
			return d, e
		}
		if !exists {
			return d, lineField(n, "item_id", "Выберите товар из каталога.")
		}
		for key, date := range map[string]string{"manufactured_on": l.ManufacturedOn, "expires_on": l.ExpiresOn} {
			if date != "" {
				if _, err := time.Parse("2006-01-02", date); err != nil {
					return d, lineField(n, key, "Введите корректную дату.")
				}
			}
		}
		if l.ManufacturedOn != "" && l.ExpiresOn != "" && l.ExpiresOn <= l.ManufacturedOn {
			return d, lineField(n, "expires_on", "Годность должна заканчиваться позже даты производства.")
		}
		if slices.Contains([]string{"shipment", "supplier_return", "count", "writeoff"}, d.Kind) {
			l.ToCellID = 0
		}
		needsCell := incoming || d.Kind == "move" || d.Kind == "inspection"
		if needsCell && l.ToCellID == 0 {
			return d, lineField(n, "to_cell_id", "Выберите ячейку назначения.")
		}
		if l.ToCellID > 0 {
			var wh int
			if e = tx.QueryRowContext(ctx, `SELECT z.warehouse_id FROM wms_cells c JOIN wms_zones z ON z.id=c.zone_id WHERE c.id=$1`, l.ToCellID).Scan(&wh); e == sql.ErrNoRows {
				return d, lineField(n, "to_cell_id", "Ячейка не найдена.")
			}
			if e != nil {
				return d, e
			}
			if wh != d.ToWarehouseID {
				return d, lineField(n, "to_cell_id", "Ячейка относится к другому складу.")
			}
		}
	}
	event := "created"
	if d.ID > 0 {
		old, err := scanDocument(tx.QueryRowContext(ctx, documentSelect+`WHERE id=$1`, d.ID))
		if err != nil {
			return d, err
		}
		if old.Status != "draft" {
			return d, wmsFail("Редактировать можно только черновик. Сначала снимите резерв.")
		}
		if old.Version != d.Version {
			return d, wmsFail("Документ уже изменён. Откройте его заново.")
		}
		if old.Kind != d.Kind {
			return d, wmsFail("Тип созданного документа не меняется. Создайте другой документ.")
		}
		event = "edited"
		_, e = tx.ExecContext(ctx, `UPDATE wms_documents SET from_warehouse_id=NULLIF($2,0),to_warehouse_id=NULLIF($3,0),partner_id=NULLIF($4,0),reference=$5,reason=$6,source_document_id=NULLIF($7,0),version=version+1,updated_at=now(),owner_id=NULLIF($8,0) WHERE id=$1`, d.ID, d.FromWarehouseID, d.ToWarehouseID, d.PartnerID, d.Reference, d.Reason, d.SourceDocumentID, d.OwnerID)
		if e == nil {
			_, e = tx.ExecContext(ctx, `DELETE FROM wms_document_lines WHERE document_id=$1`, d.ID)
		}
	} else {
		e = tx.QueryRowContext(ctx, `INSERT INTO wms_documents(number,kind,from_warehouse_id,to_warehouse_id,partner_id,reference,reason,created_by,source_document_id,owner_id) VALUES('WMS-'||to_char(nextval('wms_document_number'),'FM00000000'),$1,NULLIF($2,0),NULLIF($3,0),NULLIF($4,0),$5,$6,$7,NULLIF($8,0),NULLIF($9,0)) RETURNING id`, d.Kind, d.FromWarehouseID, d.ToWarehouseID, d.PartnerID, d.Reference, d.Reason, user, d.SourceDocumentID, d.OwnerID).Scan(&d.ID)
	}
	if e != nil {
		return d, wmsDBError(e)
	}
	for _, l := range d.Lines {
		_, e = tx.ExecContext(ctx, `INSERT INTO wms_document_lines(document_id,item_id,stock_id,to_cell_id,quantity,lot_number,serial,manufactured_on,expires_on,condition,expected_quantity,stock_version,source_line_id) VALUES($1,$2,NULLIF($3,0),NULLIF($4,0),$5,$6,$7,NULLIF($8,'')::date,NULLIF($9,'')::date,$10,$11,$12,NULLIF($13,0))`, d.ID, l.ItemID, l.StockID, l.ToCellID, l.Quantity, l.LotNumber, l.Serial, l.ManufacturedOn, l.ExpiresOn, l.Condition, l.ExpectedQuantity, l.StockVersion, l.SourceLineID)
		if e != nil {
			return d, wmsDBError(e)
		}
	}
	saved, e := readDocument(ctx, tx, d.ID)
	if e != nil {
		return d, e
	}
	saved.Events = nil
	data, _ := json.Marshal(saved)
	if _, e = tx.ExecContext(ctx, `INSERT INTO wms_events(document_id,action,actor,detail) VALUES($1,$2,$3,$4)`, d.ID, event, user, string(data)); e != nil {
		return d, e
	}
	d, e = readDocument(ctx, tx, d.ID)
	if e != nil {
		return d, e
	}
	return d, tx.Commit()
}

func (r *WMSRepository) Act(ctx context.Context, id int, action string, a model.WMSAction, user, role string) (model.WMSDocument, error) {
	var d model.WMSDocument
	if !validText(a.Reason, 0, 1000) {
		return d, wmsField("reason", "Комментарий — до 1000 символов.")
	}
	if !validText(a.RequestKey, 8, 100) {
		return d, wmsField("request_key", "Не удалось определить запрос. Обновите документ.")
	}
	raw, _ := json.Marshal(struct {
		Action string
		Input  model.WMSAction
	}{action, a})
	digest := sha256.Sum256(raw)
	hash := hex.EncodeToString(digest[:])
	tx, e := r.begin(ctx, user)
	if e != nil {
		return d, e
	}
	defer tx.Rollback()
	d, e = readDocument(ctx, tx, id)
	if e != nil {
		return d, e
	}
	if role != "admin" && role != "manager" {
		return d, &WMSError{Message: "Недостаточно прав для складской операции.", Status: 403}
	}
	if (action == "complete" || action == "reject") && role != "admin" && d.AssignedTo != user {
		return d, &WMSError{Message: "Завершить или отклонить задачу может назначенный сотрудник или администратор.", Status: 403}
	}
	var previous string
	e = tx.QueryRowContext(ctx, `SELECT request_hash FROM wms_events WHERE document_id=$1 AND request_key=$2`, id, a.RequestKey).Scan(&previous)
	if e == nil {
		if previous != hash {
			return d, wmsFail("Ключ повторного запроса уже использован для другого действия.")
		}
		return d, nil
	}
	if e != sql.ErrNoRows {
		return d, e
	}
	e = nil
	if d.Version != a.Version {
		return d, wmsFail("Состояние документа изменилось. Обновите его перед действием.")
	}
	if role != "admin" && action == "post" && (d.Kind == "writeoff" || d.Kind == "count") {
		return d, &WMSError{Message: "Списание и корректировку инвентаризации проводит администратор.", Status: 403}
	}
	if slices.Contains([]string{"reserve", "ship", "post"}, action) {
		if e = validatePickupCity(ctx, tx, d); e != nil {
			return d, e
		}
	}
	outbound := slices.Contains([]string{"transfer", "shipment", "supplier_return"}, d.Kind)
	target := ""
	switch action {
	case "assign":
		if d.Kind != "move" || d.Status != "draft" {
			return d, wmsFail("Назначить можно черновик внутреннего перемещения.")
		}
		var available bool
		if e = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE username=$1 AND active AND role IN ('admin','manager'))`, a.AssignedTo).Scan(&available); e != nil {
			return d, e
		}
		if !available {
			return d, wmsField("assigned_to", "Выберите действующего кладовщика или администратора.")
		}
		// Validate the entire movement, including cumulative capacity and serial rules,
		// without keeping any stock changes. Source reservation survives only on commit.
		if _, e = tx.ExecContext(ctx, `SAVEPOINT validate_task`); e != nil {
			return d, e
		}
		if e = postDocument(ctx, tx, d, user); e != nil {
			return d, e
		}
		if _, e = tx.ExecContext(ctx, `ROLLBACK TO SAVEPOINT validate_task`); e != nil {
			return d, e
		}
		if e = reserveDocument(ctx, tx, d, 1); e != nil {
			return d, e
		}
		if _, e = tx.ExecContext(ctx, `UPDATE wms_documents SET assigned_to=$2 WHERE id=$1`, id, a.AssignedTo); e != nil {
			return d, e
		}
		target = "assigned"
	case "complete", "reject":
		if d.Kind != "move" || d.Status != "assigned" {
			return d, wmsFail("Задача уже завершена, отклонена или ещё не назначена. Обновите документ.")
		}
		if action == "reject" && !validText(strings.TrimSpace(a.Reason), 3, 1000) {
			return d, wmsField("reason", "Укажите причину отклонения (не менее трёх символов).")
		}
		if e = reserveDocument(ctx, tx, d, -1); e != nil {
			return d, e
		}
		target = "rejected"
		if action == "complete" {
			e = postDocument(ctx, tx, d, user)
			target = "completed"
		}

	case "cancel":
		if d.Status != "draft" && d.Status != "reserved" {
			return d, wmsFail("Отменить можно черновик или резерв. После проведения оформите обратную операцию.")
		}
		if d.Status == "reserved" {
			e = reserveDocument(ctx, tx, d, -1)
		}
		target = "cancelled"
	case "unreserve":
		if d.Status != "reserved" {
			return d, wmsFail("Документ не находится в резерве.")
		}
		e = reserveDocument(ctx, tx, d, -1)
		target = "draft"
	case "reserve":
		if !outbound || d.Status != "draft" {
			return d, wmsFail("Резерв доступен для черновика отправки.")
		}
		e = validateOutbound(ctx, tx, d, false)
		if e == nil {
			e = reserveDocument(ctx, tx, d, 1)
		}
		target = "reserved"
	case "ship":
		if !outbound || d.Status != "reserved" {
			return d, wmsFail("Сначала зарезервируйте товары по документу.")
		}
		e = validateOutbound(ctx, tx, d, true)
		if e == nil {
			for _, l := range d.Lines {
				if _, e = tx.ExecContext(ctx, `UPDATE wms_stock SET reserved=reserved-$2 WHERE id=$1 AND reserved>=$2`, l.StockID, l.Quantity); e != nil {
					break
				}
				e = changeStock(ctx, tx, d.ID, l.ID, l.StockID, -l.Quantity, user)
				if e != nil {
					break
				}
			}
		}
		target = "shipped"
	case "deliver":
		if !slices.Contains([]string{"shipment", "supplier_return"}, d.Kind) || d.Status != "shipped" {
			return d, wmsFail("Подтверждение доступно после внешней отгрузки.")
		}
		target = "completed"
	case "post":
		if outbound || d.Status != "draft" {
			return d, wmsFail("Этот документ нельзя провести в текущем состоянии.")
		}
		e = postDocument(ctx, tx, d, user)
		target = "completed"
	case "receive":
		if d.Kind != "transfer" || !slices.Contains([]string{"shipped", "partial"}, d.Status) {
			return d, wmsFail("Приёмка доступна для межскладской отправки в пути.")
		}
		e = receiveTransfer(ctx, tx, d, a, user, role)
		if e == nil {
			var remaining int
			e = tx.QueryRowContext(ctx, `SELECT COALESCE(sum(quantity-received_quantity-lost_quantity),0) FROM wms_document_lines WHERE document_id=$1`, id).Scan(&remaining)
			target = "partial"
			if remaining == 0 {
				target = "completed"
			}
		}
	default:
		return d, wmsFail("Неизвестное действие.")
	}
	if e != nil {
		return d, wmsDBError(e)
	}
	if _, e = tx.ExecContext(ctx, `UPDATE wms_documents SET status=$2,version=version+1,updated_at=now() WHERE id=$1`, id, target); e != nil {
		return d, e
	}
	// Internal transit is still owned inventory. External dispatch leaves the managed warehouse stock.
	for _, l := range d.Lines {
		var qty int64
		e = tx.QueryRowContext(ctx, `SELECT COALESCE((SELECT sum(s.quantity) FROM wms_stock s JOIN wms_lots lot ON lot.id=s.lot_id WHERE lot.item_id=$1),0)+COALESCE((SELECT sum(dl.quantity-dl.received_quantity-dl.lost_quantity) FROM wms_document_lines dl JOIN wms_documents doc ON doc.id=dl.document_id WHERE dl.item_id=$1 AND doc.kind='transfer' AND doc.status IN ('shipped','partial')),0)`, l.ItemID).Scan(&qty)
		if e != nil {
			return d, e
		}
		if qty > 2147483647 {
			return d, wmsFail("Общий остаток товара превышает допустимый предел.")
		}
		if _, e = tx.ExecContext(ctx, `UPDATE items SET quantity=$2,updated_at=now() WHERE id=$1 AND quantity<>$2`, l.ItemID, qty); e != nil {
			return d, e
		}
	}
	detail, _ := json.Marshal(a)
	if _, e = tx.ExecContext(ctx, `INSERT INTO wms_events(document_id,action,actor,request_key,request_hash,detail) VALUES($1,$2,$3,$4,$5,$6)`, id, action, user, a.RequestKey, hash, string(detail)); e != nil {
		return d, e
	}
	d, e = readDocument(ctx, tx, id)
	if e != nil {
		return d, e
	}
	return d, tx.Commit()
}
func reserveDocument(ctx context.Context, tx *sql.Tx, d model.WMSDocument, sign int) error {
	for _, l := range d.Lines {
		res, e := tx.ExecContext(ctx, `UPDATE wms_stock SET reserved=reserved+$2,version=version+1 WHERE id=$1 AND reserved+$2>=0 AND reserved+$2<=quantity`, l.StockID, sign*l.Quantity)
		if e != nil {
			return e
		}
		n, e := res.RowsAffected()
		if e != nil {
			return e
		}
		if n != 1 {
			return wmsFail("Недостаточно свободного остатка для резерва. Обновите документ.")
		}
	}
	return nil
}
func changeStock(ctx context.Context, tx *sql.Tx, doc, line, stock, delta int, user string) error {
	var balance int
	e := tx.QueryRowContext(ctx, `UPDATE wms_stock SET quantity=quantity+$2,version=version+1 WHERE id=$1 AND quantity+$2>=reserved RETURNING quantity`, stock, delta).Scan(&balance)
	if e == sql.ErrNoRows {
		return wmsFail("Недостаточно свободного остатка. Часть товара могла быть зарезервирована другим документом.")
	}
	if e != nil {
		return e
	}
	if delta == 0 {
		return nil
	}
	_, e = tx.ExecContext(ctx, `INSERT INTO wms_ledger(document_id,line_id,stock_id,delta,balance,actor) VALUES($1,$2,$3,$4,$5,$6)`, doc, line, stock, delta, balance, user)
	return e
}
func validateOutbound(ctx context.Context, tx *sql.Tx, d model.WMSDocument, reserved bool) error {
	for n, l := range d.Lines {
		s, e := getStock(ctx, tx, l.StockID)
		if e != nil {
			return e
		}
		if s.WarehouseID != d.FromWarehouseID {
			return lineField(n, "stock_id", "Остаток находится на другом складе.")
		}
		if e = sourceOpen(ctx, tx, s.CellID); e != nil {
			return e
		}
		available := s.Available
		if reserved {
			available = s.Reserved
		}
		if l.Quantity > available {
			return lineField(n, "quantity", "Недостаточно доступного количества.")
		}
		if d.Kind == "shipment" && s.Condition != "good" {
			return lineField(n, "stock_id", "В ПВЗ отправляется только годный товар после проверки.")
		}
		if d.Kind == "supplier_return" && s.SupplierID > 0 && s.SupplierID != d.PartnerID {
			return lineField(n, "stock_id", "Партия принята от другого поставщика. Выберите поставщика этой партии.")
		}
		if d.Kind != "supplier_return" && s.Condition == "good" && expired(s.ExpiresOn) {
			return lineField(n, "stock_id", "Срок годности истёк. Переведите товар в карантин или оформите возврат поставщику / списание.")
		}
		if s.Details.SerialTracking && l.Quantity != 1 {
			return lineField(n, "quantity", "Для серийного товара одна строка соответствует одной единице.")
		}
	}
	if d.PartnerID > 0 {
		var active bool
		e := tx.QueryRowContext(ctx, `SELECT active FROM wms_partners WHERE id=$1`, d.PartnerID).Scan(&active)
		if e != nil {
			return e
		}
		if !active {
			return wmsFail("Контрагент отключён. Отгрузка недоступна.")
		}
	}
	return nil
}
func sourceOpen(ctx context.Context, tx *sql.Tx, cell int) error {
	var ok bool
	e := tx.QueryRowContext(ctx, `SELECT NOT c.blocked AND z.active AND w.active FROM wms_cells c JOIN wms_zones z ON z.id=c.zone_id JOIN wms_warehouses w ON w.id=z.warehouse_id WHERE c.id=$1`, cell).Scan(&ok)
	if e != nil {
		return e
	}
	if !ok {
		return wmsFail("Ячейка заблокирована либо склад / зона отключены.")
	}
	return nil
}
func expired(date string) bool { return date != "" && date <= time.Now().UTC().Format("2006-01-02") }
func getProductForStock(ctx context.Context, tx *sql.Tx, id int) (model.Item, error) {
	return scanProduct(tx.QueryRowContext(ctx, productSelect+`WHERE i.id=$1`, id))
}
func ensureLot(ctx context.Context, tx *sql.Tx, l model.WMSLine, i model.Item, supplier, seller int) (int, error) {
	var valid bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM wms_partners WHERE id=$1 AND kind='seller' AND active)`, seller).Scan(&valid); err != nil {
		return 0, err
	}
	if !valid {
		return 0, wmsField("owner_id", "Выберите действующего продавца — владельца товара.")
	}

	if i.Details.BatchTracking && l.LotNumber == "" {
		return 0, wmsFail("Для товара «" + i.Name + "» требуется номер партии.")
	}
	if i.Details.SerialTracking && (l.Serial == "" || l.Quantity != 1) {
		return 0, wmsFail("Для товара «" + i.Name + "» укажите серийный номер и количество 1.")
	}
	if !i.Details.SerialTracking && l.Serial != "" {
		return 0, wmsFail("Серийный номер указан для товара без серийного учёта.")
	}
	if i.Details.ShelfLifeDays > 0 && (l.ManufacturedOn == "" || l.ExpiresOn == "") {
		return 0, wmsFail("Для товара со сроком годности укажите дату производства и окончания годности.")
	}
	if l.ManufacturedOn > time.Now().UTC().Format("2006-01-02") {
		return 0, wmsFail("Дата производства не может быть в будущем.")
	}
	if i.Details.ShelfLifeDays > 0 && l.ManufacturedOn != "" && l.ExpiresOn != "" {
		made, _ := time.Parse("2006-01-02", l.ManufacturedOn)
		if l.ExpiresOn > made.AddDate(0, 0, i.Details.ShelfLifeDays).Format("2006-01-02") {
			return 0, wmsFail("Дата годности превышает срок, заданный в карточке товара.")
		}
	}
	if l.Condition == "good" && expired(l.ExpiresOn) {
		return 0, wmsFail("Просроченный товар можно принять только в карантин или как повреждённый.")
	}
	var id int
	var made, expiry string
	var owner int
	e := tx.QueryRowContext(ctx, `SELECT id,COALESCE(manufactured_on::text,''),COALESCE(expires_on::text,''),COALESCE(supplier_id,0) FROM wms_lots WHERE item_id=$1 AND serial=$3 AND (number=$2 OR serial<>'') AND COALESCE(owner_id,0)=$4`, l.ItemID, l.LotNumber, l.Serial, seller).Scan(&id, &made, &expiry, &owner)
	if e == nil {
		if made != l.ManufacturedOn || expiry != l.ExpiresOn || supplier > 0 && owner > 0 && owner != supplier {
			return 0, wmsFail("У этой партии уже указаны другие даты или поставщик. Проверьте её номер.")
		}
		return id, nil
	}
	if e != sql.ErrNoRows {
		return 0, e
	}
	e = tx.QueryRowContext(ctx, `INSERT INTO wms_lots(item_id,number,serial,manufactured_on,expires_on,supplier_id,owner_id) VALUES($1,$2,$3,NULLIF($4,'')::date,NULLIF($5,'')::date,NULLIF($6,0),NULLIF($7,0)) RETURNING id`, l.ItemID, l.LotNumber, l.Serial, l.ManufacturedOn, l.ExpiresOn, supplier, seller).Scan(&id)
	return id, e
}
func addToCell(ctx context.Context, tx *sql.Tx, d model.WMSDocument, l model.WMSLine, lot, cell, qty int, condition, user string) error {
	item, e := getProductForStock(ctx, tx, l.ItemID)
	if e != nil {
		return e
	}
	if item.Status != "active" {
		return wmsFail("Товар «" + item.Name + "» должен иметь активную карточку перед размещением.")
	}
	if condition == "good" && expired(l.ExpiresOn) {
		return wmsFail("Просроченный товар нельзя размещать как годный.")
	}
	if e = checkCell(ctx, tx, cell, d.ToWarehouseID, item, condition, qty); e != nil {
		return e
	}
	if item.Details.SerialTracking {
		var total int
		e = tx.QueryRowContext(ctx, `SELECT COALESCE((SELECT sum(quantity) FROM wms_stock WHERE lot_id=$1),0)+COALESCE((SELECT sum(dl.quantity-dl.received_quantity-dl.lost_quantity) FROM wms_document_lines dl JOIN wms_stock s ON s.id=dl.stock_id JOIN wms_documents doc ON doc.id=dl.document_id WHERE s.lot_id=$1 AND doc.kind='transfer' AND doc.status IN ('shipped','partial') AND dl.id<>$2),0)`, lot, l.ID).Scan(&total)
		if e != nil {
			return e
		}
		if qty != 1 || total != 0 {
			return wmsFail("Этот серийный номер уже есть на складе либо количество отличается от 1.")
		}
	}
	var stock int
	e = tx.QueryRowContext(ctx, `INSERT INTO wms_stock(cell_id,lot_id,condition) VALUES($1,$2,$3) ON CONFLICT(cell_id,lot_id,condition) DO UPDATE SET cell_id=excluded.cell_id RETURNING id`, cell, lot, condition).Scan(&stock)
	if e != nil {
		return e
	}
	return changeStock(ctx, tx, d.ID, l.ID, stock, qty, user)
}
func postDocument(ctx context.Context, tx *sql.Tx, d model.WMSDocument, user string) error {
	if d.PartnerID > 0 {
		var active bool
		if e := tx.QueryRowContext(ctx, `SELECT active FROM wms_partners WHERE id=$1`, d.PartnerID).Scan(&active); e != nil {
			return e
		}
		if !active {
			return wmsFail("Контрагент отключён. Проведение недоступно.")
		}
	}
	for n, l := range d.Lines {
		if d.Kind == "receipt" || d.Kind == "return" {
			if d.Kind == "return" {
				var remaining int
				e := tx.QueryRowContext(ctx, `SELECT source.quantity-COALESCE((SELECT sum(rl.quantity) FROM wms_document_lines rl JOIN wms_documents rd ON rd.id=rl.document_id WHERE rl.source_line_id=source.id AND rd.kind='return' AND rd.status='completed'),0) FROM wms_document_lines source WHERE source.id=$1 AND source.document_id=$2`, l.SourceLineID, d.SourceDocumentID).Scan(&remaining)
				if e != nil {
					return e
				}
				if l.Quantity > remaining {
					return lineField(n, "quantity", "Количество превышает ещё не возвращённый остаток исходной отгрузки.")
				}
			}
			i, e := getProductForStock(ctx, tx, l.ItemID)
			if e != nil {
				return e
			}
			if l.LotNumber == "" && !i.Details.BatchTracking && l.Serial == "" {
				l.LotNumber = d.Number
				if _, e = tx.ExecContext(ctx, `UPDATE wms_document_lines SET lot_number=$2 WHERE id=$1`, l.ID, l.LotNumber); e != nil {
					return e
				}
			}
			supplier := d.PartnerID
			if d.Kind == "return" {
				supplier = 0
			}
			var lot int
			if d.Kind == "return" {
				e = tx.QueryRowContext(ctx, `SELECT s.lot_id FROM wms_document_lines source JOIN wms_stock s ON s.id=source.stock_id WHERE source.id=$1 AND source.document_id=$2`, l.SourceLineID, d.SourceDocumentID).Scan(&lot)
			} else {
				lot, e = ensureLot(ctx, tx, l, i, supplier, d.OwnerID)
			}
			if e != nil {
				return e
			}
			if e = addToCell(ctx, tx, d, l, lot, l.ToCellID, l.Quantity, l.Condition, user); e != nil {
				return e
			}
			continue
		}
		s, e := getStock(ctx, tx, l.StockID)
		if e != nil {
			return e
		}
		if e = sourceOpen(ctx, tx, s.CellID); e != nil {
			return e
		}
		switch d.Kind {
		case "count":
			if s.Version != l.StockVersion || s.Quantity != l.ExpectedQuantity {
				return lineField(n, "quantity", "После начала пересчёта остаток изменился. Пересчитайте и сохраните документ заново.")
			}
			if s.Reserved > 0 {
				return wmsFail("Нельзя корректировать остаток с резервом. Сначала завершите или отмените отгрузку.")
			}
			if s.Details.SerialTracking && l.Quantity > 1 {
				return lineField(n, "quantity", "Серийный номер не может иметь количество больше 1.")
			}
			delta := l.Quantity - s.Quantity
			if delta > 0 {
				if s.Condition == "good" && expired(s.ExpiresOn) {
					return wmsFail("Нельзя увеличивать годный остаток просроченного товара. Сначала оформите контроль качества и переведите его в карантин.")
				}
				i, e := getProductForStock(ctx, tx, l.ItemID)
				if e != nil {
					return e
				}
				if i.Status != "active" {
					return wmsFail("Перед увеличением остатка активируйте карточку товара.")
				}
				if e = checkCell(ctx, tx, s.CellID, d.FromWarehouseID, i, s.Condition, delta); e != nil {
					return e
				}
				if s.Serial != "" {
					var total int
					if e = tx.QueryRowContext(ctx, `SELECT COALESCE((SELECT sum(quantity) FROM wms_stock WHERE lot_id=$1),0)+COALESCE((SELECT sum(dl.quantity-dl.received_quantity-dl.lost_quantity) FROM wms_document_lines dl JOIN wms_stock s ON s.id=dl.stock_id JOIN wms_documents d ON d.id=dl.document_id WHERE s.lot_id=$1 AND d.kind='transfer' AND d.status IN ('shipped','partial')),0)`, s.LotID).Scan(&total); e != nil {
						return e
					}
					if total+delta > 1 {
						return wmsFail("Серийный номер уже учтён в другой ячейке.")
					}
				}
			}
			if e = changeStock(ctx, tx, d.ID, l.ID, s.ID, delta, user); e != nil {
				return e
			}
		case "writeoff":
			if e = changeStock(ctx, tx, d.ID, l.ID, s.ID, -l.Quantity, user); e != nil {
				return e
			}
		case "move", "inspection":
			if d.Kind == "move" && s.CellID == l.ToCellID {
				return lineField(n, "to_cell_id", "Выберите другую ячейку.")
			}
			if d.Kind == "inspection" && s.Condition == l.Condition {
				return lineField(n, "condition", "Укажите новое состояние по результатам проверки.")
			}
			if d.Kind == "inspection" && s.Condition == "damaged" && l.Condition == "good" {
				return wmsFail("Повреждённый товар сначала направьте на повторную проверку в карантин.")
			}
			if e = changeStock(ctx, tx, d.ID, l.ID, s.ID, -l.Quantity, user); e != nil {
				return e
			}
			if e = addToCell(ctx, tx, d, l, s.LotID, l.ToCellID, l.Quantity, l.Condition, user); e != nil {
				return e
			}
		default:
			return wmsFail("Неподдерживаемый тип проведения.")
		}
	}
	return nil
}
func receiveTransfer(ctx context.Context, tx *sql.Tx, d model.WMSDocument, a model.WMSAction, user, role string) error {
	if len(a.Receipts) == 0 || len(a.Receipts) > 100 {
		return wmsFail("Укажите фактически полученное количество хотя бы для одной строки.")
	}
	seen := map[int]bool{}
	for _, r := range a.Receipts {
		if seen[r.LineID] {
			return wmsFail("Одна строка не должна повторяться в приёмке.")
		}
		seen[r.LineID] = true
		idx := slices.IndexFunc(d.Lines, func(l model.WMSLine) bool { return l.ID == r.LineID })
		if idx < 0 {
			return wmsFail("Строка не принадлежит документу.")
		}
		l := d.Lines[idx]
		if r.Quantity < 0 || r.Missing < 0 || r.Quantity+r.Missing < 1 || r.Quantity+r.Missing > l.Quantity-l.ReceivedQuantity-l.LostQuantity {
			return wmsFail("Количество приёмки и недостачи превышает остаток в пути.")
		}
		if r.Missing > 0 && (role != "admin" || !validText(a.Reason, 3, 1000)) {
			return wmsFail("Недостачу в пути подтверждает администратор с обязательным объяснением причины.")
		}
		if r.Quantity > 0 {
			if !slices.Contains([]string{"good", "quarantine", "damaged"}, r.Condition) {
				return wmsFail("Укажите состояние полученного товара.")
			}
			if l.Condition != "good" && r.Condition == "good" {
				return wmsFail("Товар из карантина или брак нельзя принять как годный без отдельного контроля качества.")
			}
			s, e := getStock(ctx, tx, l.StockID)
			if e != nil {
				return e
			}
			if e = addToCell(ctx, tx, d, l, s.LotID, r.CellID, r.Quantity, r.Condition, user); e != nil {
				return e
			}
		}
		if _, e := tx.ExecContext(ctx, `UPDATE wms_document_lines SET received_quantity=received_quantity+$2,lost_quantity=lost_quantity+$3 WHERE id=$1`, l.ID, r.Quantity, r.Missing); e != nil {
			return e
		}
	}
	return nil
}

// Capacity checks are conservative bounds, not a geometric packing optimisation.
func checkCell(ctx context.Context, tx *sql.Tx, id, warehouse int, item model.Item, condition string, qty int) error {
	var c model.Cell
	var z model.Zone
	var wh int
	var active bool
	var cats []byte
	e := tx.QueryRowContext(ctx, `SELECT c.id,c.code,c.length_mm,c.width_mm,c.height_mm,c.max_weight_g,c.max_units,c.blocked,z.warehouse_id,z.purpose,COALESCE(c.climate,z.climate),z.categories,CASE WHEN c.climate IS NULL THEN z.temperature_min ELSE c.temperature_min END,CASE WHEN c.climate IS NULL THEN z.temperature_max ELSE c.temperature_max END,z.active AND w.active FROM wms_cells c JOIN wms_zones z ON z.id=c.zone_id JOIN wms_warehouses w ON w.id=z.warehouse_id WHERE c.id=$1`, id).Scan(&c.ID, &c.Code, &c.LengthMM, &c.WidthMM, &c.HeightMM, &c.MaxWeightG, &c.MaxUnits, &c.Blocked, &wh, &z.Purpose, &z.Climate, &cats, &z.TemperatureMin, &z.TemperatureMax, &active)
	if e == sql.ErrNoRows {
		return wmsFail("Ячейка назначения не найдена.")
	}
	if e != nil {
		return e
	}
	if wh != warehouse {
		return wmsFail("Ячейка назначения принадлежит другому складу.")
	}
	if !active || c.Blocked {
		return wmsFail("Ячейка «" + c.Code + "» заблокирована или её зона отключена.")
	}
	if condition != "good" && z.Purpose != "quarantine" {
		return wmsFail("Товар на проверке и повреждённый товар размещаются только в зоне карантина.")
	}
	if condition == "good" && z.Purpose == "quarantine" {
		return wmsFail("Для размещения в карантине укажите состояние «На проверке» или «Повреждён».")
	}
	if e = json.Unmarshal(cats, &z.Categories); e != nil {
		return e
	}
	if len(z.Categories) > 0 && !slices.Contains(z.Categories, item.Category) {
		return wmsFail("Категория товара не разрешена в выбранной зоне.")
	}
	d := item.Details
	if d.StorageZone != z.Climate {
		return wmsFail("Условия хранения товара не соответствуют зоне ячейки «" + c.Code + "».")
	}
	if d.TemperatureMin != nil && (z.TemperatureMin == nil || z.TemperatureMax == nil || *z.TemperatureMin < *d.TemperatureMin || *z.TemperatureMax > *d.TemperatureMax) {
		return wmsFail("Рабочая температура зоны выходит за допустимый диапазон товара.")
	}
	if d.PackageLengthMM <= 0 || d.PackageWidthMM <= 0 || d.PackageHeightMM <= 0 || d.GrossWeightG <= 0 {
		return wmsFail("В карточке товара не заполнены размеры упаковки и вес брутто.")
	}
	fits := (d.PackageLengthMM <= c.LengthMM && d.PackageWidthMM <= c.WidthMM) || (d.PackageLengthMM <= c.WidthMM && d.PackageWidthMM <= c.LengthMM)
	if !fits || d.PackageHeightMM > c.HeightMM {
		return wmsFail("Упаковка товара не помещается в ячейку «" + c.Code + "».")
	}
	var units, weight, volume int64
	e = tx.QueryRowContext(ctx, `SELECT COALESCE(sum(s.quantity),0),COALESCE(sum(s.quantity::bigint*COALESCE((i.details->>'gross_weight_g')::bigint,0)),0),COALESCE(sum(s.quantity::numeric*COALESCE((i.details->>'package_length_mm')::bigint,0)*COALESCE((i.details->>'package_width_mm')::bigint,0)*COALESCE((i.details->>'package_height_mm')::bigint,0)),0) FROM wms_stock s JOIN wms_lots l ON l.id=s.lot_id JOIN items i ON i.id=l.item_id WHERE s.cell_id=$1`, id).Scan(&units, &weight, &volume)
	if e != nil {
		return e
	}
	if units+int64(qty) > int64(c.MaxUnits) {
		return wmsFail("Превышен лимит количества в ячейке «" + c.Code + "».")
	}
	if weight+int64(qty)*int64(d.GrossWeightG) > c.MaxWeightG {
		return wmsFail("Превышена грузоподъёмность ячейки «" + c.Code + "».")
	}
	itemVolume := int64(d.PackageLengthMM) * int64(d.PackageWidthMM) * int64(d.PackageHeightMM)
	if float64(volume)+float64(qty)*float64(itemVolume) > float64(c.LengthMM)*float64(c.WidthMM)*float64(c.HeightMM) {
		return wmsFail("В ячейке «" + c.Code + "» недостаточно свободного объёма.")
	}
	if !d.Stackable {
		var same int
		e = tx.QueryRowContext(ctx, `SELECT COALESCE(sum(s.quantity),0) FROM wms_stock s JOIN wms_lots l ON l.id=s.lot_id WHERE s.cell_id=$1 AND l.item_id=$2`, id, item.ID).Scan(&same)
		if e != nil {
			return e
		}
		capacity := max((c.LengthMM/d.PackageLengthMM)*(c.WidthMM/d.PackageWidthMM), (c.LengthMM/d.PackageWidthMM)*(c.WidthMM/d.PackageLengthMM))
		if same+qty > capacity {
			return wmsFail("Для товара запрещено штабелирование: недостаточно места в один слой.")
		}
	}
	return nil
}

func validatePickupCity(ctx context.Context, tx *sql.Tx, d model.WMSDocument) error {
	if d.Kind != "shipment" && d.Kind != "return" {
		return nil
	}
	warehouse := d.FromWarehouseID
	if d.Kind == "return" {
		warehouse = d.ToWarehouseID
	}
	var matches bool
	err := tx.QueryRowContext(ctx, `SELECT lower(trim(w.city))=lower(trim(p.city)) AND trim(w.city)<>'' AND trim(p.city)<>'' FROM wms_warehouses w CROSS JOIN wms_partners p WHERE w.id=$1 AND p.id=$2 AND p.kind='pickup'`, warehouse, d.PartnerID).Scan(&matches)
	if err != nil && err != sql.ErrNoRows {
		return err
	}
	if !matches {
		return wmsField("partner_id", "Склад и ПВЗ должны находиться в одном городе. Проверьте город в настройках.")
	}
	return nil
}
