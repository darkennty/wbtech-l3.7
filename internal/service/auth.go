package service

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/crypto/bcrypt"

	"wms_app/internal/model"
	"wms_app/internal/repository"
)

var ErrInvalidCredentials = errors.New("Неверный логин или пароль. Проверьте данные и попробуйте ещё раз.")
var ErrAccountBlocked = errors.New("Учётная запись заблокирована. Обратитесь к администратору.")
var ErrUnauthorized = errors.New("Сеанс завершён. Войдите снова.")

type ValidationError struct{ Fields map[string]string }

func (e *ValidationError) Error() string { return "Проверьте отмеченные поля." }

type authStore interface {
	Bootstrap(context.Context, model.User) error
	UserByUsername(context.Context, string) (model.User, error)
	Users(context.Context) ([]model.User, error)
	CreateUser(context.Context, int, model.User) (model.User, error)
	UpdateAccess(context.Context, int, int, string, string, bool, string) error
	ChangePassword(context.Context, int, string, string) error
	CreateSession(context.Context, int, string, string, time.Time) error
	SessionUser(context.Context, string) (model.User, error)
	DeleteSession(context.Context, string) error
}

type AuthService struct {
	repo      authStore
	dummyHash []byte
}

func NewAuthService(repo authStore) *AuthService {
	hash, _ := bcrypt.GenerateFromPassword([]byte("unused-password-for-timing"), bcrypt.DefaultCost)
	return &AuthService{repo: repo, dummyHash: hash}
}

var usernamePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{2,49}$`)

func NormalizeUsername(v string) string { return strings.ToLower(strings.TrimSpace(v)) }
func passwordError(v string) string {
	if utf8.RuneCountInString(v) < 12 || len(v) > 72 {
		return "Используйте от 12 символов до 72 байт (для кириллицы — до 36 букв)."
	}
	if strings.TrimSpace(v) == "" {
		return "Пароль не должен состоять только из пробелов."
	}
	return ""
}
func validateUser(in *model.UserInput, create bool) error {
	in.Username = NormalizeUsername(in.Username)
	in.Name = strings.TrimSpace(in.Name)
	f := map[string]string{}
	if create && !usernamePattern.MatchString(in.Username) {
		f["username"] = "От 3 до 50 символов: латинские буквы, цифры, точка, дефис или подчёркивание."
	}
	if in.Name == "" || utf8.RuneCountInString(in.Name) > 100 {
		f["name"] = "Введите имя сотрудника (до 100 символов)."
	}
	if in.Role != "admin" && in.Role != "manager" && in.Role != "viewer" {
		f["role"] = "Выберите роль из списка."
	}
	if create || in.Password != "" {
		if msg := passwordError(in.Password); msg != "" {
			f["password"] = msg
		}
	}
	if !create && in.Active == nil {
		f["active"] = "Укажите состояние доступа."
	}
	if len(f) > 0 {
		return &ValidationError{Fields: f}
	}
	return nil
}
func (s *AuthService) Bootstrap(ctx context.Context, username, password string) error {
	if username == "" && password == "" {
		return nil
	}
	in := model.UserInput{Username: username, Name: "Администратор", Role: "admin", Password: password}
	if err := validateUser(&in, true); err != nil {
		return err
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	return s.repo.Bootstrap(ctx, model.User{Username: in.Username, Name: in.Name, PasswordHash: string(hash)})
}
func TokenHash(token string) string {
	v := sha256.Sum256([]byte(token))
	return hex.EncodeToString(v[:])
}
func (s *AuthService) Login(ctx context.Context, username, password string) (model.User, string, error) {
	u, err := s.repo.UserByUsername(ctx, NormalizeUsername(username))
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return u, "", err
	}
	hash := s.dummyHash
	if err == nil {
		hash = []byte(u.PasswordHash)
	}
	valid := bcrypt.CompareHashAndPassword(hash, []byte(password)) == nil
	if err != nil || !valid {
		return model.User{}, "", ErrInvalidCredentials
	}
	if !u.Active {
		return model.User{}, "", ErrAccountBlocked
	}
	bytes := make([]byte, 32)
	if _, err = rand.Read(bytes); err != nil {
		return u, "", err
	}
	token := hex.EncodeToString(bytes)
	err = s.repo.CreateSession(ctx, u.ID, u.PasswordHash, TokenHash(token), time.Now().Add(8*time.Hour))
	if errors.Is(err, repository.ErrCredentialsChanged) {
		err = ErrInvalidCredentials
	}
	return u, token, err
}
func (s *AuthService) Authenticate(ctx context.Context, token string) (model.User, error) {
	if len(token) != 64 {
		return model.User{}, ErrUnauthorized
	}
	u, err := s.repo.SessionUser(ctx, TokenHash(token))
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrUnauthorized
	}
	return u, err
}
func (s *AuthService) Logout(ctx context.Context, token string) error {
	return s.repo.DeleteSession(ctx, TokenHash(token))
}
func (s *AuthService) Users(ctx context.Context) ([]model.User, error) { return s.repo.Users(ctx) }
func (s *AuthService) CreateUser(ctx context.Context, actor int, in model.UserInput) (model.User, error) {
	if err := validateUser(&in, true); err != nil {
		return model.User{}, err
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
	if err != nil {
		return model.User{}, err
	}
	return s.repo.CreateUser(ctx, actor, model.User{Username: in.Username, Name: in.Name, Role: in.Role, PasswordHash: string(hash)})
}
func (s *AuthService) UpdateUser(ctx context.Context, actor, id int, in model.UserInput) error {
	if err := validateUser(&in, false); err != nil {
		return err
	}
	hash := ""
	if in.Password != "" {
		v, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
		if err != nil {
			return err
		}
		hash = string(v)
	}
	return s.repo.UpdateAccess(ctx, actor, id, in.Name, in.Role, *in.Active, hash)
}
func (s *AuthService) ChangePassword(ctx context.Context, u model.User, current, next string) error {
	f := map[string]string{}
	if bcrypt.CompareHashAndPassword([]byte(u.PasswordHash), []byte(current)) != nil {
		f["current_password"] = "Текущий пароль неверен."
	}
	if msg := passwordError(next); msg != "" {
		f["new_password"] = msg
	}
	if current == next {
		f["new_password"] = "Новый пароль должен отличаться от текущего."
	}
	if len(f) > 0 {
		return &ValidationError{Fields: f}
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(next), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	return s.repo.ChangePassword(ctx, u.ID, u.PasswordHash, string(hash))
}
