package service

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"sandbox-runtime-service/internal/config"
)

// ResourceManager manages resource quotas for sandboxes using cgroups v2.
type ResourceManager struct {
	mu          sync.RWMutex
	basePath    string
	sandboxes   map[string]*sandboxResources
	resourceCfg config.ResourceQuota
}

// sandboxResources tracks the cgroups configuration for a sandbox.
type sandboxResources struct {
	path       string
	cpuMax     int64
	memoryMax  int64
	ioMax      int64
	maxPIDs    int64
	createdAt  time.Time
	lastAccess time.Time
}

// NewResourceManager creates a new ResourceManager with the given configuration.
func NewResourceManager(cfg config.ResourceQuota) (*ResourceManager, error) {
	// Check if cgroups v2 is available
	if _, err := os.Stat("/sys/fs/cgroup/cgroup.controllers"); err != nil {
		if os.IsNotExist(err) {
			return nil, errors.New("cgroups v2 not available on this system")
		}
		return nil, err
	}

	// Create a base sandbox directory in cgroups v2
	basePath := "/sys/fs/cgroup/sandbox-runtime"
	if err := os.MkdirAll(basePath, 0755); err != nil {
		return nil, fmt.Errorf("failed to create cgroups base directory: %w", err)
	}

	return &ResourceManager{
		basePath:    basePath,
		sandboxes:   make(map[string]*sandboxResources),
		resourceCfg: cfg,
	}, nil
}

// Close cleans up resources used by the manager.
func (rm *ResourceManager) Close() error {
	rm.mu.Lock()
	defer rm.mu.Unlock()

	// Remove all sandbox cgroups directories
	for id := range rm.sandboxes {
		if err := rm.removeSandboxCgroups(id); err != nil {
			// Log but continue cleanup
			fmt.Printf("Warning: failed to remove cgroups for sandbox %s: %v\n", id, err)
		}
	}

	// Remove the base directory if it's empty
	if err := os.Remove(rm.basePath); err != nil && !os.IsNotExist(err) {
		return err
	}

	return nil
}

// Apply applies the resource quota settings to a sandbox.
func (rm *ResourceManager) Apply(sandboxID string, limits *config.ResourceQuota) error {
	rm.mu.Lock()
	defer rm.mu.Unlock()

	// Use provided limits or fall back to defaults
	cpu := limits.CPU
	if cpu == 0 {
		cpu = rm.resourceCfg.CPU
	}
	memory := limits.Memory
	if memory == 0 {
		memory = rm.resourceCfg.Memory
	}
	io := limits.IO
	if io == 0 {
		io = rm.resourceCfg.IO
	}
	maxPIDs := limits.MaxPIDs
	if maxPIDs == 0 {
		maxPIDs = rm.resourceCfg.MaxPIDs
	}

	// Create sandbox directory in cgroups v2
	sandboxPath := filepath.Join(rm.basePath, sandboxID)
	if err := os.MkdirAll(sandboxPath, 0755); err != nil {
		return fmt.Errorf("failed to create sandbox cgroups directory: %w", err)
	}

	// Set CPU limit (in milliseconds per second)
	if err := os.WriteFile(filepath.Join(sandboxPath, "cpu.max"), []byte(fmt.Sprintf("%d 1000", cpu)), 0644); err != nil {
		return fmt.Errorf("failed to set CPU limit: %w", err)
	}

	// Set memory limit (in bytes)
	if err := os.WriteFile(filepath.Join(sandboxPath, "memory.max"), []byte(fmt.Sprintf("%d", memory)), 0644); err != nil {
		return fmt.Errorf("failed to set memory limit: %w", err)
	}

	// Set IO limit (if supported)
	if err := os.WriteFile(filepath.Join(sandboxPath, "io.max"), []byte(fmt.Sprintf("%d:%d %d 1000", 0, 0, io)), 0644); err != nil {
		// Some systems might not support IO limits, continue anyway
		fmt.Printf("Warning: failed to set IO limit (might not be supported): %v\n", err)
	}

	// Set maximum number of PIDs
	if err := os.WriteFile(filepath.Join(sandboxPath, "pids.max"), []byte(fmt.Sprintf("%d", maxPIDs)), 0644); err != nil {
		return fmt.Errorf("failed to set PIDs limit: %w", err)
	}

	// Track the sandbox resources
	rm.sandboxes[sandboxID] = &sandboxResources{
		path:       sandboxPath,
		cpuMax:     cpu,
		memoryMax:  memory,
		ioMax:      io,
		maxPIDs:    maxPIDs,
		createdAt:  time.Now(),
		lastAccess: time.Now(),
	}

	return nil
}

// UpdateAccessTime updates the last access time for a sandbox.
func (rm *ResourceManager) UpdateAccessTime(sandboxID string) {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	if sandbox, exists := rm.sandboxes[sandboxID]; exists {
		sandbox.lastAccess = time.Now()
	}
}

// GetUsage returns the current resource usage for a sandbox.
func (rm *ResourceManager) GetUsage(sandboxID string) (*config.ResourceQuota, error) {
	rm.mu.RLock()
	sandbox, exists := rm.sandboxes[sandboxID]
	rm.mu.RUnlock()
	if !exists {
		return nil, fmt.Errorf("sandbox %s not found", sandboxID)
	}

	// Read current usage from cgroups
	usage := &config.ResourceQuota{}

	// CPU usage (in milliseconds)
	if data, err := os.ReadFile(filepath.Join(sandbox.path, "cpu.stat")); err == nil {
		// Parse usage_usec from cpu.stat
		lines := strings.Split(string(data), "\n")
		for _, line := range lines {
			if strings.HasPrefix(line, "usage_usec") {
				parts := strings.Fields(line)
				if len(parts) >= 2 {
					if usec, err := strconv.ParseInt(parts[1], 10, 64); err == nil {
						usage.CPU = usec / 1000 // Convert microseconds to milliseconds
					}
				}
				break
			}
		}
	}

	// Memory usage (in bytes)
	if data, err := os.ReadFile(filepath.Join(sandbox.path, "memory.current")); err == nil {
		if mem, err := strconv.ParseInt(strings.TrimSpace(string(data)), 10, 64); err == nil {
			usage.Memory = mem
		}
	}

	// IO usage (if available)
	if data, err := os.ReadFile(filepath.Join(sandbox.path, "io.stat")); err == nil {
		// This would need more complex parsing, simplified for now
		usage.IO = 0
	}

	// Number of processes/PIDs
	if data, err := os.ReadFile(filepath.Join(sandbox.path, "pids.current")); err == nil {
		if pids, err := strconv.ParseInt(strings.TrimSpace(string(data)), 10, 64); err == nil {
			usage.MaxPIDs = pids
		}
	}

	rm.UpdateAccessTime(sandboxID)
	return usage, nil
}

// Remove removes a sandbox and frees its resources.
func (rm *ResourceManager) Remove(sandboxID string) error {
	rm.mu.Lock()
	defer rm.mu.Unlock()

	if err := rm.removeSandboxCgroups(sandboxID); err != nil {
		return err
	}

	delete(rm.sandboxes, sandboxID)
	return nil
}

func (rm *ResourceManager) removeSandboxCgroups(sandboxID string) error {
	sandbox, exists := rm.sandboxes[sandboxID]
	if !exists {
		return fmt.Errorf("sandbox %s not found", sandboxID)
	}

	// Remove the sandbox directory from cgroups
	if err := os.RemoveAll(sandbox.path); err != nil {
		return fmt.Errorf("failed to remove sandbox cgroups directory: %w", err)
	}

	return nil
}

// List returns a list of all sandbox IDs.
func (rm *ResourceManager) List() []string {
	rm.mu.RLock()
	defer rm.mu.RUnlock()

	ids := make([]string, 0, len(rm.sandboxes))
	for id := range rm.sandboxes {
		ids = append(ids, id)
	}
	return ids
}

// GetConfig returns the resource configuration for a sandbox.
func (rm *ResourceManager) GetConfig(sandboxID string) (*config.ResourceQuota, error) {
	rm.mu.RLock()
	defer rm.mu.RUnlock()
	if sandbox, exists := rm.sandboxes[sandboxID]; exists {
		return &config.ResourceQuota{
			CPU:     sandbox.cpuMax,
			Memory:  sandbox.memoryMax,
			IO:      sandbox.ioMax,
			MaxPIDs: sandbox.maxPIDs,
		}, nil
	}
	return nil, fmt.Errorf("sandbox %s not found", sandboxID)
}