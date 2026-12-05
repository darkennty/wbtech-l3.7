package config

import (
	"net"
	"net/url"
	"os"
	"strconv"

	"github.com/joho/godotenv"
)

type Config struct {
	HTTPAddr, DatabaseDSN, AdminUsername, AdminPassword string
	CookieSecure                                        bool
}

func Load() Config {
	_ = godotenv.Load()
	dsn := url.URL{
		Scheme: "postgres",
		User:   url.UserPassword(os.Getenv("APP_POSTGRES_USER"), os.Getenv("APP_POSTGRES_PASS")),
		Host:   net.JoinHostPort(os.Getenv("APP_POSTGRES_HOST"), os.Getenv("APP_POSTGRES_PORT")),
		Path:   "/" + os.Getenv("APP_POSTGRES_DB"),
	}
	dsn.RawQuery = url.Values{"sslmode": {os.Getenv("APP_POSTGRES_SSL_MODE")}}.Encode()
	port := os.Getenv("APP_HTTP_ADDR")
	if port == "" {
		port = "8080"
	}
	secure, _ := strconv.ParseBool(os.Getenv("APP_COOKIE_SECURE"))
	return Config{HTTPAddr: port, DatabaseDSN: dsn.String(), AdminUsername: os.Getenv("APP_ADMIN_USERNAME"), AdminPassword: os.Getenv("APP_ADMIN_PASSWORD"), CookieSecure: secure}
}
