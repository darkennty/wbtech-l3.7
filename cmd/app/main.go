package main

import (
	"context"
	"log"
	"net/http"
	"os/signal"
	"syscall"
	"time"

	"wms_app/internal/api/handler"
	"wms_app/internal/config"
	"wms_app/internal/repository"
	"wms_app/internal/service"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	cfg := config.Load()
	db, err := repository.Open(ctx, cfg.DatabaseDSN)
	if err != nil {
		return err
	}
	defer db.Close()
	svc := service.New(repository.New(db))
	if err := svc.Auth.Bootstrap(ctx, cfg.AdminUsername, cfg.AdminPassword); err != nil {
		return err
	}

	srv := &http.Server{
		Addr:        ":" + cfg.HTTPAddr,
		Handler:     handler.NewRouter(svc, cfg.CookieSecure),
		ReadTimeout: 10 * time.Second, WriteTimeout: 10 * time.Second,
		MaxHeaderBytes: 1 << 28,
	}
	done := make(chan error, 1)
	go func() { done <- srv.ListenAndServe() }()
	log.Printf("listening on %s", srv.Addr)
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return srv.Shutdown(shutdown)
	}
}
