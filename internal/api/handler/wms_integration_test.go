package handler

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"WBTech_L3.7/internal/model"
	"WBTech_L3.7/internal/repository"
	"WBTech_L3.7/internal/service"
	"github.com/gin-gonic/gin"
	"github.com/wb-go/wbf/dbpg"
	"github.com/wb-go/wbf/zlog"
)

func TestWMSIntegration(t *testing.T) {
	dsn := os.Getenv("WAREHOUSE_TEST_DSN")
	if dsn == "" {
		t.Skip("set WAREHOUSE_TEST_DSN for PostgreSQL integration tests")
	}
	db, e := sql.Open("postgres", dsn)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	schema := fmt.Sprintf("wms_test_%d", time.Now().UnixNano())
	if _, e = db.Exec(`CREATE SCHEMA ` + schema); e != nil {
		t.Fatal(e)
	}
	defer db.Exec(`DROP SCHEMA ` + schema + ` CASCADE`)
	scoped, e := sql.Open("postgres", dsn+"&search_path="+schema)
	if e != nil {
		t.Fatal(e)
	}
	defer scoped.Close()
	files, e := filepath.Glob("../../../migrations/*.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, file := range files {
		b, e := os.ReadFile(file)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = scoped.Exec(string(b)); e != nil {
			t.Fatalf("%s: %v", file, e)
		}
	}
	zlog.InitConsole()
	gin.SetMode(gin.TestMode)
	svc := service.NewService(repository.NewRepository(&dbpg.DB{Master: scoped}, zlog.Logger))
	if e = svc.Auth.Bootstrap(context.Background(), "admin", "wms-password-123"); e != nil {
		t.Fatal(e)
	}
	if _, e = scoped.Exec(`UPDATE users SET must_change_password=false`); e != nil {
		t.Fatal(e)
	}
	_, token, e := svc.Auth.Login(context.Background(), "admin", "wms-password-123")
	if e != nil {
		t.Fatal(e)
	}
	router := NewHandler(svc, zlog.Logger).InitRoutes()
	call := func(method, path string, payload any) *httptest.ResponseRecorder {
		body, _ := json.Marshal(payload)
		req := httptest.NewRequest(method, "http://warehouse.test"+path, bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(&http.Cookie{Name: sessionCookie, Value: token})
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w
	}
	request := func(method, path string, payload any, want int) []byte {
		t.Helper()
		w := call(method, path, payload)
		if w.Code != want {
			t.Fatalf("%s %s: got %d, want %d: %s", method, path, w.Code, want, w.Body.String())
		}
		return w.Body.Bytes()
	}
	decode := func(body []byte, target any) {
		t.Helper()
		var envelope struct {
			Result json.RawMessage `json:"result"`
		}
		if e := json.Unmarshal(body, &envelope); e != nil {
			t.Fatal(e)
		}
		if e := json.Unmarshal(envelope.Result, target); e != nil {
			t.Fatal(e)
		}
	}
	config := func(kind string, v any) int {
		t.Helper()
		var out struct {
			ID int `json:"id"`
		}
		decode(request("POST", "/wms/configuration/"+kind, v, 200), &out)
		return out.ID
	}
	whA := config("warehouses", model.Facility{Code: "A", Name: "Склад А", City: "Москва", Active: true})
	whB := config("warehouses", model.Facility{Code: "B", Name: "Склад Б", City: "Казань", Active: true})
	supplier := config("partners", model.Partner{Facility: model.Facility{Code: "SUP", Name: "Поставщик", Active: true}, Kind: "supplier"})
	seller := config("partners", model.Partner{Facility: model.Facility{Code: "SELL", Name: "Продавец", Active: true}, Kind: "seller"})
	pvz := config("partners", model.Partner{Facility: model.Facility{Code: "PVZ", Name: "Пункт выдачи", City: "Москва", Active: true}, Kind: "pickup"})
	pvzB := config("partners", model.Partner{Facility: model.Facility{Code: "PVZ-B", Name: "Казанский ПВЗ", City: "Казань", Active: true}, Kind: "pickup"})
	zone := func(wh int, code, purpose, climate string) int {
		return config("zones", model.Zone{WarehouseID: wh, Code: code, Name: code + " зона", Purpose: purpose, Climate: climate, Categories: []string{}, Active: true})
	}
	receiveZone := zone(whA, "RECEIVE", "receiving", "dry")
	storageZone := zone(whA, "STORE", "storage", "dry")
	quarantineZone := zone(whA, "QC", "quarantine", "dry")
	chemicalZone := zone(whA, "CHEM", "storage", "chemicals")
	bZone := zone(whB, "STORE", "storage", "dry")
	cellModel := func(z int, code string, maxUnits int) model.Cell {
		return model.Cell{ZoneID: z, Code: code, Rack: 1, Tier: 1, Position: 1, LengthMM: 1000, WidthMM: 1000, HeightMM: 1000, MaxWeightG: 100000, MaxUnits: maxUnits}
	}
	receiving := config("cells", cellModel(receiveZone, "R-01", 100))
	storage := config("cells", cellModel(storageZone, "S-01", 100))
	quarantine := config("cells", cellModel(quarantineZone, "Q-01", 100))
	chemical := config("cells", cellModel(chemicalZone, "C-01", 100))
	dest := config("cells", cellModel(bZone, "B-01", 100))
	tinyCell := cellModel(storageZone, "S-02", 2)
	tinyCell.Position = 2
	tiny := config("cells", tinyCell)
	request("POST", "/wms/configuration/cells", tinyCell, 409)
	var picture bytes.Buffer
	_ = png.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 2, 2)))
	newProduct := func(name string, serial bool, shelf int) model.Item {
		t.Helper()
		i := model.Item{Name: name, Description: "Описание товара для проверки склада", Category: "other", Status: "active", Price: 100, Images: []model.ProductImage{{Data: base64.StdEncoding.EncodeToString(picture.Bytes())}}, Details: model.ProductDetails{Brand: "Тест", Unit: "piece", UnitsPerBox: 1, StorageZone: "dry", PackageLengthMM: 100, PackageWidthMM: 100, PackageHeightMM: 100, GrossWeightG: 100, Stackable: true, SerialTracking: serial, BatchTracking: shelf > 0, ShelfLifeDays: shelf}}
		var created struct {
			ID int `json:"id"`
		}
		decode(request("POST", "/items", i, 201), &created)
		var out struct {
			Item model.Item `json:"item"`
		}
		decode(request("GET", fmt.Sprintf("/items/%d", created.ID), nil, 200), &out)
		return out.Item
	}
	t.Run("unchanged card does not generate audit", func(t *testing.T) {
		item := newProduct("Без изменений", false, 0)
		// A legacy row has no seller key and may contain empty optional attributes.
		if _, err := scoped.Exec(`UPDATE items SET details=details-'seller_id',characteristics='{"material":""}'::jsonb WHERE id=$1`, item.ID); err != nil {
			t.Fatal(err)
		}
		var out struct {
			Item model.Item `json:"item"`
		}
		decode(request("GET", fmt.Sprintf("/items/%d", item.ID), nil, 200), &out)
		item = out.Item
		var before int
		scoped.QueryRow(`SELECT count(*) FROM inventory_log WHERE item_id=$1`, item.ID).Scan(&before)
		request("PUT", fmt.Sprintf("/items/%d", item.ID), item, 200)
		decode(request("GET", fmt.Sprintf("/items/%d", item.ID), nil, 200), &out)
		var after int
		scoped.QueryRow(`SELECT count(*) FROM inventory_log WHERE item_id=$1`, item.ID).Scan(&after)
		if after != before || out.Item.Version != item.Version || !out.Item.UpdatedAt.Equal(item.UpdatedAt) {
			t.Fatal("unchanged save changed audit or metadata")
		}
		item.Name += " обновлено"
		request("PUT", fmt.Sprintf("/items/%d", item.ID), item, 200)
		scoped.QueryRow(`SELECT count(*) FROM inventory_log WHERE item_id=$1`, item.ID).Scan(&after)
		if after != before+1 {
			t.Fatal("real change not recorded exactly once")
		}
	})

	t.Run("seller in product card", func(t *testing.T) {
		var lookup struct {
			Sellers []model.Partner `json:"sellers"`
		}
		decode(request("GET", "/wms/sellers?q=SELL", nil, 200), &lookup)
		if len(lookup.Sellers) != 1 || lookup.Sellers[0].ID != seller {
			t.Fatal("seller code search failed")
		}
		decode(request("GET", "/wms/sellers?q=nonexistent-xyz", nil, 200), &lookup)
		if len(lookup.Sellers) != 0 {
			t.Fatal("unknown seller returned")
		}

		item := newProduct("Карточка с продавцом", false, 0)
		item.Details.SellerID = seller
		request("PUT", fmt.Sprintf("/items/%d", item.ID), item, 200)
		var out struct {
			Item model.Item `json:"item"`
		}
		decode(request("GET", fmt.Sprintf("/items/%d", item.ID), nil, 200), &out)
		if out.Item.Details.SellerID != seller {
			t.Fatal("seller not saved in card")
		}
		out.Item.Details.SellerID = supplier
		request("PUT", fmt.Sprintf("/items/%d", item.ID), out.Item, 422)
	})

	product := newProduct("Коробка", false, 0)
	product.Quantity = 1
	request("POST", "/items", product, 422)
	product.Quantity = 0
	createDoc := func(d model.WMSDocument) model.WMSDocument {
		t.Helper()
		var out struct {
			Document model.WMSDocument `json:"document"`
		}
		decode(request("POST", "/wms/documents", d, 200), &out)
		return out.Document
	}
	act := func(d model.WMSDocument, action string, a model.WMSAction, want int) model.WMSDocument {
		t.Helper()
		a.Version = d.Version
		if a.RequestKey == "" {
			a.RequestKey = fmt.Sprintf("test-%d", time.Now().UnixNano())
		}
		body := request("POST", fmt.Sprintf("/wms/documents/%d/%s", d.ID, action), a, want)
		if want != 200 {
			return d
		}
		var out struct {
			Document model.WMSDocument `json:"document"`
		}
		decode(body, &out)
		return out.Document
	}
	stock := func(cell, item int, condition string) model.Stock {
		t.Helper()
		var out model.StockList
		decode(request("GET", fmt.Sprintf("/wms/stock?cell_id=%d&item_id=%d&condition=%s", cell, item, condition), nil, 200), &out)
		if len(out.Stock) == 0 {
			return model.Stock{}
		}
		return out.Stock[0]
	}
	total := func(item int) int {
		t.Helper()
		var out struct {
			Item model.Item `json:"item"`
		}
		decode(request("GET", fmt.Sprintf("/items/%d", item), nil, 200), &out)
		return out.Item.Quantity
	}
	incoming := func(item, quantity, cell int) model.WMSDocument {
		return createDoc(model.WMSDocument{Kind: "receipt", OwnerID: seller, ToWarehouseID: whA, PartnerID: supplier, Lines: []model.WMSLine{{ItemID: item, Quantity: quantity, ToCellID: cell, Condition: "good", LotNumber: "LOT-A"}}})
	}
	cancelledDraft := incoming(product.ID, 1, receiving)
	cancelledDraft = act(cancelledDraft, "cancel", model.WMSAction{}, 200)
	if cancelledDraft.Status != "cancelled" || total(product.ID) != 0 {
		t.Fatal("draft cancellation changed inventory")
	}
	receipt := incoming(product.ID, 20, receiving)
	if total(product.ID) != 0 {
		t.Fatal("draft changed stock")
	}
	receiptAction := model.WMSAction{Version: receipt.Version, RequestKey: "receipt-idempotency-1"}
	receipt = act(receipt, "post", receiptAction, 200)
	request("POST", fmt.Sprintf("/wms/documents/%d/post", receipt.ID), receiptAction, 200)
	if total(product.ID) != 20 || stock(receiving, product.ID, "good").Quantity != 20 {
		t.Fatal("receipt or idempotency failed")
	}
	request("POST", fmt.Sprintf("/wms/documents/%d/post", receipt.ID), model.WMSAction{Version: 1, RequestKey: "different-stale-key"}, 409)
	rs := stock(receiving, product.ID, "good")
	t.Run("pickup city boundaries", func(t *testing.T) {
		request("POST", "/wms/documents", model.WMSDocument{Kind: "shipment", FromWarehouseID: whA, PartnerID: pvzB, Lines: []model.WMSLine{{StockID: rs.ID, Quantity: 1}}}, 422)
		doc := createDoc(model.WMSDocument{Kind: "shipment", FromWarehouseID: whA, PartnerID: pvz, Lines: []model.WMSLine{{StockID: rs.ID, Quantity: 1}}})
		if _, err := scoped.Exec(`UPDATE wms_partners SET city='Казань' WHERE id=$1`, pvz); err != nil {
			t.Fatal(err)
		}
		act(doc, "reserve", model.WMSAction{}, 422)
		if stock(receiving, product.ID, "good").Reserved != 0 {
			t.Fatal("invalid city reserved stock")
		}
		if _, err := scoped.Exec(`UPDATE wms_partners SET city='Москва' WHERE id=$1`, pvz); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("draft stock bounds and exact stock lookup", func(t *testing.T) {
		for _, qty := range []int{-1, 0, 21, 1000001} {
			request("POST", "/wms/documents", model.WMSDocument{Kind: "move", FromWarehouseID: whA, Lines: []model.WMSLine{{StockID: rs.ID, Quantity: qty, ToCellID: storage}}}, 422)
		}
		request("POST", "/wms/documents", model.WMSDocument{Kind: "move", FromWarehouseID: whA, Lines: []model.WMSLine{{StockID: rs.ID, Quantity: 11, ToCellID: storage}, {StockID: rs.ID, Quantity: 10, ToCellID: storage}}}, 422)
		request("POST", "/wms/documents", model.WMSDocument{Kind: "move", FromWarehouseID: whA, Lines: []model.WMSLine{{StockID: rs.ID, Quantity: 1, ToCellID: receiving}}}, 422)
		request("POST", "/wms/documents", model.WMSDocument{Kind: "move", FromWarehouseID: whA, Lines: []model.WMSLine{{ItemID: product.ID + 1000, StockID: rs.ID, Quantity: 1, ToCellID: storage}}}, 422)
		var found model.StockList
		decode(request("GET", fmt.Sprintf("/wms/stock?stock_id=%d", rs.ID), nil, 200), &found)
		if found.Total != 1 || len(found.Stock) != 1 || found.Stock[0].ID != rs.ID {
			t.Fatal("exact stock filter ignored")
		}
		decode(request("GET", "/wms/stock?stock_id=2147483647", nil, 200), &found)
		if found.Total != 0 {
			t.Fatal("missing stock returned unrelated positions")
		}
		if stock(receiving, product.ID, "good").Quantity != 20 {
			t.Fatal("invalid draft changed stock")
		}
	})
	shipment := createDoc(model.WMSDocument{Kind: "shipment", FromWarehouseID: whA, PartnerID: pvz, Lines: []model.WMSLine{{StockID: rs.ID, Quantity: 12}}})
	competing := createDoc(model.WMSDocument{Kind: "shipment", FromWarehouseID: whA, PartnerID: pvz, Lines: []model.WMSLine{{StockID: rs.ID, Quantity: 10}}})
	shipment = act(shipment, "reserve", model.WMSAction{}, 200)
	if stock(receiving, product.ID, "good").Available != 8 {
		t.Fatal("reservation missing")
	}
	request("POST", "/wms/documents", model.WMSDocument{Kind: "move", FromWarehouseID: whA, Lines: []model.WMSLine{{StockID: rs.ID, Quantity: 9, ToCellID: storage}}}, 422)
	act(competing, "reserve", model.WMSAction{}, 422)
	blocked := cellModel(receiveZone, "R-01", 100)
	blocked.Blocked = true
	request("PUT", fmt.Sprintf("/wms/configuration/cells/%d", receiving), blocked, 409)
	shipment = act(shipment, "cancel", model.WMSAction{}, 200)
	if stock(receiving, product.ID, "good").Reserved != 0 {
		t.Fatal("cancel failed to release reservation")
	}
	move := createDoc(model.WMSDocument{Kind: "move", FromWarehouseID: whA, Lines: []model.WMSLine{{StockID: rs.ID, Quantity: 10, ToCellID: tiny}}})
	act(move, "post", model.WMSAction{}, 409)
	if stock(receiving, product.ID, "good").Quantity != 20 || stock(tiny, product.ID, "good").Quantity != 0 {
		t.Fatal("capacity failure did not roll back")
	}
	move.Lines[0].ToCellID = chemical
	var edit struct {
		Document model.WMSDocument `json:"document"`
	}
	decode(request("PUT", fmt.Sprintf("/wms/documents/%d", move.ID), move, 200), &edit)
	move = edit.Document
	act(move, "post", model.WMSAction{}, 409)
	move.Lines[0].ToCellID = storage
	decode(request("PUT", fmt.Sprintf("/wms/documents/%d", move.ID), move, 200), &edit)
	move = act(edit.Document, "post", model.WMSAction{}, 200)
	if stock(receiving, product.ID, "good").Quantity != 10 || stock(storage, product.ID, "good").Quantity != 10 || total(product.ID) != 20 {
		t.Fatal("internal move changed total")
	}
	ss := stock(storage, product.ID, "good")
	transfer := createDoc(model.WMSDocument{Kind: "transfer", FromWarehouseID: whA, ToWarehouseID: whB, Lines: []model.WMSLine{{StockID: ss.ID, Quantity: 6, ToCellID: dest}}})
	transfer = act(transfer, "reserve", model.WMSAction{}, 200)
	transfer = act(transfer, "ship", model.WMSAction{}, 200)
	if total(product.ID) != 20 || stock(storage, product.ID, "good").Quantity != 4 || stock(dest, product.ID, "good").Quantity != 0 {
		t.Fatal("transit ownership wrong")
	}
	transfer = act(transfer, "receive", model.WMSAction{Receipts: []model.ReceiptLine{{LineID: transfer.Lines[0].ID, CellID: dest, Quantity: 2, Condition: "good"}}}, 200)
	if transfer.Status != "partial" || stock(dest, product.ID, "good").Quantity != 2 || total(product.ID) != 20 {
		t.Fatal("partial receipt failed")
	}
	act(transfer, "receive", model.WMSAction{Receipts: []model.ReceiptLine{{LineID: transfer.Lines[0].ID, CellID: dest, Quantity: 5, Condition: "good"}}}, 409)
	transfer = act(transfer, "receive", model.WMSAction{Reason: "Недостача при пересчёте перевозки", Receipts: []model.ReceiptLine{{LineID: transfer.Lines[0].ID, CellID: dest, Quantity: 3, Missing: 1, Condition: "good"}}}, 200)
	if transfer.Status != "completed" || total(product.ID) != 19 || stock(dest, product.ID, "good").Quantity != 5 {
		t.Fatal("transit discrepancy failed")
	}
	rs = stock(receiving, product.ID, "good")
	shipment = createDoc(model.WMSDocument{Kind: "shipment", FromWarehouseID: whA, PartnerID: pvz, Lines: []model.WMSLine{{StockID: rs.ID, Quantity: 4}}})
	shipment = act(shipment, "reserve", model.WMSAction{}, 200)
	shipment = act(shipment, "ship", model.WMSAction{}, 200)
	shipment = act(shipment, "deliver", model.WMSAction{}, 200)
	if total(product.ID) != 15 {
		t.Fatal("external shipment did not leave stock")
	}
	ret := createDoc(model.WMSDocument{Kind: "return", ToWarehouseID: whA, PartnerID: pvz, SourceDocumentID: shipment.ID, Reason: "Возврат покупателя", Lines: []model.WMSLine{{SourceLineID: shipment.Lines[0].ID, ItemID: product.ID, Quantity: 3, ToCellID: quarantine, Condition: "quarantine"}}})
	staleReturn := ret
	staleReturn.ID = 0
	staleReturn.Lines = append([]model.WMSLine(nil), ret.Lines...)
	staleReturn.Lines[0].Quantity = 2
	staleReturn = createDoc(staleReturn)
	ret = act(ret, "post", model.WMSAction{}, 200)
	act(staleReturn, "post", model.WMSAction{}, 422)
	if total(product.ID) != 18 || stock(quarantine, product.ID, "quarantine").Quantity != 3 {
		t.Fatal("return missing")
	}
	overReturn := ret
	overReturn.ID = 0
	overReturn.Lines[0].Quantity = 2
	request("POST", "/wms/documents", overReturn, 422)
	qs := stock(quarantine, product.ID, "quarantine")
	badShip := createDoc(model.WMSDocument{Kind: "shipment", FromWarehouseID: whA, PartnerID: pvz, Lines: []model.WMSLine{{StockID: qs.ID, Quantity: 1}}})
	act(badShip, "reserve", model.WMSAction{}, 422)
	inspect := createDoc(model.WMSDocument{Kind: "inspection", FromWarehouseID: whA, Reason: "Проверен внешний вид и комплектность", Lines: []model.WMSLine{{StockID: qs.ID, Quantity: 2, ToCellID: storage, Condition: "good"}}})
	act(inspect, "post", model.WMSAction{}, 200)
	scrap := createDoc(model.WMSDocument{Kind: "writeoff", FromWarehouseID: whA, Reason: "Повреждение упаковки и товара", Lines: []model.WMSLine{{StockID: qs.ID, Quantity: 1}}})
	if _, e = scoped.Exec(`UPDATE users SET role='manager' WHERE username='admin'`); e != nil {
		t.Fatal(e)
	}
	act(scrap, "post", model.WMSAction{}, 403)
	request("POST", "/wms/configuration/warehouses", model.Facility{Code: "NO", Name: "Нельзя"}, 403)
	if _, e = scoped.Exec(`UPDATE users SET role='admin' WHERE username='admin'`); e != nil {
		t.Fatal(e)
	}
	act(scrap, "post", model.WMSAction{}, 200)
	if total(product.ID) != 17 {
		t.Fatal("writeoff wrong")
	}
	ss = stock(storage, product.ID, "good")
	count := createDoc(model.WMSDocument{Kind: "count", FromWarehouseID: whA, Reason: "Плановая инвентаризация", Lines: []model.WMSLine{{StockID: ss.ID, Quantity: 8}}})
	drift := createDoc(model.WMSDocument{Kind: "move", FromWarehouseID: whA, Lines: []model.WMSLine{{StockID: ss.ID, Quantity: 1, ToCellID: receiving}}})
	act(drift, "post", model.WMSAction{}, 200)
	act(count, "post", model.WMSAction{}, 422)
	decode(request("PUT", fmt.Sprintf("/wms/documents/%d", count.ID), count, 200), &edit)
	count = act(edit.Document, "post", model.WMSAction{}, 200)
	if stock(storage, product.ID, "good").Quantity != 8 || total(product.ID) != 20 {
		t.Fatal("count adjustment failed")
	}
	var current struct {
		Item model.Item `json:"item"`
	}
	decode(request("GET", fmt.Sprintf("/items/%d", product.ID), nil, 200), &current)
	current.Item.Details.GrossWeightG = 500
	request("PUT", fmt.Sprintf("/items/%d", product.ID), current.Item, 409)
	current.Item.Details.GrossWeightG = 100
	current.Item.Status = "archived"
	request("PUT", fmt.Sprintf("/items/%d", product.ID), current.Item, 409)
	// Serial uniqueness holds while another unit is in internal transit.
	serialProduct := newProduct("Серийный прибор", true, 0)
	serialReceipt := createDoc(model.WMSDocument{Kind: "receipt", OwnerID: seller, ToWarehouseID: whA, PartnerID: supplier, Lines: []model.WMSLine{{ItemID: serialProduct.ID, Quantity: 1, ToCellID: receiving, Condition: "good", Serial: "SERIAL-1"}}})
	act(serialReceipt, "post", model.WMSAction{}, 200)
	serialStock := stock(receiving, serialProduct.ID, "good")
	serialTransfer := createDoc(model.WMSDocument{Kind: "transfer", FromWarehouseID: whA, ToWarehouseID: whB, Lines: []model.WMSLine{{StockID: serialStock.ID, Quantity: 1}}})
	serialTransfer = act(serialTransfer, "reserve", model.WMSAction{}, 200)
	serialTransfer = act(serialTransfer, "ship", model.WMSAction{}, 200)
	phantomCount := createDoc(model.WMSDocument{Kind: "count", FromWarehouseID: whA, Reason: "Повторная проверка пустой ячейки", Lines: []model.WMSLine{{StockID: serialStock.ID, Quantity: 1}}})
	act(phantomCount, "post", model.WMSAction{}, 409)
	serialReceipt.ID = 0
	serialReceipt = createDoc(serialReceipt)
	act(serialReceipt, "post", model.WMSAction{}, 409)
	serialTransfer = act(serialTransfer, "receive", model.WMSAction{Receipts: []model.ReceiptLine{{LineID: serialTransfer.Lines[0].ID, CellID: dest, Quantity: 1, Condition: "good"}}}, 200)
	if total(serialProduct.ID) != 1 {
		t.Fatal("serial duplicated")
	}
	// Two competing reservations for one serial unit: exactly one can succeed.
	bs := stock(dest, serialProduct.ID, "good")
	first := createDoc(model.WMSDocument{Kind: "shipment", FromWarehouseID: whB, PartnerID: pvzB, Lines: []model.WMSLine{{StockID: bs.ID, Quantity: 1}}})
	second := first
	second.ID = 0
	second = createDoc(second)
	statuses := make(chan int, 2)
	var wg sync.WaitGroup
	for _, d := range []model.WMSDocument{first, second} {
		wg.Add(1)
		go func(d model.WMSDocument) {
			defer wg.Done()
			w := call("POST", fmt.Sprintf("/wms/documents/%d/reserve", d.ID), model.WMSAction{Version: d.Version, RequestKey: fmt.Sprintf("parallel-%d", d.ID)})
			statuses <- w.Code
		}(d)
	}
	wg.Wait()
	close(statuses)
	success, conflict := 0, 0
	for status := range statuses {
		if status == 200 {
			success++
		} else if status == 409 || status == 422 {
			conflict++
		} else {
			t.Errorf("unexpected reservation status %d", status)
		}
	}
	if success != 1 || conflict != 1 || stock(dest, serialProduct.ID, "good").Reserved != 1 {
		t.Fatal("reservation concurrency invariant")
	}
	// Expired stock is accepted only into quarantine and cannot be released as good.
	perishable := newProduct("Товар со сроком годности", false, 5)
	today := time.Now().UTC()
	past := today.AddDate(0, 0, -3).Format("2006-01-02")
	expiry := today.AddDate(0, 0, -1).Format("2006-01-02")
	expiredDoc := createDoc(model.WMSDocument{Kind: "receipt", OwnerID: seller, ToWarehouseID: whA, PartnerID: supplier, Lines: []model.WMSLine{{ItemID: perishable.ID, Quantity: 2, ToCellID: receiving, Condition: "good", LotNumber: "EXPIRED", ManufacturedOn: past, ExpiresOn: expiry}}})
	act(expiredDoc, "post", model.WMSAction{}, 409)
	expiredDoc.Lines[0].Condition = "quarantine"
	expiredDoc.Lines[0].ToCellID = quarantine
	decode(request("PUT", fmt.Sprintf("/wms/documents/%d", expiredDoc.ID), expiredDoc, 200), &edit)
	act(edit.Document, "post", model.WMSAction{}, 200)
	es := stock(quarantine, perishable.ID, "quarantine")
	release := createDoc(model.WMSDocument{Kind: "inspection", FromWarehouseID: whA, Reason: "Проверка срока годности", Lines: []model.WMSLine{{StockID: es.ID, Quantity: 1, ToCellID: storage, Condition: "good"}}})
	act(release, "post", model.WMSAction{}, 409)
	back := createDoc(model.WMSDocument{Kind: "supplier_return", FromWarehouseID: whA, PartnerID: supplier, Reason: "Возврат просроченной партии", Lines: []model.WMSLine{{StockID: es.ID, Quantity: 2}}})
	back = act(back, "reserve", model.WMSAction{}, 200)
	back = act(back, "ship", model.WMSAction{}, 200)
	act(back, "deliver", model.WMSAction{}, 200)
	if total(perishable.ID) != 0 {
		t.Fatal("supplier return wrong")
	}
	// Temperature guarantees must fit the product range, not merely overlap it.
	cold := newProduct("Замороженный товар", false, 0)
	low, high := -18.0, -15.0
	cold.Details.StorageZone = "frozen"
	cold.Details.TemperatureMin = &low
	cold.Details.TemperatureMax = &high
	request("PUT", fmt.Sprintf("/items/%d", cold.ID), cold, 200)
	zoneLow, zoneHigh := -20.0, -10.0
	frozenZone := model.Zone{WarehouseID: whA, Code: "FREEZER", Name: "Морозильник", Purpose: "storage", Climate: "frozen", TemperatureMin: &zoneLow, TemperatureMax: &zoneHigh, Categories: []string{}, Active: true}
	frozenID := config("zones", frozenZone)
	frozenCell := config("cells", cellModel(frozenID, "F-01", 100))
	coldReceipt := incoming(cold.ID, 1, frozenCell)
	act(coldReceipt, "post", model.WMSAction{}, 409)
	zoneLow, zoneHigh = -18, -16
	request("PUT", fmt.Sprintf("/wms/configuration/zones/%d", frozenID), frozenZone, 200)
	act(coldReceipt, "post", model.WMSAction{}, 200)
	// Audit snapshots must never recursively embed prior audit events.
	var recursive int
	if e = scoped.QueryRow(`SELECT count(*) FROM wms_events WHERE action IN ('created','edited') AND jsonb_array_length(COALESCE(NULLIF(detail->'events','null'::jsonb),'[]'::jsonb))>0`).Scan(&recursive); e != nil || recursive != 0 {
		t.Fatal("recursive document audit", e)
	}
	// Every physical balance has a complete ledger; aggregate catalog quantities agree.
	var mismatches int
	if e = scoped.QueryRow(`SELECT count(*) FROM wms_stock s WHERE quantity<>(SELECT COALESCE(sum(delta),0) FROM wms_ledger WHERE stock_id=s.id)`).Scan(&mismatches); e != nil || mismatches != 0 {
		t.Fatal("ledger mismatch", mismatches, e)
	}
	if e = scoped.QueryRow(`SELECT count(*) FROM wms_stock s WHERE reserved<>(SELECT COALESCE(sum(l.quantity),0) FROM wms_document_lines l JOIN wms_documents d ON d.id=l.document_id WHERE l.stock_id=s.id AND d.status='reserved')`).Scan(&mismatches); e != nil || mismatches != 0 {
		t.Fatal("reservation mismatch", mismatches, e)
	}
	request("GET", "/wms/summary", nil, 200)
	request("GET", "/wms/structure", nil, 200)
	request("GET", fmt.Sprintf("/wms/stock/%d/history", rs.ID), nil, 200)

	t.Run("shared docks preserve storage conditions", func(t *testing.T) {
		recvZone := zone(whA, "DOCK-IN", "receiving", "dry")
		shipZone := zone(whA, "DOCK-OUT", "shipping", "dry")
		for n, climate := range []string{"dry", "chilled", "frozen", "chemicals"} {
			item := newProduct("Dock test "+climate, false, 0)
			item.Details.StorageZone = climate
			var lo, hi float64
			if climate == "chilled" {
				lo, hi = 2, 4
				item.Details.TemperatureMin = &lo
				item.Details.TemperatureMax = &hi
			}
			if climate == "frozen" {
				lo, hi = -22, -18
				item.Details.TemperatureMin = &lo
				item.Details.TemperatureMax = &hi
			}
			request("PUT", fmt.Sprintf("/items/%d", item.ID), item, 200)
			recCell := cellModel(recvZone, "IN-"+climate, 100)
			recCell.Rack = n + 1
			recCell.Climate = climate
			recCell.TemperatureMin = item.Details.TemperatureMin
			recCell.TemperatureMax = item.Details.TemperatureMax
			in := config("cells", recCell)
			outCell := recCell
			outCell.ZoneID = shipZone
			outCell.Code = "OUT-" + climate
			out := config("cells", outCell)
			stZone := config("zones", model.Zone{WarehouseID: whA, Code: "STORE-" + climate, Name: climate, Purpose: "storage", Climate: climate, Active: true, TemperatureMin: item.Details.TemperatureMin, TemperatureMax: item.Details.TemperatureMax})
			st := config("cells", cellModel(stZone, "STORE", 100))
			if climate != "dry" {
				bad := incoming(item.ID, 4, receiving)
				act(bad, "post", model.WMSAction{}, 409)
				if total(item.ID) != 0 {
					t.Fatal("incompatible receipt changed stock")
				}
			}
			rec := incoming(item.ID, 4, in)
			act(rec, "post", model.WMSAction{}, 200)
			changed := recCell
			changed.Climate = "dry"
			changed.TemperatureMin = nil
			changed.TemperatureMax = nil
			if climate != "dry" {
				request("PUT", fmt.Sprintf("/wms/configuration/cells/%d", in), changed, 409)
			}
			src := stock(in, item.ID, "good")
			move := createDoc(model.WMSDocument{Kind: "move", FromWarehouseID: whA, Lines: []model.WMSLine{{StockID: src.ID, Quantity: 4, ToCellID: st}}})
			act(move, "post", model.WMSAction{}, 200)
			src = stock(st, item.ID, "good")
			move = createDoc(model.WMSDocument{Kind: "move", FromWarehouseID: whA, Lines: []model.WMSLine{{StockID: src.ID, Quantity: 3, ToCellID: out}}})
			act(move, "post", model.WMSAction{}, 200)
			src = stock(out, item.ID, "good")
			dispatch := createDoc(model.WMSDocument{Kind: "shipment", FromWarehouseID: whA, PartnerID: pvz, Lines: []model.WMSLine{{StockID: src.ID, Quantity: 3}}})
			dispatch = act(dispatch, "reserve", model.WMSAction{}, 200)
			dispatch = act(dispatch, "ship", model.WMSAction{}, 200)
			act(dispatch, "deliver", model.WMSAction{}, 200)
			if total(item.ID) != 1 || stock(st, item.ID, "good").Quantity != 1 || stock(out, item.ID, "good").Quantity != 0 || stock(in, item.ID, "good").Quantity != 0 {
				t.Fatal("dock flow inventory mismatch", climate)
			}
		}
		invalid := cellModel(recvZone, "INVALID", 100)
		invalid.Rack = 50
		invalid.Climate = "frozen"
		request("POST", "/wms/configuration/cells", invalid, 422)
	})
	t.Run("assigned movement tasks", func(t *testing.T) {
		for _, u := range []struct {
			name, role string
			active     bool
		}{{"runner", "manager", true}, {"stranger", "manager", true}, {"inactive", "manager", false}, {"reader", "viewer", true}} {
			if _, err := scoped.Exec(`INSERT INTO users(username,name,role,active,password_hash,must_change_password) SELECT $1,$1,$2,$3,password_hash,false FROM users WHERE username='admin'`, u.name, u.role, u.active); err != nil {
				t.Fatal(err)
			}
		}
		var workers struct {
			Workers []map[string]string `json:"workers"`
		}
		decode(request("GET", "/wms/workers", nil, 200), &workers)
		for _, u := range workers.Workers {
			if u["username"] == "inactive" || u["username"] == "reader" {
				t.Fatal("invalid worker exposed")
			}
		}
		item := newProduct("Товар для задач", false, 0)
		rec := incoming(item.ID, 6, receiving)
		act(rec, "post", model.WMSAction{}, 200)
		src := stock(receiving, item.ID, "good")
		makeTask := func(qty, cell int) model.WMSDocument {
			return createDoc(model.WMSDocument{Kind: "move", FromWarehouseID: whA, Lines: []model.WMSLine{{StockID: src.ID, Quantity: qty, ToCellID: cell}}})
		}
		bad := makeTask(3, tiny)
		act(bad, "assign", model.WMSAction{AssignedTo: "runner"}, 409)
		bad = makeTask(1, chemical)
		act(bad, "assign", model.WMSAction{AssignedTo: "runner"}, 409)
		if stock(receiving, item.ID, "good").Reserved != 0 {
			t.Fatal("failed assignment reserved stock")
		}
		task := makeTask(3, storage)
		act(task, "assign", model.WMSAction{AssignedTo: "inactive"}, 422)
		act(task, "assign", model.WMSAction{AssignedTo: "reader"}, 422)
		version := task.Version
		task = act(task, "assign", model.WMSAction{AssignedTo: "runner", RequestKey: "task-assignment-retry"}, 200)
		if task.Status != "assigned" || task.AssignedTo != "runner" || stock(receiving, item.ID, "good").Reserved != 3 || stock(receiving, item.ID, "good").Quantity != 6 {
			t.Fatal("assignment must only reserve")
		}
		var taskList model.DocumentList
		decode(request("GET", "/wms/documents?tasks=true&assigned_to=runner&status=assigned", nil, 200), &taskList)
		if taskList.Total != 1 || taskList.Documents[0].ID != task.ID {
			t.Fatal("assigned task filter failed")
		}
		decode(request("GET", "/wms/documents?tasks=true&assigned_to=stranger", nil, 200), &taskList)
		if taskList.Total != 0 {
			t.Fatal("task filter leaked unrelated tasks")
		}
		_, err := svc.WMS.Act(context.Background(), task.ID, "assign", model.WMSAction{Version: version, AssignedTo: "runner", RequestKey: "task-assignment-retry"}, "admin", "admin")
		if err != nil {
			t.Fatal(err)
		}
		if stock(receiving, item.ID, "good").Reserved != 3 {
			t.Fatal("assignment retry doubled reservation")
		}
		for _, action := range []string{"complete", "reject"} {
			if _, err := svc.WMS.Act(context.Background(), task.ID, action, model.WMSAction{Version: task.Version, RequestKey: "unauthorized-task", Reason: "Не моя задача"}, "stranger", "manager"); err == nil {
				t.Fatal("another worker executed task")
			}
		}
		act(task, "post", model.WMSAction{}, 409)
		act(task, "cancel", model.WMSAction{}, 409)
		act(task, "reject", model.WMSAction{}, 422)
		done, err := svc.WMS.Act(context.Background(), task.ID, "reject", model.WMSAction{Version: task.Version, RequestKey: "task-rejection", Reason: "Проход перекрыт"}, "runner", "manager")
		if err != nil {
			t.Fatal(err)
		}
		if done.Status != "rejected" || stock(receiving, item.ID, "good").Reserved != 0 || stock(receiving, item.ID, "good").Quantity != 6 {
			t.Fatal("rejection changed physical stock")
		}
		task = act(makeTask(3, storage), "assign", model.WMSAction{AssignedTo: "runner"}, 200)
		if _, err := scoped.Exec(`UPDATE wms_cells SET blocked=true WHERE id=$1`, storage); err != nil {
			t.Fatal(err)
		}
		act(task, "complete", model.WMSAction{}, 409)
		if stock(receiving, item.ID, "good").Reserved != 3 {
			t.Fatal("failed completion lost reservation")
		}
		if _, err := scoped.Exec(`UPDATE wms_cells SET blocked=false WHERE id=$1`, storage); err != nil {
			t.Fatal(err)
		}
		a := model.WMSAction{Version: task.Version, RequestKey: "task-completion"}
		done, err = svc.WMS.Act(context.Background(), task.ID, "complete", a, "runner", "manager")
		if err != nil {
			t.Fatal(err)
		}
		if done.Status != "completed" || stock(receiving, item.ID, "good").Quantity != 3 || stock(receiving, item.ID, "good").Reserved != 0 || stock(storage, item.ID, "good").Quantity != 3 || total(item.ID) != 6 {
			t.Fatal("task movement stock mismatch")
		}
		if _, err = svc.WMS.Act(context.Background(), task.ID, "complete", a, "runner", "manager"); err != nil {
			t.Fatal(err)
		}
		if stock(storage, item.ID, "good").Quantity != 3 {
			t.Fatal("completion retry duplicated stock")
		}
		act(done, "complete", model.WMSAction{}, 409)
	})
	t.Run("independent seller stock", func(t *testing.T) {
		second := config("partners", model.Partner{Facility: model.Facility{Code: "SELL2", Name: "Другой продавец", Active: true}, Kind: "seller"})
		item := newProduct("Товар двух владельцев", false, 0)
		for _, owner := range []int{seller, second} {
			doc := createDoc(model.WMSDocument{Kind: "receipt", OwnerID: owner, ToWarehouseID: whA, PartnerID: supplier, Lines: []model.WMSLine{{ItemID: item.ID, Quantity: 1, ToCellID: receiving, Condition: "good", LotNumber: "SAME-BATCH"}}})
			act(doc, "post", model.WMSAction{}, 200)
		}
		var all model.StockList
		decode(request("GET", fmt.Sprintf("/wms/stock?item_id=%d", item.ID), nil, 200), &all)
		if len(all.Stock) != 2 || all.Stock[0].LotID == all.Stock[1].LotID || all.Stock[0].OwnerID == all.Stock[1].OwnerID {
			t.Fatalf("owners merged: %+v", all.Stock)
		}
		var one model.StockList
		decode(request("GET", fmt.Sprintf("/wms/stock?item_id=%d&owner_id=%d", item.ID, second), nil, 200), &one)
		if len(one.Stock) != 1 || one.Stock[0].OwnerID != second {
			t.Fatal("owner filter failed")
		}
		request("POST", "/wms/documents", model.WMSDocument{Kind: "receipt", ToWarehouseID: whA, PartnerID: supplier, Lines: []model.WMSLine{{ItemID: item.ID, Quantity: 1, ToCellID: receiving, Condition: "good"}}}, 422)
	})

	t.Run("delete unused warehouse only", func(t *testing.T) {
		empty := config("warehouses", model.Facility{Code: "DELETE", Name: "Пустой склад", City: "Москва", Active: true})
		z := zone(empty, "DELETE", "storage", "dry")
		config("cells", model.Cell{ZoneID: z, Code: "DELETE-CELL", Rack: 1, Tier: 1, Position: 1, LengthMM: 1000, WidthMM: 1000, HeightMM: 1000, MaxWeightG: 30000, MaxUnits: 20})
		request("DELETE", fmt.Sprintf("/wms/warehouses/%d", empty), nil, 200)
		var count int
		if err := scoped.QueryRow(`SELECT count(*) FROM wms_zones WHERE warehouse_id=$1`, empty).Scan(&count); err != nil || count != 0 {
			t.Fatal("warehouse structure remains", err)
		}
		request("DELETE", fmt.Sprintf("/wms/warehouses/%d", empty), nil, 404)
		request("DELETE", fmt.Sprintf("/wms/warehouses/%d", whA), nil, 409)
		if err := scoped.QueryRow(`SELECT count(*) FROM wms_warehouses WHERE id=$1`, whA).Scan(&count); err != nil || count != 1 {
			t.Fatal("used warehouse removed", err)
		}
	})

	if _, e = scoped.Exec(`UPDATE users SET role='viewer' WHERE username='admin'`); e != nil {
		t.Fatal(e)
	}
	request("GET", "/wms/stock", nil, 200)
	request("GET", "/wms/documents", nil, 200)
	request("POST", "/wms/documents", model.WMSDocument{}, 403)
	request("DELETE", fmt.Sprintf("/wms/warehouses/%d", whA), nil, 403)
	act(first, "reserve", model.WMSAction{}, 403)
}
