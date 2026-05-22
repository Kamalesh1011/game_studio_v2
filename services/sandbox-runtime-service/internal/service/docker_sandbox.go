package service

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"time"

	"github.com/docker/docker/api/types"
	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/mount"
	"github.com/docker/docker/client"
	"github.com/opencontainers/runtime-spec/specs-go"
	"sandbox-runtime-service/internal/config"
)

// DockerSandbox implements sandboxing using Docker containers.
type DockerSandbox struct {
	mu          sync.RWMutex
	client      *client.Client
	config      DockerConfig
	resMgr      *ResourceManager
	secMgr      *SecurityManager
	active      map[string]*dockerContainerInfo
}

// dockerContainerInfo tracks information about a running Docker sandbox.
type dockerContainerInfo struct {
	ID          string
	Image       string
	CreatedAt   time.Time
	LastAccess  time.Time
	Config      *container.Config
	HostConfig  *container.HostConfig
	SecurityProfile *SecurityProfile
	ResourceLimits *config.ResourceQuota
}

// DockerConfig holds Docker-specific configuration.
type DockerConfig struct {
	Endpoint string
	APIVersion string
	Timeout    time.Duration
}

// NewDockerSandbox creates a new DockerSandbox with the given configuration.
func NewDockerSandbox(cfg DockerConfig, resMgr *ResourceManager, secMgr *SecurityManager) (*DockerSandbox, error) {
	if cfg.Endpoint == "" {
		cfg.Endpoint = "unix:///var/run/docker.sock"
	}
	if cfg.APIVersion == "" {
		cfg.APIVersion = "1.41"
	}
	if cfg.Timeout == 0 {
		cfg.Timeout = 30 * time.Second
	}

	cli, err := client.NewClientWithOpts(client.FromEnv, client.WithAPIVersionNegotiation())
	if err != nil {
		return nil, fmt.Errorf("failed to create Docker client: %w", err)
	}

	// Test connection to Docker daemon
	if _, err := cli.Ping(context.Background()); err != nil {
		cli.Close()
		return nil, fmt.Errorf("failed to connect to Docker daemon: %w", err)
	}

	ds := &DockerSandbox{
		client:   cli,
		config:   cfg,
		resMgr:   resMgr,
		secMgr:   secMgr,
		active:   make(map[string]*dockerContainerInfo),
	}

	return ds, nil
}

// Close closes the Docker client and cleans up resources.
func (ds *DockerSandbox) Close() error {
	ds.mu.Lock()
	defer ds.mu.Unlock()

	// Stop and remove all active containers
	for id := range ds.active {
		if err := ds.StopContainer(id); err != nil {
			// Log but continue cleanup
			fmt.Printf("Warning: failed to stop container %s: %v\n", id, err)
		}
		if err := ds.RemoveContainer(id); err != nil {
			fmt.Printf("Warning: failed to remove container %s: %v\n", id, err)
		}
	}

	if ds.client != nil {
		ds.client.Close()
	}
	return nil
}

// CreateContainer creates a new Docker container with the specified configuration.
func (ds *DockerSandbox) CreateContainer(ctx context.Context, sandboxID, image string, limits *config.ResourceQuota, profile *SecurityProfile) (string, error) {
	ds.mu.Lock()
	defer ds.mu.Unlock()

	// Apply resource limits to cgroups v2
	if err := ds.resMgr.Apply(sandboxID, limits); err != nil {
		return "", fmt.Errorf("failed to apply resource limits: %w", err)
	}

	// Use default limits if none provided
	if limits == nil {
		limits = &config.ResourceQuota{
			CPU:     100, // 100 ms/sec
			Memory:  128 * 1024 * 1024, // 128 MB
			IO:      10 * 1024 * 1024, // 10 MB/sec
			MaxPIDs: 100,
		}
	}

	// Use default profile if none provided
	if profile == nil {
		var err error
		profile, err = ds.secMgr.GetProfile("default")
		if err != nil {
			return "", fmt.Errorf("failed to get default security profile: %w", err)
		}
	}

	// Prepare container configuration
	config := &container.Config{
		Image: image,
		// Set a restrictive default command
		Cmd: []string{"sleep", "infinity"},
		// Set environment variables
		Env: []string{
			"PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
		},
		// Security settings
		User: "nobody:nogroup", // Run as non-root user
	}

	// Prepare host configuration with security restrictions
	hostConfig := &container.HostConfig{
		// Resource limits
		CPUPeriod: 100000, // 100ms in microseconds
		CPUQuota:  int64(float64(limits.CPU) / 1000.0 * 100000), // Convert ms/sec to quota
		Memory:    limits.Memory,
		MemorySwap: limits.Memory, // Disable swap
		PidsLimit: limits.MaxPIDs,
		// Security options
		SecurityOpt: []string{
			"no-new-privileges:true",
		},
		// Capabilities
		CapDrop: toCapabilities(profile.Capabilities),
		// Network
		NetworkDisabled: !profile.Network,
		// Mount points - restrict to temp directories only by default
		Mounts: []mount.Mount{
			{
				Type:   mount.TypeBind,
				Source: "/tmp",
				Target: "/tmp",
				BindOptions: &mount.BindOptions{
					Propagation: "private",
				},
			},
			{
				Type:   mount.TypeBind,
				Source: "/var/tmp",
				Target: "/var/tmp",
				BindOptions: &mount.BindOptions{
					Propagation: "private",
				},
			},
		},
		// Read-only root filesystem
		ReadonlyRootfs: true,
		// Temporary filesystem for /tmp and /var/tmp
		Tmpfs: map[string]string{
			"/tmp":      "size=65536k", // 64MB
			"/var/tmp":  "size=65536k", // 64MB
		},
	}

	// Apply filesystem restrictions from security profile
	if len(profile.Filesystem) > 0 {
		// Clear default mounts and add only allowed ones
		hostConfig.Mounts = nil
		for _, path := range profile.Filesystem {
			hostConfig.Mounts = append(hostConfig.Mounts, mount.Mount{
				Type:   mount.TypeBind,
				Source: path,
				Target: path,
				BindOptions: &mount.BindOptions{
					Propagation: "private",
					// Read-only if not explicitly a temp directory
					Readonly: !strings.HasPrefix(path, "/tmp") && !strings.HasPrefix(path, "/var/tmp"),
				},
			})
		}
	}

	// Create the container
	resp, err := ds.client.ContainerCreate(ctx, config, hostConfig, nil, nil, sandboxID)
	if err != nil {
		return "", fmt.Errorf("failed to create container: %w", err)
	}

	// Start the container
	if err := ds.client.ContainerStart(ctx, resp.ID, types.ContainerStartOptions{}); err != nil {
		// Clean up the container if start fails
		ds.client.ContainerRemove(ctx, resp.ID, types.ContainerRemoveOptions{Force: true})
		return "", fmt.Errorf("failed to start container: %w", err)
	}

	// Track the active container
	ds.active[sandboxID] = &dockerContainerInfo{
		ID:           resp.ID,
		Image:        image,
		CreatedAt:    time.Now(),
		LastAccess:   time.Now(),
		Config:       config,
		HostConfig:   hostConfig,
		SecurityProfile: profile,
		ResourceLimits: limits,
	}

	return resp.ID, nil
}

// ExecuteCode executes code in the specified sandbox container.
func (ds *DockerSandbox) ExecuteCode(ctx context.Context, sandboxID, code, language string, input []byte, timeout time.Duration) ([]byte, error) {
	ds.mu.RLock()
	containerInfo, exists := ds.active[sandboxID]
	ds.mu.RUnlock()
	if !exists {
		return nil, fmt.Errorf("sandbox %s not found", sandboxID)
	}

	// Update access time
	ds.mu.Lock()
	containerInfo.LastAccess = time.Now()
	ds.mu.Unlock()

	// Prepare the command based on language
	var cmd []string
	switch language {
	case "javascript", "js":
		cmd = []string{"node", "-e", code}
	case "typescript", "ts":
		cmd = []string{"ts-node", "-e", code}
	case "wasm":
		// For WASM, we'd use a WASM runtime like wazero or wasmtime
		// This is a placeholder - actual implementation would be different
		cmd = []string{"wasmtime", "--dir", "/tmp:", code}
	default:
		return nil, fmt.Errorf("unsupported language: %s", language)
	}

	// Create exec configuration
	execConfig := types.ExecConfig{
		Cmd:          cmd,
		AttachStdin:  true,
		AttachStdout: true,
		AttachStderr: true,
		Tty:          false,
	}

	// Create the exec instance
	execIDResp, err := ds.client.ContainerExecCreate(ctx, containerInfo.ID, execConfig)
	if err != nil {
		return nil, fmt.Errorf("failed to create exec: %w", err)
	}

	// Attach to the exec instance
	hijackedResp, err := ds.client.ContainerExecAttach(ctx, execIDResp.ID, types.ExecStartOptions{})
	if err != nil {
		return nil, fmt.Errorf("failed to attach to exec: %w", err)
	}
	defer hijackedResp.Close()

	// If we have input, write it to stdin
	if len(input) > 0 {
		go func() {
			defer hijackedResp.Conn.Close()
			hijackedResp.Conn.Write(input)
		}()
	}

	// Wait for the exec to complete and collect output
	var outputBuf strings.Builder
	var errBuf strings.Builder
	doneCh := make(chan error)

	// Copy stdout and stderr
	go func() {
		stdout := io.MultiWriter(&outputBuf, os.Stdout)
		stderr := io.MultiWriter(&errBuf, os.Stderr)
		_, err1 := io.Copy(stdout, hijackedResp.Reader)
		_, err2 := io.Copy(stderr, hijackedResp.Reader)
		if err1 != nil {
			doneCh <- err1
			return
		}
		if err2 != nil {
			doneCh <- err2
			return
		}
		doneCh <- nil
	}()

	// Wait for completion or timeout
	select {
	case err := <-doneCh:
		if err != nil {
			return nil, fmt.Errorf("execution failed: %w", err)
		}
	case <-time.After(timeout):
		// Timeout occurred
		return nil, fmt.Errorf("execution timed out after %v", timeout)
	case <-ctx.Done():
		return nil, ctx.Err()
	}

	// Get the exit code
	inspect, err := ds.client.ContainerExecInspect(ctx, execIDResp.ID)
	if err != nil {
		return nil, fmt.Errorf("failed to inspect exec: %w", err)
	}
	if inspect.ExitCode != 0 {
		return nil, fmt.Errorf("execution failed with exit code %d: %s", inspect.ExitCode, errBuf.String())
	}

	return []byte(outputBuf.String()), nil
}

// StopContainer stops a running sandbox container.
func (ds *DockerSandbox) StopContainer(sandboxID string) error {
	ds.mu.RLock()
	containerInfo, exists := ds.active[sandboxID]
	if !exists {
		ds.mu.RUnlock()
		return fmt.Errorf("sandbox %s not found", sandboxID)
	}
	ds.mu.RUnlock()

	ctx := context.Background()
	if err := ds.client.ContainerStop(ctx, containerInfo.ID, container.StopOptions{}); err != nil {
		return fmt.Errorf("failed to stop container: %w", err)
	}

	return nil
}

// RemoveContainer removes a sandbox container and frees its resources.
func (ds *DockerSandbox) RemoveContainer(sandboxID string) error {
	ds.mu.Lock()
	containerInfo, exists := ds.active[sandboxID]
	if !exists {
		ds.mu.Unlock()
		return fmt.Errorf("sandbox %s not found", sandboxID)
	}
	delete(ds.active, sandboxID)
	ds.mu.Unlock()

	// Stop the container first if it's running
	if err := ds.StopContainer(sandboxID); err != nil {
		// Continue with removal even if stop fails
		fmt.Printf("Warning: failed to stop container before removal: %v\n", err)
	}

	ctx := context.Background()
	if err := ds.client.ContainerRemove(ctx, containerInfo.ID, container.RemoveOptions{Force: true, Volumes: true}); err != nil {
		return fmt.Errorf("failed to remove container: %w", err)
	}

	// Clean up cgroups resources
	if err := ds.resMgr.Remove(sandboxID); err != nil {
		fmt.Printf("Warning: failed to remove cgroups for sandbox %s: %v\n", sandboxID, err)
	}

	return nil
}

// ListActive returns a list of active sandbox IDs.
func (ds *DockerSandbox) ListActive() []string {
	ds.mu.RLock()
	defer ds.mu.RUnlock()

	ids := make([]string, 0, len(ds.active))
	for id := range ds.active {
		ids = append(ids, id)
	}
	return ids
}

// GetInfo returns information about a sandbox.
func (ds *DockerSandbox) GetInfo(sandboxID string) (*dockerContainerInfo, error) {
	ds.mu.RLock()
	defer ds.mu.RUnlock()
	if info, exists := ds.active[sandboxID]; exists {
		// Return a copy to prevent external modification
		infoCopy := *info
		return &infoCopy, nil
	}
	return nil, fmt.Errorf("sandbox %s not found", sandboxID)
}

// toCapabilities converts a slice of capability strings to the format expected by Docker.
func toCapabilities(caps []string) []string {
	result := make([]string, 0, len(caps))
	for _, cap := range caps {
		// Ensure the capability has the CAP_ prefix
		if !strings.HasPrefix(cap, "CAP_") {
			result = append(result, "CAP_"+cap)
		} else {
			result = append(result, cap)
		}
	}
	return result
}