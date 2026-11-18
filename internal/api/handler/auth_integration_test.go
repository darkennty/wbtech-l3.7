package handler

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"WBTech_L3.7/internal/model"
	"WBTech_L3.7/internal/repository"
	"WBTech_L3.7/internal/service"
	"github.com/gin-gonic/gin"
	_ "github.com/lib/pq"
	"github.com/wb-go/wbf/dbpg"
	"github.com/wb-go/wbf/zlog"
)

// Only runs against an explicitly supplied test database. Every run owns a separate schema.
func TestAuthIntegration(t *testing.T) {
	dsn := os.Getenv("WAREHOUSE_TEST_DSN")
	if dsn == "" {
		t.Skip("set WAREHOUSE_TEST_DSN for PostgreSQL integration tests")
	}
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	schema := fmt.Sprintf("auth_test_%d", os.Getpid())
	if _, err = db.Exec(`CREATE SCHEMA ` + schema); err != nil {
		t.Fatal(err)
	}
	defer db.Exec(`DROP SCHEMA ` + schema + ` CASCADE`)
	scoped, err := sql.Open("postgres", dsn+"&search_path="+schema)
	if err != nil {
		t.Fatal(err)
	}
	defer scoped.Close()
	for _, name := range []string{"20260331173120_init.up.sql", "20261116000100_auth.up.sql", "20261116000200_product_cards.up.sql", "20261117000100_product_catalog.up.sql", "20261117000200_wms.up.sql", "20261118000100_move_tasks.up.sql", "20261118000200_cell_conditions.up.sql"} {
		b, err := os.ReadFile(filepath.Join("../../../migrations", name))
		if err != nil {
			t.Fatal(err)
		}
		if _, err = scoped.Exec(string(b)); err != nil {
			t.Fatal(err)
		}
	}
	zlog.InitConsole()
	repo := repository.NewRepository(&dbpg.DB{Master: scoped}, zlog.Logger)
	svc := service.NewService(repo)
	if err = svc.Auth.Bootstrap(context.Background(), "admin", "initial-password-123"); err != nil {
		t.Fatal(err)
	}
	// Running bootstrap twice must not replace the existing account's password.
	if err = svc.Auth.Bootstrap(context.Background(), "admin", "ignored-password-123"); err != nil {
		t.Fatal(err)
	}
	gin.SetMode(gin.TestMode)
	h := NewHandler(svc, zlog.Logger)
	router := h.InitRoutes()
	request := func(method, path string, payload any, cookie *http.Cookie, want int) *httptest.ResponseRecorder {
		t.Helper()
		body, _ := json.Marshal(payload)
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
		return w
	}
	login := func(name, password string) *http.Cookie {
		t.Helper()
		w := request("POST", "/login", map[string]string{"username": name, "password": password, "role": "admin"}, nil, 200)
		for _, c := range w.Result().Cookies() {
			if c.Name == sessionCookie {
				if !c.HttpOnly || c.SameSite != http.SameSiteStrictMode {
					t.Fatal("insecure cookie")
				}
				return c
			}
		}
		t.Fatal("no session cookie")
		return nil
	}
	decodeUser := func(w *httptest.ResponseRecorder) model.User {
		t.Helper()
		var envelope struct {
			Result struct {
				User model.User `json:"user"`
			} `json:"result"`
		}
		if err = json.Unmarshal(w.Body.Bytes(), &envelope); err != nil {
			t.Fatal(err)
		}
		return envelope.Result.User
	}
	request("GET", "/items", nil, nil, 401)
	request("POST", "/login", map[string]string{"username": "admin", "role": "admin"}, nil, 401)
	admin := login(" ADMIN ", "initial-password-123")
	request("GET", "/users", nil, admin, 403)
	request("POST", "/auth/password", map[string]string{"current_password": "initial-password-123", "new_password": "personal-password-123"}, admin, 200)
	request("GET", "/auth/me", nil, admin, 401)
	admin = login("admin", "personal-password-123")
	me := decodeUser(request("GET", "/auth/me", nil, admin, 200))
	if me.MustChangePassword || me.Role != "admin" {
		t.Fatal("wrong profile")
	}
	active := true
	worker := decodeUser(request("POST", "/users", model.UserInput{Username: "worker", Name: "Работник", Role: "viewer", Password: "temporary-password-123"}, admin, 201))
	request("POST", "/users", model.UserInput{Username: "WORKER", Name: "Повтор", Role: "viewer", Password: "temporary-password-123"}, admin, 409)
	viewer := login("worker", "temporary-password-123")
	request("POST", "/auth/password", map[string]string{"current_password": "temporary-password-123", "new_password": "worker-personal-123"}, viewer, 200)
	viewer = login("worker", "worker-personal-123")
	request("GET", "/users", nil, viewer, 403)
	request("POST", "/items", model.Item{Name: "Чай", Price: 10}, viewer, 403)
	request("GET", "/items", nil, viewer, 200)
	request("PATCH", fmt.Sprintf("/users/%d", me.ID), model.UserInput{Name: me.Name, Role: "viewer", Active: &active}, admin, 409)
	request("PATCH", fmt.Sprintf("/users/%d", worker.ID), model.UserInput{Name: worker.Name, Role: "manager", Active: &active}, admin, 200)
	request("GET", "/items", nil, viewer, 401)
	manager := login("worker", "worker-personal-123")
	request("POST", "/items", model.Item{Name: "Чай", Price: 10, Quantity: 0}, manager, 201)
	request("DELETE", "/items/1", nil, manager, 403)
	active = false
	request("PATCH", fmt.Sprintf("/users/%d", worker.ID), model.UserInput{Name: worker.Name, Role: "manager", Active: &active}, admin, 200)
	request("GET", "/items", nil, manager, 401)
	request("POST", "/login", map[string]string{"username": "worker", "password": "worker-personal-123"}, nil, 403)
	active = true
	request("PATCH", fmt.Sprintf("/users/%d", worker.ID), model.UserInput{Name: worker.Name, Role: "viewer", Active: &active, Password: "reset-password-123"}, admin, 200)
	// Verify reset and reactivation through the same authentication service.
	resetUser, resetToken, err := svc.Auth.Login(context.Background(), "worker", "reset-password-123")
	if err != nil || !resetUser.MustChangePassword {
		t.Fatal("password reset failed", err)
	}
	resetCookie := &http.Cookie{Name: sessionCookie, Value: resetToken}
	request("GET", "/items", nil, resetCookie, 403)
	if _, err = scoped.Exec(`UPDATE sessions SET expires_at=now()-interval '1 minute' WHERE token_hash=$1`, service.TokenHash(resetToken)); err != nil {
		t.Fatal(err)
	}
	request("GET", "/auth/me", nil, resetCookie, 401)
	if bytes.Contains(request("GET", "/users", nil, admin, 200).Body.Bytes(), []byte("password_hash")) {
		t.Fatal("password hash leaked")
	}
	request("POST", "/auth/logout", nil, admin, 200)
	request("GET", "/users", nil, admin, 401)
	var hash string
	if err = scoped.QueryRow(`SELECT password_hash FROM users WHERE id=$1`, worker.ID).Scan(&hash); err != nil || hash == "reset-password-123" {
		t.Fatal("password stored in plaintext", err)
	}
	var count int
	if err = scoped.QueryRow(`SELECT count(*) FROM access_log`).Scan(&count); err != nil || count < 7 {
		t.Fatal("audit missing", err)
	}
	// Concurrent administrators cannot remove the last administrator.
	admin2, err := repo.Auth.CreateUser(context.Background(), me.ID, model.User{Username: "admin2", Name: "Admin 2", Role: "admin", PasswordHash: hash})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = scoped.Exec(`UPDATE users SET must_change_password=false WHERE id=$1`, admin2.ID); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for _, pair := range [][2]int{{me.ID, admin2.ID}, {admin2.ID, me.ID}} {
		wg.Add(1)
		go func(pair [2]int) {
			defer wg.Done()
			_ = repo.Auth.UpdateAccess(context.Background(), pair[0], pair[1], "Admin", "viewer", true, "")
		}(pair)
	}
	wg.Wait()
	if err = scoped.QueryRow(`SELECT count(*) FROM users WHERE active AND role='admin'`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("last admin invariant: count=%d err=%v", count, err)
	}
}
