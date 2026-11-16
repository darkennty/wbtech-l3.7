package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"WBTech_L3.7/internal/model"
	"github.com/lib/pq"
)

var ErrUserExists = errors.New("user exists")
var ErrAccessDenied = errors.New("admin access revoked")
var ErrSelfAccess = errors.New("cannot change own access")
var ErrCredentialsChanged = errors.New("credentials changed")

type Auth interface {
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

type AuthRepository struct{ db *sql.DB }

func NewAuthRepository(db *sql.DB) *AuthRepository { return &AuthRepository{db: db} }

const userColumns = `id, username, name, role, active, password_hash, must_change_password, created_at`

type scanner interface{ Scan(...any) error }

func scanUser(row scanner) (u model.User, err error) {
	err = row.Scan(&u.ID, &u.Username, &u.Name, &u.Role, &u.Active, &u.PasswordHash, &u.MustChangePassword, &u.CreatedAt)
	return
}

func (r *AuthRepository) UserByUsername(ctx context.Context, username string) (model.User, error) {
	return scanUser(r.db.QueryRowContext(ctx, `SELECT `+userColumns+` FROM users WHERE username=$1`, username))
}

// Bootstrap is serialized across instances and never overwrites existing accounts.
func (r *AuthRepository) Bootstrap(ctx context.Context, u model.User) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, `LOCK TABLE users IN EXCLUSIVE MODE`); err != nil {
		return err
	}
	var count int
	if err = tx.QueryRowContext(ctx, `SELECT count(*) FROM users`).Scan(&count); err != nil {
		return err
	}
	if count != 0 {
		return tx.Commit()
	}
	var id int
	if err = tx.QueryRowContext(ctx, `INSERT INTO users(username,name,role,password_hash) VALUES($1,$2,'admin',$3) RETURNING id`, u.Username, u.Name, u.PasswordHash).Scan(&id); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO access_log(user_id,action) VALUES($1,'bootstrap')`, id); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *AuthRepository) Users(ctx context.Context) ([]model.User, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT `+userColumns+` FROM users ORDER BY created_at DESC, id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	users := []model.User{}
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		users = append(users, u)
	}
	return users, rows.Err()
}

func (r *AuthRepository) CreateUser(ctx context.Context, actor int, u model.User) (model.User, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return u, err
	}
	defer tx.Rollback()
	if err = lockAdmin(ctx, tx, actor); err != nil {
		return u, err
	}
	u, err = scanUser(tx.QueryRowContext(ctx, `INSERT INTO users(username,name,role,password_hash) VALUES($1,$2,$3,$4) RETURNING `+userColumns, u.Username, u.Name, u.Role, u.PasswordHash))
	if err != nil {
		var pe *pq.Error
		if errors.As(err, &pe) && pe.Code == "23505" {
			err = ErrUserExists
		}
		return u, err
	}
	details, _ := json.Marshal(map[string]any{"role": u.Role, "active": true})
	if _, err = tx.ExecContext(ctx, `INSERT INTO access_log(actor_id,user_id,action,details) VALUES($1,$2,'create',$3)`, actor, u.ID, string(details)); err != nil {
		return u, err
	}
	return u, tx.Commit()
}

func (r *AuthRepository) UpdateAccess(ctx context.Context, actor, id int, name, role string, active bool, hash string) error {
	// Every administrator retains their own access, so the last active admin cannot be removed.
	if actor == id {
		return ErrSelfAccess
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = lockAdmin(ctx, tx, actor); err != nil {
		return err
	}
	old, err := scanUser(tx.QueryRowContext(ctx, `SELECT `+userColumns+` FROM users WHERE id=$1 FOR UPDATE`, id))
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `UPDATE users SET name=$2,role=$3,active=$4,password_hash=CASE WHEN $5='' THEN password_hash ELSE $5 END,must_change_password=CASE WHEN $5='' THEN must_change_password ELSE true END WHERE id=$1`, id, name, role, active, hash); err != nil {
		return err
	}
	if hash != "" || old.Role != role || old.Active != active {
		if _, err = tx.ExecContext(ctx, `DELETE FROM sessions WHERE user_id=$1`, id); err != nil {
			return err
		}
	}
	details, _ := json.Marshal(map[string]any{"old_role": old.Role, "role": role, "old_active": old.Active, "active": active, "password_reset": hash != ""})
	if _, err = tx.ExecContext(ctx, `INSERT INTO access_log(actor_id,user_id,action,details) VALUES($1,$2,'update_access',$3)`, actor, id, string(details)); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *AuthRepository) ChangePassword(ctx context.Context, id int, oldHash, newHash string) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `UPDATE users SET password_hash=$3,must_change_password=false WHERE id=$1 AND password_hash=$2 AND active`, id, oldHash, newHash)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return ErrCredentialsChanged
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM sessions WHERE user_id=$1`, id); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO access_log(actor_id,user_id,action) VALUES($1,$1,'change_password')`, id); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *AuthRepository) CreateSession(ctx context.Context, id int, credentialHash, tokenHash string, expires time.Time) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// Lock against password resets and blocking while login is in progress.
	u, err := scanUser(tx.QueryRowContext(ctx, `SELECT `+userColumns+` FROM users WHERE id=$1 FOR UPDATE`, id))
	if err != nil {
		return err
	}
	if !u.Active || u.PasswordHash != credentialHash {
		return ErrCredentialsChanged
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM sessions WHERE expires_at<=now()`); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)`, tokenHash, id, expires); err != nil {
		return err
	}
	return tx.Commit()
}
func (r *AuthRepository) SessionUser(ctx context.Context, hash string) (model.User, error) {
	return scanUser(r.db.QueryRowContext(ctx, `SELECT `+userColumns+` FROM users WHERE active AND id=(SELECT user_id FROM sessions WHERE token_hash=$1 AND expires_at>now())`, hash))
}
func (r *AuthRepository) DeleteSession(ctx context.Context, hash string) error {
	_, err := r.db.ExecContext(ctx, `DELETE FROM sessions WHERE token_hash=$1`, hash)
	return err
}

// Serialize access changes, then verify the actor inside the same transaction.
// This also prevents two administrators from concurrently removing each other.
func lockAdmin(ctx context.Context, tx *sql.Tx, actor int) error {
	if _, err := tx.ExecContext(ctx, `LOCK TABLE users IN EXCLUSIVE MODE`); err != nil {
		return err
	}
	var allowed bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE id=$1 AND role='admin' AND active AND NOT must_change_password)`, actor).Scan(&allowed); err != nil {
		return err
	}
	if !allowed {
		return ErrAccessDenied
	}
	return nil
}
