package config

import (
	"fmt"
	"os"
	"time"

	"github.com/pelletier/go-toml/v2"
)

// Config holds the configuration for the sandbox runtime service.
type Config struct {
	GRPCPort      int           `toml:"grpc_port"`
	HTTPPort      int           `toml:"http_port"`
	ResourceQuota ResourceQuota `toml:"resource_quota"`
	SecurityPolicies SecurityPolicies `toml:"security_policies"`
	Docker        DockerConfig  `toml:"docker"`
	WASM          WASMConfig    `toml:"wasm"`
	ExploitPrevention ExploitPreventionConfig `toml:"exploit_prevention"`
}

// ResourceQuota holds the default resource quota settings.
type ResourceQuota struct {
	CPU        int64 `toml:"cpu"` // milliseconds per second
	Memory     int64 `toml:"memory"` // bytes
	IO         int64 `toml:"io"` // bytes per second
	MaxPIDs    int64 `toml:"max_pids"`
}

// SecurityPolicies holds the security policy configuration.
type SecurityPolicies struct {
	DefaultPolicy string `toml:"default_policy"`
	PolicyDir     string `toml:"policy_dir"`
	UpdateInterval time.Duration `toml:"update_interval"`
}

// DockerConfig holds Docker-specific configuration.
type DockerConfig struct {
	Endpoint string `toml:"endpoint"`
	APIVersion string `toml:"api_version"`
	Timeout    time.Duration `toml:"timeout"`
}

// WASMConfig holds WASM-specific configuration.
type WASMConfig struct {
	MemoryLimitPages int64 `toml:"memory_limit_pages"` // Each page is 64KB
	// Additional WASM runtime configuration can be added here
}

// ExploitPreventionConfig holds the exploit prevention configuration.
type ExploitPreventionConfig struct {
	MonitoringEnabled bool `toml:"monitoring_enabled"`
	EBFProgramPath    string `toml:"ebpf_program_path"`
	AlertThreshold    int  `toml:"alert_threshold"` // Number of events before alerting
	SyscallTracepoint string `toml:"syscall_tracepoint"`
}

// Load loads the configuration from the specified file or environment variables.
func Load() (*Config, error) {
	// First, try to load from a TOML file if specified.
	configFile := os.Getenv("SANDBOX_RUNTIME_CONFIG")
	if configFile == "" {
		configFile = "configs/sandbox.toml"
	}

	data, err := os.ReadFile(configFile)
	if err != nil {
		// If the file doesn't exist, return default configuration.
		if os.IsNotExist(err) {
			return DefaultConfig(), nil
		}
		return nil, err
	}

	var cfg Config
	if err := toml.Unmarshal(data, &cfg); err != nil {
		return nil, err
	}

	// Override with environment variables if present.
	if port := os.Getenv("SANDBOX_GRPC_PORT"); port != "" {
		if _, err := fmt.Sscanf(port, "%d", &cfg.GRPCPort); err != nil {
			return nil, err
		}
	}
	if port := os.Getenv("SANDBOX_HTTP_PORT"); port != "" {
		if _, err := fmt.Sscanf(port, "%d", &cfg.HTTPPort); err != nil {
			return nil, err
		}
	}

	return &cfg, nil
}

// DefaultConfig returns a default configuration for the service.
func DefaultConfig() *Config {
	return &Config{
		GRPCPort: 50051,
		HTTPPort: 8080,
		ResourceQuota: ResourceQuota{
			CPU:     100, // 100 ms/sec = 10% of one CPU
			Memory:  128 * 1024 * 1024, // 128 MB
			IO:      10 * 1024 * 1024, // 10 MB/sec
			MaxPIDs: 100,
		},
		SecurityPolicies: SecurityPolicies{
			DefaultPolicy: "default",
			PolicyDir:     "/etc/sandbox-runtime/security/policies",
			UpdateInterval: 5 * time.Minute,
		},
		Docker: DockerConfig{
			Endpoint:   "unix:///var/run/docker.sock",
			APIVersion: "1.41",
			Timeout:    30 * time.Second,
		},
		WASM: WASMConfig{
			MemoryLimitPages: 128, // 128 * 64KB = 8 MB
		},
		ExploitPrevention: ExploitPreventionConfig{
			MonitoringEnabled: true,
			EBFProgramPath:    "/usr/local/bin/sandbox-runtime-ebpf.o",
			AlertThreshold:    10,
			SyscallTracepoint: "raw_syscalls:sys_enter",
		},
	}
}