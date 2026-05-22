package main

import (
	"context"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"time"

	pb "sandbox-runtime-service/api"
	"sandbox-runtime-service/internal/config"
	"sandbox-runtime-service/internal/controller"
	"sandbox-runtime-service/internal/service"

	"github.com/grpc-ecosystem/grpc-gateway/v2/runtime"
	"golang.org/x/net/http2"
	"golang.org/x/net/http2/h2c"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

func main() {
	// Load configuration
	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("Failed to load config: %v", err)
	}

	// Initialize services
	resMgr, err := service.NewResourceManager(cfg.ResourceQuota)
	if err != nil {
		log.Fatalf("Failed to initialize resource manager: %v", err)
	}
	defer resMgr.Close()

	secMgr, err := service.NewSecurityManager(cfg.SecurityPolicies)
	if err != nil {
		log.Fatalf("Failed to initialize security manager: %v", err)
	}
	defer secMgr.Close()

	dockerSandbox, err := service.NewDockerSandbox(cfg.Docker, resMgr, secMgr)
	if err != nil {
		log.Fatalf("Failed to initialize Docker sandbox: %v", err)
	}
	defer dockerSandbox.Close()

	wasmSandbox, err := service.NewWASMSandbox(cfg.WASM, resMgr, secMgr)
	if err != nil {
		log.Fatalf("Failed to initialize WASM sandbox: %v", err)
	}
	defer wasmSandbox.Close()

	exploitMonitor := service.NewExploitMonitor(cfg.ExploitPrevention)
	defer exploitMonitor.Close()

	// Initialize controller
	ctrl := controller.NewController(dockerSandbox, wasmSandbox, exploitMonitor, resMgr, secMgr)

	// Set up gRPC server
	grpcListener, err := net.Listen("tcp", fmt.Sprintf(":%d", cfg.GRPCPort))
	if err != nil {
		log.Fatalf("Failed to listen on gRPC port: %v", err)
	}
	defer grpcListener.Close()

	grpcServer := grpc.NewServer()
	pb.RegisterSandboxServiceServer(grpcServer, ctrl)

	// Set up HTTP/REST gateway
	mux := runtime.NewServeMux()
	ctx := context.Background()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	// Register gRPC service handlers
	opts := []grpc.DialOption{grpc.WithTransportCredentials(insecure.NewCredentials())}
	if err := pb.RegisterSandboxServiceHandlerFromEndpoint(ctx, mux, fmt.Sprintf(":%d", cfg.GRPCPort), opts); err != nil {
		log.Fatalf("Failed to register gateway: %v", err)
	}

	// Set up HTTP server with h2c to support both gRPC and REST
	httpMux := http.NewServeMux()
	httpMux.Handle("/", mux)
	httpMux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		w.Write([]byte(`{"status":"ok"}`))
	})

	http2Server := &http2.Server{}
	httpServer := &http.Server{
		Addr:    fmt.Sprintf(":%d", cfg.HTTPPort),
		Handler: h2c.NewHandler(httpMux, http2Server),
	}

	// Start servers
	go func() {
		log.Printf("Starting gRPC server on :%d", cfg.GRPCPort)
		if err := grpcServer.Serve(grpcListener); err != nil {
			log.Fatalf("gRPC server failed: %v", err)
		}
	}()

	go func() {
		log.Printf("Starting HTTP/REST server on :%d", cfg.HTTPPort)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("HTTP server failed: %v", err)
		}
	}()

	// Wait for interrupt signal to gracefully shutdown
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, os.Interrupt)
	<-quit
	log.Println("Shutting down server...")

	// Graceful shutdown
	grpcServer.GracefulStop()

	ctxShutdown, cancelShutdown := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancelShutdown()
	if err := httpServer.Shutdown(ctxShutdown); err != nil {
		log.Fatalf("HTTP server shutdown failed: %v", err)
	}

	log.Println("Server exited properly")
}