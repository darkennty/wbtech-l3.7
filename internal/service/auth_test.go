package service

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"WBTech_L3.7/internal/model"
	"WBTech_L3.7/internal/repository"
	"golang.org/x/crypto/bcrypt"
)

type authStub struct {
	repository.Auth
	user      model.User
	err       error
	tokenHash string
}

func (r *authStub) UserByUsername(_ context.Context, username string) (model.User, error) {
	if username != r.user.Username {
		return model.User{}, sql.ErrNoRows
	}
	return r.user, r.err
}
func (r *authStub) CreateSession(_ context.Context, _ int, _ string, hash string, _ time.Time) error {
	r.tokenHash = hash
	return nil
}
func TestLoginDoesNotTrustRoleAndRejectsInactive(t *testing.T) {
	hash, _ := bcrypt.GenerateFromPassword([]byte("test-password-123"), bcrypt.MinCost)
	r := &authStub{user: model.User{ID: 1, Username: "worker", Role: "viewer", Active: true, PasswordHash: string(hash)}}
	s := NewAuthService(r)
	u, token, err := s.Login(context.Background(), " WORKER ", "test-password-123")
	if err != nil || u.Role != "viewer" || len(token) != 64 || r.tokenHash != TokenHash(token) || r.tokenHash == token {
		t.Fatalf("bad session: role=%s error=%v", u.Role, err)
	}
	for _, tc := range []struct {
		name, password string
		active         bool
		want           error
	}{{"worker", "wrong", true, ErrInvalidCredentials}, {"unknown", "test-password-123", true, ErrInvalidCredentials}, {"worker", "test-password-123", false, ErrAccountBlocked}} {
		r.user.Active = tc.active
		_, _, err = s.Login(context.Background(), tc.name, tc.password)
		if !errors.Is(err, tc.want) {
			t.Errorf("want generic credentials error, got %v", err)
		}
	}
}
func TestUserValidation(t *testing.T) {
	active := true
	for _, tc := range []struct {
		name   string
		in     model.UserInput
		create bool
		field  string
	}{
		{"short password", model.UserInput{Username: "user", Name: "Имя", Role: "viewer", Password: "short"}, true, "password"},
		{"invalid role", model.UserInput{Username: "user", Name: "Имя", Role: "root", Password: "long-password"}, true, "role"},
		{"invalid username", model.UserInput{Username: "a'b", Name: "Имя", Role: "viewer", Password: "long-password"}, true, "username"},
		{"no active", model.UserInput{Name: "Имя", Role: "viewer"}, false, "active"},
		{"empty name", model.UserInput{Name: "  ", Role: "viewer", Active: &active}, false, "name"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := validateUser(&tc.in, tc.create)
			var v *ValidationError
			if !errors.As(err, &v) || v.Fields[tc.field] == "" {
				t.Fatalf("missing field %s: %v", tc.field, err)
			}
		})
	}
	in := model.UserInput{Username: " USER ", Name: " Имя ", Role: "viewer", Password: "valid-passphrase"}
	if err := validateUser(&in, true); err != nil || in.Username != "user" || in.Name != "Имя" {
		t.Fatal("normalization failed", err)
	}
}
