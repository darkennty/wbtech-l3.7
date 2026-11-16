package app

import (
	"context"
	"errors"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"WBTech_L3.7/internal/api/handler"
	"WBTech_L3.7/internal/api/server"
	"WBTech_L3.7/internal/config"
	"WBTech_L3.7/internal/repository"
	"WBTech_L3.7/internal/service"
	"github.com/wb-go/wbf/zlog"
)

func Run() {
	os.Setenv("TZ", "UTC")

	zlog.InitConsole()
	logger := zlog.Logger
	cfg := config.Load()

	db, err := repository.NewPostgresDB(context.Background(), cfg.DatabaseDSN)
	if err != nil {
		logger.Fatal().Err(err).Msg("failed to init database")
	}
	defer db.Master.Close()
	for _, s := range db.Slaves {
		defer s.Close()
	}

	repo := repository.NewRepository(db, logger)

	svc := service.NewService(repo)
	if err := svc.Auth.Bootstrap(context.Background(), cfg.AdminUsername, cfg.AdminPassword); err != nil {
		logger.Fatal().Err(err).Msg("failed to bootstrap administrator; check migrations and APP_ADMIN credentials")
	}

	srv := new(server.Server)
	handlers := handler.NewHandler(svc, logger)
	handlers.CookieSecure = cfg.CookieSecure

	go func() {
		logger.Info().Str("addr", cfg.HTTPAddr).Msg("starting http server")
		if err = srv.Run(cfg.HTTPAddr, handlers.InitRoutes()); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Fatal().Err(err).Msg("http server error")
		}
	}()

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	<-ctx.Done()

	logger.Info().Msg("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if err = srv.Shutdown(shutdownCtx); err != nil {
		logger.Error().Err(err).Msg("http server shutdown error")
	}
}
