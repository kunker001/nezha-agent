package packetcapture

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net"
	"regexp"
	"strings"
	"sync"
)

const (
	// StreamBeginMarker / StreamEndMarker delimit base64-encoded PCAP bytes on a PTY stream.
	// In the shell command they are emitted via split quotes ('__NZCAP_''BEGIN__') so the
	// echoed command line itself never accidentally matches the marker.
	StreamBeginMarker = "__NZCAP_BEGIN__"
	StreamEndMarker   = "__NZCAP_END__"
)

// EnvDetectScript inspects remote Linux OS, architecture, privileges, tcpdump, and interfaces.
const EnvDetectScript = `
echo "===OS_RELEASE==="
if [ -f /etc/os-release ]; then cat /etc/os-release; elif [ -f /etc/redhat-release ]; then echo "PRETTY_NAME=\"$(cat /etc/redhat-release)\""; fi
echo "===UNAME==="
uname -m
uname -r
echo "===UID==="
id -u
echo "===SUDO==="
if command -v sudo >/dev/null 2>&1; then echo "yes"; else echo "no"; fi
echo "===TCPDUMP==="
export PATH="$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/sbin:$HOME/.local/bin"
TCPDUMP_BIN=$(command -v tcpdump 2>/dev/null || true)
echo "PATH=$TCPDUMP_BIN"
if [ -n "$TCPDUMP_BIN" ]; then "$TCPDUMP_BIN" --version 2>&1 | head -n 2; fi
echo "===IFACES==="
if command -v ip >/dev/null 2>&1; then
  ip -o -4 addr show 2>/dev/null | awk '{print $2 "|" $4}'
  echo "---LINKS---"
  ip -o link show 2>/dev/null | awk -F': ' '{print $2}' | awk '{print $1}' | sed 's/@.*//'
elif command -v ifconfig >/dev/null 2>&1; then
  ifconfig -a 2>/dev/null | awk '/^[a-zA-Z0-9]/ {print $1}' | sed 's/://'
fi
`

var validInterfaceRE = regexp.MustCompile(`^[a-zA-Z0-9._:@-]+$`)

// ParseEnvOutput parses the stdout of EnvDetectScript into ServerEnvInfo.
func ParseEnvOutput(out string, serverID uint64, serverName string) ServerEnvInfo {
	env := ServerEnvInfo{
		ServerID:   serverID,
		ServerName: serverName,
		OSName:     "Linux",
		OSID:       "linux",
		Interfaces: []NetInterface{},
	}

	sections := splitSections(out)

	for _, line := range strings.Split(sections["OS_RELEASE"], "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "PRETTY_NAME=") {
			env.OSName = strings.Trim(strings.TrimPrefix(line, "PRETTY_NAME="), "\"'")
		} else if strings.HasPrefix(line, "ID=") {
			env.OSID = strings.ToLower(strings.Trim(strings.TrimPrefix(line, "ID="), "\"'"))
		} else if strings.HasPrefix(line, "VERSION_ID=") {
			env.OSVersion = strings.Trim(strings.TrimPrefix(line, "VERSION_ID="), "\"'")
		}
	}

	unameLines := nonEmptyLines(sections["UNAME"])
	if len(unameLines) >= 1 {
		env.Arch = unameLines[0]
		env.NormalizedArch = NormalizeArch(env.Arch)
	}
	if len(unameLines) >= 2 {
		env.Kernel = unameLines[1]
	}

	env.IsRoot = strings.TrimSpace(sections["UID"]) == "0"
	env.CanSudo = strings.TrimSpace(sections["SUDO"]) == "yes"

	for _, line := range nonEmptyLines(sections["TCPDUMP"]) {
		if strings.HasPrefix(line, "PATH=") {
			p := strings.TrimSpace(strings.TrimPrefix(line, "PATH="))
			if p != "" {
				env.HasTcpdump = true
				env.TcpdumpPath = p
			}
		} else if env.TcpdumpVersion == "" && strings.Contains(strings.ToLower(line), "tcpdump") {
			env.TcpdumpVersion = line
		}
	}

	ipMap := map[string]string{}
	ifParts := strings.Split(sections["IFACES"], "---LINKS---")
	if len(ifParts) >= 1 {
		for _, line := range nonEmptyLines(ifParts[0]) {
			if strings.Contains(line, "|") {
				kv := strings.SplitN(line, "|", 2)
				name := strings.TrimSpace(kv[0])
				ip := strings.TrimSpace(kv[1])
				if _, exists := ipMap[name]; !exists {
					ipMap[name] = ip
				}
			}
		}
	}

	env.Interfaces = append(env.Interfaces, NetInterface{
		Name:        "any",
		IP:          "全部网卡",
		State:       "UP",
		Description: "监听所有网络接口 (Linux SLL)",
	})

	seen := map[string]bool{"any": true}
	var linkLines []string
	if len(ifParts) >= 2 {
		linkLines = nonEmptyLines(ifParts[1])
	} else {
		linkLines = nonEmptyLines(sections["IFACES"])
	}
	for _, raw := range linkLines {
		name := strings.TrimSpace(strings.Split(raw, "|")[0])
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		ip := ipMap[name]
		if ip == "" {
			ip = "-"
		}
		env.Interfaces = append(env.Interfaces, NetInterface{
			Name:  name,
			IP:    ip,
			State: "UP",
		})
	}

	if matched := MatchBuiltinPackage(env.NormalizedArch); matched != nil {
		env.MatchedPackageID = matched.ID
	}

	return env
}

// ValidateCaptureConfig checks user-supplied capture arguments before building the tcpdump command.
func ValidateCaptureConfig(cfg CaptureConfig) error {
	iface := strings.TrimSpace(cfg.Interface)
	if iface != "" && !validInterfaceRE.MatchString(iface) {
		return errors.New("invalid network interface name")
	}
	if src := strings.TrimSpace(cfg.SrcIP); src != "" && net.ParseIP(src) == nil {
		return fmt.Errorf("invalid source IP: %s", src)
	}
	if dst := strings.TrimSpace(cfg.DstIP); dst != "" && net.ParseIP(dst) == nil {
		return fmt.Errorf("invalid destination IP: %s", dst)
	}
	if len(cfg.Filter) > 1024 {
		return errors.New("BPF filter too long (max 1024 chars)")
	}
	if cfg.MaxPackets < 0 || cfg.MaxPackets > 20000 {
		return errors.New("maxPackets must be between 0 and 20000")
	}
	if cfg.Snaplen < 0 || cfg.Snaplen > 262144 {
		return errors.New("snaplen must be between 0 and 262144")
	}
	return nil
}

// BuildTcpdumpCommand builds the remote tcpdump command and its display string.
func BuildTcpdumpCommand(cfg CaptureConfig, env ServerEnvInfo) (baseCmd string, displayCmd string) {
	iface := strings.TrimSpace(cfg.Interface)
	if iface == "" {
		iface = "any"
	}
	bin := strings.TrimSpace(env.TcpdumpPath)
	if bin == "" {
		bin = "tcpdump"
	}

	args := []string{ShellQuote(bin), "-i", ShellQuote(iface), "-U", "-n"}
	if cfg.Snaplen > 0 {
		args = append(args, "-s", fmt.Sprintf("%d", cfg.Snaplen))
	} else {
		args = append(args, "-s", "0")
	}
	if !cfg.Promiscuous {
		args = append(args, "-p")
	}
	hasAppFilter := strings.TrimSpace(cfg.GBChannelID) != "" || strings.TrimSpace(cfg.SIPMsgType) != ""
	if cfg.MaxPackets > 0 && !hasAppFilter {
		args = append(args, "-c", fmt.Sprintf("%d", cfg.MaxPackets))
	}
	args = append(args, "-w", "-")

	var filterParts []string
	if srcIP := strings.TrimSpace(cfg.SrcIP); srcIP != "" {
		filterParts = append(filterParts, fmt.Sprintf("src host %s", srcIP))
	}
	if dstIP := strings.TrimSpace(cfg.DstIP); dstIP != "" {
		filterParts = append(filterParts, fmt.Sprintf("dst host %s", dstIP))
	}
	if userFilter := strings.TrimSpace(cfg.Filter); userFilter != "" {
		filterParts = append(filterParts, fmt.Sprintf("(%s)", userFilter))
	}
	if cfg.ExcludeSSH {
		filterParts = append(filterParts, "not port 22")
	}

	if len(filterParts) > 0 {
		finalFilter := strings.Join(filterParts, " and ")
		args = append(args, ShellQuote(finalFilter))
	}

	baseCmd = strings.Join(args, " ")
	displayCmd = baseCmd
	if !env.IsRoot && env.CanSudo {
		baseCmd = "sudo -n " + baseCmd
		displayCmd = "sudo " + displayCmd
	}
	return baseCmd, displayCmd
}

// BuildPTYCaptureScript wraps tcpdump in a marker-framed base64 pipeline safe for PTY transport.
func BuildPTYCaptureScript(tcpdumpCmd, errFile string) string {
	return fmt.Sprintf(
		"stty -echo 2>/dev/null; export PATH=\"$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/sbin:$HOME/.local/bin\"; "+
			"printf '\\n__NZCAP_''BEGIN__\\n'; "+
			"(%s 2>%s | base64); EC=$?; "+
			"printf '\\n__NZCAP_''END__\\n'; "+
			"cat %s 2>/dev/null; rm -f %s; exit $EC\n",
		tcpdumpCmd, ShellQuote(errFile), ShellQuote(errFile), ShellQuote(errFile),
	)
}

// BuildInstallStaticBinaryCommand returns the shell command to install a static tcpdump binary.
func BuildInstallStaticBinaryCommand(remoteTmp string, isRoot, canSudo bool) string {
	if isRoot {
		return fmt.Sprintf("mkdir -p /usr/local/bin && mv %s /usr/local/bin/tcpdump && chmod 755 /usr/local/bin/tcpdump", ShellQuote(remoteTmp))
	}
	if canSudo {
		inner := fmt.Sprintf("mkdir -p /usr/local/bin && mv %s /usr/local/bin/tcpdump && chmod 755 /usr/local/bin/tcpdump", ShellQuote(remoteTmp))
		return fmt.Sprintf("sudo -n sh -c %s", ShellQuote(inner))
	}
	return fmt.Sprintf("mkdir -p \"$HOME/.local/bin\" && mv %s \"$HOME/.local/bin/tcpdump\" && chmod 755 \"$HOME/.local/bin/tcpdump\"", ShellQuote(remoteTmp))
}

// ShellQuote safely single-quotes a string for POSIX sh.
func ShellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

func splitSections(s string) map[string]string {
	out := map[string]string{}
	cur := ""
	var buf strings.Builder
	for _, line := range strings.Split(s, "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "===") && strings.HasSuffix(trimmed, "===") && len(trimmed) > 6 {
			if cur != "" {
				out[cur] = buf.String()
			}
			cur = strings.Trim(trimmed, "=")
			buf.Reset()
			continue
		}
		if cur != "" {
			buf.WriteString(line)
			buf.WriteByte('\n')
		}
	}
	if cur != "" {
		out[cur] = buf.String()
	}
	return out
}

func nonEmptyLines(s string) []string {
	var out []string
	for _, l := range strings.Split(s, "\n") {
		l = strings.TrimSpace(l)
		if l != "" {
			out = append(out, l)
		}
	}
	return out
}

// FramedBase64Stream extracts base64-encoded binary payload delimited by StreamBeginMarker
// and StreamEndMarker from a noisy PTY stream, capturing trailing diagnostic text after
// StreamEndMarker for error reporting.
type FramedBase64Stream struct {
	reader  io.Reader
	stderr  bytes.Buffer
	mu      sync.Mutex
	started bool
	ended   bool
	b64Buf  bytes.Buffer
	br      *bufio.Reader
	dec     io.Reader
}

// NewFramedBase64Stream wraps raw PTY output into a clean binary io.Reader.
func NewFramedBase64Stream(raw io.Reader) *FramedBase64Stream {
	f := &FramedBase64Stream{
		br: bufio.NewReaderSize(raw, 64*1024),
	}
	f.dec = base64.NewDecoder(base64.StdEncoding, &framedB64Source{parent: f})
	return f
}

func (f *FramedBase64Stream) Read(p []byte) (int, error) {
	return f.dec.Read(p)
}

// TrailingStderr returns any diagnostic output emitted after StreamEndMarker.
func (f *FramedBase64Stream) TrailingStderr() string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return strings.TrimSpace(f.stderr.String())
}

type framedB64Source struct {
	parent *FramedBase64Stream
}

func (s *framedB64Source) Read(p []byte) (int, error) {
	f := s.parent
	for {
		if f.b64Buf.Len() > 0 {
			return f.b64Buf.Read(p)
		}
		if f.ended {
			return 0, io.EOF
		}

		line, err := f.br.ReadString('\n')
		if len(line) > 0 {
			clean := strings.TrimSpace(strings.ReplaceAll(line, "\r", ""))
			if !f.started {
				if strings.Contains(clean, StreamBeginMarker) {
					f.started = true
				}
				if err != nil {
					f.ended = true
					return 0, io.EOF
				}
				continue
			}

			if idx := strings.Index(clean, StreamEndMarker); idx >= 0 {
				before := clean[:idx]
				appendValidBase64(&f.b64Buf, before)
				after := strings.TrimSpace(clean[idx+len(StreamEndMarker):])
				f.mu.Lock()
				if after != "" {
					f.stderr.WriteString(after)
					f.stderr.WriteByte('\n')
				}
				f.mu.Unlock()
				f.ended = true
				// Drain remaining trailing stderr lines (bounded to 8 KiB)
				go f.drainTrailingStderr()
				if f.b64Buf.Len() > 0 {
					return f.b64Buf.Read(p)
				}
				return 0, io.EOF
			}

			appendValidBase64(&f.b64Buf, clean)
		}

		if err != nil {
			f.ended = true
			if f.b64Buf.Len() > 0 {
				return f.b64Buf.Read(p)
			}
			return 0, io.EOF
		}
	}
}

func (f *FramedBase64Stream) drainTrailingStderr() {
	const maxStderr = 8192
	buf := make([]byte, 1024)
	total := 0
	for total < maxStderr {
		n, err := f.br.Read(buf)
		if n > 0 {
			f.mu.Lock()
			f.stderr.Write(buf[:n])
			f.mu.Unlock()
			total += n
		}
		if err != nil {
			break
		}
	}
}

func appendValidBase64(dst *bytes.Buffer, s string) {
	for i := 0; i < len(s); i++ {
		c := s[i]
		if (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '+' || c == '/' || c == '=' {
			dst.WriteByte(c)
		}
	}
}
