package config

import (
	"fmt"

	"github.com/wb-go/wbf/config"
)

type Config struct {
	HTTPAddr    string
	DatabaseDSN string
}

func Load() Config {
	c := config.New()
	err := c.LoadEnvFiles(".env")
	if err != nil {
		return Config{}
	}
	c.EnableEnv("APP")

	c.SetDefault("http.addr", "8080")
	c.SetDefault("db.dsn", "postgres://postgres:postgres@localhost:5432/db_name?sslmode=disable")

	return Config{
		HTTPAddr:    c.GetString("http.addr"),
		DatabaseDSN: getDatabaseDSN(c),
	}
}

func getDatabaseDSN(c *config.Config) string {
	return fmt.Sprintf("postgres://%s:%s@%s:%s/%s?sslmode=%s",
		c.GetString("postgres.user"),
		c.GetString("postgres.pass"),
		c.GetString("postgres.host"),
		c.GetString("postgres.port"),
		c.GetString("postgres.db"),
		c.GetString("postgres.ssl.mode"))
}
