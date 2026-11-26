package packetcapture

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"fmt"
	"io"
	"path/filepath"
	"strings"
	"sync"
)

//go:embed bins/*.gz
var builtinBins embed.FS

type builtinEntry struct {
	pkg       OfflinePackage
	embedPath string
	fullSHA   string
}

var (
	builtinOnce    sync.Once
	builtinEntries []builtinEntry
)

func loadBuiltins() []builtinEntry {
	builtinOnce.Do(func() {
		defs := []struct {
			id        string
			name      string
			arch      string
			embedPath string
			desc      string
			osTypes   []string
		}{
			{
				id:        "builtin-x86_64-static",
				name:      "tcpdump 4.9.3 (Linux x86_64 静态通用版)",
				arch:      "x86_64",
				embedPath: "bins/tcpdump-4.9.3-x86_64.gz",
				osTypes:   []string{"linux-generic", "ubuntu", "debian", "centos", "rhel", "rocky", "almalinux", "alpine", "openeuler", "kylin", "uos"},
				desc:      "静态编译无依赖，适用于绝大多数 64 位 x86_64/amd64 Linux 发行版",
			},
			{
				id:        "builtin-aarch64-static",
				name:      "tcpdump 4.9.3 (Linux ARM64 / aarch64 静态通用版)",
				arch:      "aarch64",
				embedPath: "bins/tcpdump-4.9.3-aarch64.gz",
				osTypes:   []string{"linux-generic", "ubuntu", "debian", "centos", "rhel", "rocky", "alpine", "openeuler", "kylin", "uos"},
				desc:      "静态编译无依赖，适用于 ARM64/aarch64 服务器与边缘设备",
			},
			{
				id:        "builtin-armhf-static",
				name:      "tcpdump 4.9.3 (Linux ARMv7 / armhf 静态通用版)",
				arch:      "armhf",
				embedPath: "bins/tcpdump-4.9.3-armhf.gz",
				osTypes:   []string{"linux-generic", "debian", "ubuntu", "alpine", "openwrt"},
				desc:      "静态编译无依赖，适用于 32 位 ARMv7 / armhf 嵌入式 Linux 与网关",
			},
			{
				id:        "builtin-x86-static",
				name:      "tcpdump 4.9.3 (Linux x86 / i386 静态通用版)",
				arch:      "x86",
				embedPath: "bins/tcpdump-4.9.3-x86.gz",
				osTypes:   []string{"linux-generic", "centos", "ubuntu", "debian", "alpine"},
				desc:      "静态编译无依赖，适用于传统 32 位 x86 / i386 / i686 Linux 服务器",
			},
		}

		for _, d := range defs {
			rawGz, err := builtinBins.ReadFile(d.embedPath)
			if err != nil {
				continue
			}
			gr, err := gzip.NewReader(bytes.NewReader(rawGz))
			if err != nil {
				continue
			}
			h := sha256.New()
			n, err := io.Copy(h, gr)
			_ = gr.Close()
			if err != nil {
				continue
			}
			fullSHA := hex.EncodeToString(h.Sum(nil))
			builtinEntries = append(builtinEntries, builtinEntry{
				embedPath: d.embedPath,
				fullSHA:   fullSHA,
				pkg: OfflinePackage{
					ID:          d.id,
					Name:        d.name,
					Version:     "4.9.3",
					Arch:        d.arch,
					OSTypes:     d.osTypes,
					Format:      "static-bin",
					Size:        n,
					SHA256:      fullSHA[:16],
					Builtin:     true,
					FileName:    strings.TrimSuffix(filepath.Base(d.embedPath), ".gz"),
					Description: d.desc,
				},
			})
		}
	})
	return builtinEntries
}

// NormalizeArch converts uname -m outputs into canonical architecture keys.
func NormalizeArch(raw string) string {
	a := strings.ToLower(strings.TrimSpace(raw))
	switch {
	case a == "x86_64" || a == "amd64" || a == "x64":
		return "x86_64"
	case a == "aarch64" || a == "arm64" || a == "armv8" || a == "armv8l":
		return "aarch64"
	case strings.HasPrefix(a, "armv7") || strings.HasPrefix(a, "armv6") || a == "armhf" || a == "armel" || a == "arm":
		return "armhf"
	case a == "i386" || a == "i686" || a == "i586" || a == "x86":
		return "x86"
	default:
		return a
	}
}

// ListBuiltinPackages returns all built-in offline tcpdump packages.
func ListBuiltinPackages() []OfflinePackage {
	entries := loadBuiltins()
	out := make([]OfflinePackage, 0, len(entries))
	for _, b := range entries {
		out = append(out, b.pkg)
	}
	return out
}

// MatchBuiltinPackage selects the built-in static package matching the target architecture.
func MatchBuiltinPackage(rawArch string) *OfflinePackage {
	arch := NormalizeArch(rawArch)
	for _, b := range loadBuiltins() {
		if NormalizeArch(b.pkg.Arch) == arch {
			cp := b.pkg
			return &cp
		}
	}
	return nil
}

// ReadBuiltinPackage returns the decompressed static binary bytes, its metadata, and full SHA-256 hex.
func ReadBuiltinPackage(pkgID string) ([]byte, OfflinePackage, string, error) {
	for _, b := range loadBuiltins() {
		if b.pkg.ID == pkgID {
			rawGz, err := builtinBins.ReadFile(b.embedPath)
			if err != nil {
				return nil, OfflinePackage{}, "", err
			}
			gr, err := gzip.NewReader(bytes.NewReader(rawGz))
			if err != nil {
				return nil, OfflinePackage{}, "", err
			}
			data, err := io.ReadAll(gr)
			_ = gr.Close()
			if err != nil {
				return nil, OfflinePackage{}, "", err
			}
			return data, b.pkg, b.fullSHA, nil
		}
	}
	return nil, OfflinePackage{}, "", fmt.Errorf("offline package not found: %s", pkgID)
}
