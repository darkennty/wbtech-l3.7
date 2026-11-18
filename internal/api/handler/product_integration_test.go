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
	"testing"
	"time"

	"WBTech_L3.7/internal/model"
	"WBTech_L3.7/internal/repository"
	"WBTech_L3.7/internal/service"
	"github.com/gin-gonic/gin"
	"github.com/wb-go/wbf/dbpg"
	"github.com/wb-go/wbf/zlog"
)

func TestProductIntegration(t *testing.T) {
	dsn := os.Getenv("WAREHOUSE_TEST_DSN")
	if dsn == "" {
		t.Skip("set WAREHOUSE_TEST_DSN for PostgreSQL integration tests")
	}
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	schema := fmt.Sprintf("product_test_%d", time.Now().UnixNano())
	if _, err = db.Exec(`CREATE SCHEMA ` + schema); err != nil {
		t.Fatal(err)
	}
	defer db.Exec(`DROP SCHEMA ` + schema + ` CASCADE`)
	scoped, err := sql.Open("postgres", dsn+"&search_path="+schema)
	if err != nil {
		t.Fatal(err)
	}
	defer scoped.Close()
	var photo bytes.Buffer
	if err = png.Encode(&photo, image.NewRGBA(image.Rect(0, 0, 3, 3))); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"20260331173120_init.up.sql", "20261116000100_auth.up.sql", "20261116000200_product_cards.up.sql", "20261117000100_product_catalog.up.sql", "20261117000200_wms.up.sql", "20261118000100_move_tasks.up.sql", "20261118000200_cell_conditions.up.sql"} {
		if name == "20261117000100_product_catalog.up.sql" {
			// Upgrade a real legacy card, including its image and stock.
			_, err = scoped.Exec(`INSERT INTO items(name,price,quantity,sku,image_data,image_mime) VALUES('Старый товар',100,5,'SKU-LEGACY',$1,'image/png')`, photo.Bytes())
			if err != nil {
				t.Fatal(err)
			}
		}
		b, e := os.ReadFile(filepath.Join("../../../migrations", name))
		if e != nil {
			t.Fatal(e)
		}
		if _, e = scoped.Exec(string(b)); e != nil {
			t.Fatalf("migration %s: %v", name, e)
		}
	}
	zlog.InitConsole()
	gin.SetMode(gin.TestMode)
	svc := service.NewService(repository.NewRepository(&dbpg.DB{Master: scoped}, zlog.Logger))
	if err = svc.Auth.Bootstrap(context.Background(), "admin", "catalog-password-123"); err != nil {
		t.Fatal(err)
	}
	if _, err = scoped.Exec(`UPDATE users SET must_change_password=false`); err != nil {
		t.Fatal(err)
	}
	_, token, err := svc.Auth.Login(context.Background(), "admin", "catalog-password-123")
	if err != nil {
		t.Fatal(err)
	}
	cookie := &http.Cookie{Name: sessionCookie, Value: token}
	router := NewHandler(svc, zlog.Logger).InitRoutes()
	request := func(method, path string, payload any, want int) []byte {
		t.Helper()
		body, e := json.Marshal(payload)
		if e != nil {
			t.Fatal(e)
		}
		req := httptest.NewRequest(method, "http://warehouse.test"+path, bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if cookie != nil {
			req.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s: got %d want %d: %s", method, path, w.Code, want, w.Body.String())
		}
		return w.Body.Bytes()
	}
	get := func(id int) model.Item {
		t.Helper()
		var res struct {
			Result struct {
				Item model.Item `json:"item"`
			} `json:"result"`
		}
		if e := json.Unmarshal(request("GET", fmt.Sprintf("/items/%d", id), nil, 200), &res); e != nil {
			t.Fatal(e)
		}
		return res.Result.Item
	}
	create := func(i model.Item) model.Item {
		t.Helper()
		var res struct {
			Result struct {
				ID int `json:"id"`
			} `json:"result"`
		}
		if e := json.Unmarshal(request("POST", "/items", i, 201), &res); e != nil {
			t.Fatal(e)
		}
		return get(res.Result.ID)
	}
	legacy := get(1)
	if legacy.Quantity != 5 || legacy.SKU != "SKU-LEGACY" || legacy.Status != "draft" || len(legacy.Images) != 1 {
		t.Fatalf("migration lost card data: %#v", legacy)
	}
	if !bytes.Equal(request("GET", legacy.Images[0].URL, nil, 200), photo.Bytes()) {
		t.Fatal("migration lost image")
	}
	input := model.Item{Name: "Футболка", Description: "Хлопковая футболка", Category: "clothing", Price: 1990, Quantity: 0, Barcode: "4006381333931", Images: []model.ProductImage{{Data: base64.StdEncoding.EncodeToString(photo.Bytes())}, {Data: base64.StdEncoding.EncodeToString(photo.Bytes())}}, Characteristics: map[string]string{"size": "M", "color": "Синий", "material": "Хлопок"}, Details: model.ProductDetails{Brand: "Тест", GroupCode: "MODEL-1", PackageLengthMM: 300, PackageWidthMM: 200, PackageHeightMM: 30, GrossWeightG: 300}}
	card := create(input)
	if _, err = scoped.Exec(`UPDATE items SET quantity=4 WHERE id=$1`, card.ID); err != nil {
		t.Fatal(err)
	}
	if card.SKU == "" || card.Version != 1 || len(card.Images) != 2 || card.Images[0].URL == "" {
		t.Fatalf("incomplete card: %#v", card)
	}
	request("POST", "/items", input, 409) // duplicate barcode
	input.Barcode = ""
	input.Images = nil
	second := create(input)
	if card.SKU == second.SKU {
		t.Fatal("SKU collision")
	}
	card.Status = "active"
	card.Quantity = 999 // Editing a card must not overwrite stock.
	card.Images[0], card.Images[1] = card.Images[1], card.Images[0]
	path := fmt.Sprintf("/items/%d", card.ID)
	request("PUT", path, card, 200)
	updated := get(card.ID)
	if updated.Quantity != 4 || updated.Version != 2 || updated.Images[0].ID != card.Images[0].ID || updated.Status != "active" {
		t.Fatalf("update invariants: %#v", updated)
	}
	request("PUT", path, card, 409) // stale version
	updated.Status = "archived"
	request("PUT", path, updated, 409)
	request("DELETE", path, nil, 409)
	updated.Status = "active"
	updated.Images = second.Images
	request("PUT", path, updated, 422) // active card cannot lose every photo
	foreign := second
	foreign.Name = "Should roll back"
	foreign.Images = []model.ProductImage{{ID: card.Images[0].ID}}
	request("PUT", fmt.Sprintf("/items/%d", second.ID), foreign, 409)
	if get(second.ID).Name == foreign.Name {
		t.Fatal("image validation did not roll back transaction")
	}
	updated = get(card.ID)
	removed := updated.Images[1].URL
	updated.Images = updated.Images[:1]
	request("PUT", path, updated, 200)
	request("GET", removed, nil, 404)
	// Search, pagination and filters use the full catalog, not only the current page.
	var list struct {
		Result model.ProductList `json:"result"`
	}
	if err = json.Unmarshal(request("GET", "/items?q=MODEL-1&status=active&limit=1&page=1", nil, 200), &list); err != nil {
		t.Fatal(err)
	}
	if list.Result.Total != 1 || len(list.Result.Items) != 1 || list.Result.Items[0].ID != card.ID {
		t.Fatalf("wrong search: %#v", list.Result)
	}
	if bytes.Contains(request("GET", "/items", nil, 200), []byte(base64.StdEncoding.EncodeToString(photo.Bytes()))) {
		t.Fatal("catalog embeds photo bytes")
	}
	logs := request("GET", fmt.Sprintf("/items/logs?item_id=%d", card.ID), nil, 200)
	if !bytes.Contains(logs, []byte("images")) || bytes.Contains(logs, []byte("image_data")) {
		t.Fatal("image audit invalid")
	}
	zero := create(model.Item{Name: "Архивируемый товар"})
	request("DELETE", fmt.Sprintf("/items/%d", zero.ID), nil, 200)
	if get(zero.ID).Status != "archived" {
		t.Fatal("archive deleted card")
	}
	// Existing images count towards the total upload limit too. Construct only the
	// stored size here; image decoding is covered separately by service tests.
	large := create(model.Item{Name: "Проверка размера галереи"})
	if _, err = scoped.Exec(`INSERT INTO product_images(id,item_id,position,mime,content)
 SELECT 'large-'||n,$1,n,'image/png',decode(repeat('00',5*1024*1024),'hex') FROM generate_series(1,4) n`, large.ID); err != nil {
		t.Fatal(err)
	}
	large = get(large.ID)
	large.Images = append(large.Images, model.ProductImage{Data: base64.StdEncoding.EncodeToString(photo.Bytes())})
	request("PUT", fmt.Sprintf("/items/%d", large.ID), large, 422)
	if len(get(large.ID).Images) != 4 || get(large.ID).Version != 1 {
		t.Fatal("gallery size failure changed the card")
	}
	// Viewer sees photos and complete cards but cannot change them.
	if _, err = scoped.Exec(`UPDATE users SET role='viewer' WHERE username='admin'`); err != nil {
		t.Fatal(err)
	}
	request("GET", path, nil, 200)
	request("GET", get(card.ID).Images[0].URL, nil, 200)
	request("PUT", path, get(card.ID), 403)
	request("GET", "/items/logs", nil, 403)
	cookie = nil
	request("GET", path, nil, 401)
	request("GET", legacy.Images[0].URL, nil, 401)
}
