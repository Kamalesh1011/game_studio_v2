package service

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"sandbox-runtime-service/internal/config"
)

// SecurityManager manages security profiles (seccomp, AppArmor) for sandboxes.
type SecurityManager struct {
	mu          sync.RWMutex
	profiles    map[string]*SecurityProfile
	baseDir     string
	updateCfg   config.SecurityPolicies
	lastUpdate  time.Time
}

// SecurityProfile represents a security profile that can be applied to sandboxes.
type SecurityProfile struct {
	Name        string
	Seccomp     []string // List of syscalls to block
	AppArmor    string   // AppArmor profile contents
	Filesystem  []string // Allowed filesystem paths
	Network     bool     // Whether network access is allowed
	Capabilities []string // Linux capabilities to drop
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

// NewSecurityManager creates a new SecurityManager with the given configuration.
func NewSecurityManager(cfg config.SecurityPolicies) (*SecurityManager, error) {
	if cfg.PolicyDir == "" {
		cfg.PolicyDir = "/etc/sandbox-runtime/security/policies"
	}

	// Ensure the policy directory exists
	if err := os.MkdirAll(cfg.PolicyDir, 0755); err != nil {
		return nil, fmt.Errorf("failed to create policy directory: %w", err)
	}

	sm := &SecurityManager{
		profiles:   make(map[string]*SecurityProfile),
		baseDir:    cfg.PolicyDir,
		updateCfg:  cfg,
		lastUpdate: time.Now(),
	}

	// Load default profiles
	if err := sm.loadDefaultProfiles(); err != nil {
		return nil, err
	}

	// Start background update goroutine if needed
	if cfg.UpdateInterval > 0 {
		go sm.updateLoop(cfg.UpdateInterval)
	}

	return sm, nil
}

// Close cleans up resources used by the manager.
func (sm *SecurityManager) Close() error {
	// Nothing to clean up for now
	return nil
}

// loadDefaultProfiles loads the default security profiles.
func (sm *SecurityManager) loadDefaultProfiles() error {
	sm.mu.Lock()
	defer sm.mu.Unlock()

	// Create a restrictive default profile
	defaultProfile := &SecurityProfile{
		Name:        "default",
		Seccomp:     sm.getDefaultSeccompBlacklist(),
		AppArmor:    sm.getDefaultAppArmorProfile(),
		Filesystem:  []string{"/tmp/", "/var/tmp/"}, // Restrict to temp directories only
		Network:     false,                     // No network by default
		Capabilities: []string{
			"CAP_SYS_ADMIN",
			"CAP_SYS_BOOT",
			"CAP_SYS_MODULE",
			"CAP_SYS_RAWIO",
			"CAP_SYS_PACCT",
			"CAP_SYS_PTRACE",
			"CAP_SYS_TIME",
			"CAP_SYS_TTY_CONFIG",
			"CAP_MKNOD",
			"CAP_SETUID",
			"CAP_SETGID",
			"CAP_SETPCAP",
			"CAP_NET_ADMIN",
			"CAP_SYSLOG",
		},
		CreatedAt: time.Now(),
		UpdatedAt: time.Now(),
	}

	sm.profiles["default"] = defaultProfile

	// Create a more permissive profile for development/testing
	devProfile := &SecurityProfile{
		Name:        "development",
		Seccomp:     []string{}, // Allow most syscalls in dev
		AppArmor:    "",         // No AppArmor restrictions in dev
		Filesystem:  []string{}, // No filesystem restrictions in dev (use with caution!)
		Network:     true,       // Allow network in dev
		Capabilities: []string{}, // Drop fewer capabilities in dev
		CreatedAt: time.Now(),
		UpdatedAt: time.Now(),
	}

	sm.profiles["development"] = devProfile

	return nil
}

// GetProfile returns a security profile by name.
func (sm *SecurityManager) GetProfile(name string) (*SecurityProfile, error) {
	sm.mu.RLock()
	defer sm.mu.RUnlock()
	if profile, exists := sm.profiles[name]; exists {
		// Return a copy to prevent external modification
		profileCopy := *profile
		return &profileCopy, nil
	}
	return nil, fmt.Errorf("security profile %s not found", name)
}

// ApplyProfile applies a security profile to a sandbox.
// Note: Actual application of seccomp/AppArmor happens at sandbox creation time.
// This method validates that the profile exists and returns it for use.
func (sm *SecurityManager) ApplyProfile(sandboxID, profileName string) (*SecurityProfile, error) {
	profile, err := sm.GetProfile(profileName)
	if err != nil {
		return nil, err
	}
	// In a full implementation, we would store this association and apply it during sandbox creation
	return profile, nil
}

// updateLoop periodically updates security profiles from the policy directory.
func (sm *SecurityManager) updateLoop(interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for range ticker.C {
		if err := sm.loadProfilesFromDisk(); err != nil {
			fmt.Printf("Warning: failed to update security profiles: %v\n", err)
		}
		sm.mu.Lock()
		sm.lastUpdate = time.Now()
		sm.mu.Unlock()
	}
}

// loadProfilesFromDisk loads security profiles from the policy directory.
func (sm *SecurityManager) loadProfilesFromDisk() error {
	files, err := os.ReadDir(sm.baseDir)
	if err != nil {
		return err
	}

	sm.mu.Lock()
	defer sm.mu.Unlock()

	for _, file := range files {
		if file.IsDir() || !strings.HasSuffix(file.Name(), ".json") {
			continue
		}

		path := filepath.Join(sm.baseDir, file.Name())
		data, err := os.ReadFile(path)
		if err != nil {
			fmt.Printf("Warning: failed to read security profile %s: %v\n", file.Name(), err)
			continue
		}

		var profile SecurityProfile
		if err := json.Unmarshal(data, &profile); err != nil {
			fmt.Printf("Warning: failed to parse security profile %s: %v\n", file.Name(), err)
			continue
		}

		profile.UpdatedAt = time.Now()
		sm.profiles[profile.Name] = &profile
	}

	return nil
}

// getDefaultSeccompBlacklist returns a list of syscalls to block by default.
func (sm *SecurityManager) getDefaultSeccompBlacklist() []string {
	return []string{
		// System administration
		"kcmp", "init_module", "finit_module", "delete_module",
		"kexec_load", "kexec_file_load",
		// Memory management that could be dangerous
		"mbind", "set_mempolicy", "migrate_pages",
		// Process and thread manipulation
		"ptrace", "process_vm_readv", "process_vm_writev",
		// Memory protection keys
		"pkey_alloc", "pkey_free", "pkey_mprotect",
		// Timers that could be used for side channels
		"timer_create", "timer_settime", "timer_gettime",
		// File operations that could escape sandbox
		"mount", "umount", "umount2", "pivot_root",
		// System logging and debug
		"syslog", "klogctl",
		// IPC and shared memory
		"shmctl", "semctl", "msgctl",
		// Network configuration (if network access is restricted)
		"bind", "listen", "accept", "connect", "setsockopt", "getsockopt",
		// Module loading
		"finit_module", "delete_module", "init_module",
	}
}

// getDefaultAppArmorProfile returns a default AppArmor profile.
func (sm *SecurityManager) getDefaultAppArmorProfile() string {
	return `#include <tunables/global>
/** Sandbox runtime default profile**/
#include <abstractions/base>
#include <abstractions/consoles>
#include <abstractions/fonts>
#include <abstractions/nameservice>
#include <abstractions/user-tmp>

# Sandbox-specific restrictions
@{HOME} rw,
@{PROC}/* r,
@{PROC}/sys r,
/sys/fs/cgroup/ r,
/tmp/ rw,
/var/tmp/ rw,
/etc/ssl/certs/ r,
/usr/share/ca-certificates/ r,
deny /** rwlx,
}`
}

// ProfileToJSON converts a SecurityProfile to JSON for storage.
func ProfileToJSON(profile *SecurityProfile) ([]byte, error) {
	return json.Marshal(profile)
}

// ProfileFromJSON creates a SecurityProfile from JSON data.
func ProfileFromJSON(data []byte) (*SecurityProfile, error) {
	var profile SecurityProfile
	if err := json.Unmarshal(data, &profile); err != nil {
		return nil, err
	}
	return &profile, nil
}