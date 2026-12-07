package packetcapture

import (
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// ListeningPort represents a local listening TCP socket on the remote host.
type ListeningPort struct {
	Port    int    `json:"port"`
	Address string `json:"address"`
	Process string `json:"process"`
}

// TCPClientInfo represents a TCP peer connected to a specific local port.
type TCPClientInfo struct {
	Key        string `json:"key"`
	RemoteIP   string `json:"remoteIp"`
	RemotePort int    `json:"remotePort"`
	LocalAddr  string `json:"localAddr"`
	LocalPort  int    `json:"localPort"`
	State      string `json:"state"`
	RecvQ      int64  `json:"recvQ"`
	SendQ      int64  `json:"sendQ"`
	Process    string `json:"process"`
}

// TCPClientListResponse is returned by the TCP client discovery endpoint.
type TCPClientListResponse struct {
	ServerID       uint64          `json:"serverId"`
	ServerName     string          `json:"serverName"`
	Port           int             `json:"port"`
	Clients        []TCPClientInfo `json:"clients"`
	ListeningPorts []ListeningPort `json:"listeningPorts"`
	Source         string          `json:"source"`
}

// MultiCaptureClientTarget specifies one selected TCP client to capture into its own file.
type MultiCaptureClientTarget struct {
	Key        string `json:"key"`
	RemoteIP   string `json:"remoteIp"`
	RemotePort int    `json:"remotePort"`
	Label      string `json:"label,omitempty"`
}

// MultiCaptureConfig configures a multi-client per-file capture session.
type MultiCaptureConfig struct {
	ServerID    uint64                     `json:"serverId"`
	Interface   string                     `json:"interface"`
	Port        int                        `json:"port"`
	MatchMode   string                     `json:"matchMode"` // "endpoint" (ip+port) | "ip" (by client ip)
	Clients     []MultiCaptureClientTarget `json:"clients"`
	Snaplen     int                        `json:"snaplen"`
	Promiscuous bool                       `json:"promiscuous"`
}

// MultiClientCaptureStats tracks real-time per-client packet counts and output file stats.
type MultiClientCaptureStats struct {
	Key           string  `json:"key"`
	RemoteIP      string  `json:"remoteIp"`
	RemotePort    int     `json:"remotePort"`
	FileName      string  `json:"fileName"`
	Packets       int64   `json:"packets"`
	Bytes         int64   `json:"bytes"`
	FileSize      int64   `json:"fileSize"`
	PacketsPerSec float64 `json:"packetsPerSec"`
	LastPacketAt  string  `json:"lastPacketAt,omitempty"`
}

// MultiCaptureStatus holds the overall state and per-client breakdown of a multi-capture session.
type MultiCaptureStatus struct {
	SessionID    string                    `json:"sessionId"`
	ServerID     uint64                    `json:"serverId"`
	ServerName   string                    `json:"serverName"`
	Port         int                       `json:"port"`
	MatchMode    string                    `json:"matchMode"`
	Running      bool                      `json:"running"`
	TotalPackets int64                     `json:"totalPackets"`
	TotalBytes   int64                     `json:"totalBytes"`
	ElapsedSec   float64                   `json:"elapsedSec"`
	Command      string                    `json:"command"`
	Error        string                    `json:"error,omitempty"`
	Clients      []MultiClientCaptureStats `json:"clients"`
}

var (
	ssProcRE      = regexp.MustCompile(`"([^"]+)",pid=(\d+)`)
	netstatProcRE = regexp.MustCompile(`^\d+/\S+$`)
)

// BuildTCPClientsScript builds a POSIX shell script to list listening TCP ports
// and optionally connected TCP clients for a target local port.
func BuildTCPClientsScript(port int) string {
	var b strings.Builder
	b.WriteString("export PATH=\"$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/sbin\"\n")
	b.WriteString("echo \"===LISTEN===\"\n")
	b.WriteString("if command -v ss >/dev/null 2>&1; then\n")
	b.WriteString("  echo \"SRC=ss\"\n")
	b.WriteString("  ss -tlpnH 2>/dev/null || ss -tlnH 2>/dev/null || ss -tln 2>/dev/null\n")
	b.WriteString("elif command -v netstat >/dev/null 2>&1; then\n")
	b.WriteString("  echo \"SRC=netstat\"\n")
	b.WriteString("  netstat -tlpn 2>/dev/null || netstat -tln 2>/dev/null\n")
	b.WriteString("else\n")
	b.WriteString("  echo \"SRC=proc\"\n")
	b.WriteString("  cat /proc/net/tcp 2>/dev/null\n")
	b.WriteString("  echo \"---TCP6---\"\n")
	b.WriteString("  cat /proc/net/tcp6 2>/dev/null\n")
	b.WriteString("fi\n")

	if port > 0 {
		b.WriteString("echo \"===CLIENTS===\"\n")
		b.WriteString(fmt.Sprintf("PORT=%d\n", port))
		b.WriteString("if command -v ss >/dev/null 2>&1; then\n")
		b.WriteString("  echo \"SRC=ss\"\n")
		b.WriteString("  ss -tnpH sport = :$PORT 2>/dev/null || ss -tnH sport = :$PORT 2>/dev/null || ss -tn 2>/dev/null\n")
		b.WriteString("elif command -v netstat >/dev/null 2>&1; then\n")
		b.WriteString("  echo \"SRC=netstat\"\n")
		b.WriteString("  netstat -tnp 2>/dev/null || netstat -tn 2>/dev/null\n")
		b.WriteString("else\n")
		b.WriteString("  echo \"SRC=proc\"\n")
		b.WriteString("  cat /proc/net/tcp 2>/dev/null\n")
		b.WriteString("  echo \"---TCP6---\"\n")
		b.WriteString("  cat /proc/net/tcp6 2>/dev/null\n")
		b.WriteString("fi\n")
	}
	return b.String()
}

// ParseTCPClientsOutput parses the output of BuildTCPClientsScript.
func ParseTCPClientsOutput(out string, serverID uint64, serverName string, port int) TCPClientListResponse {
	sections := splitSections(out)
	resp := TCPClientListResponse{
		ServerID:       serverID,
		ServerName:     serverName,
		Port:           port,
		Clients:        []TCPClientInfo{},
		ListeningPorts: []ListeningPort{},
	}

	if listenSec := sections["LISTEN"]; listenSec != "" {
		src, body := extractSourceHeader(listenSec)
		if resp.Source == "" {
			resp.Source = src
		}
		resp.ListeningPorts = parseListeningPorts(src, body)
	}

	if port > 0 {
		if clientSec := sections["CLIENTS"]; clientSec != "" {
			src, body := extractSourceHeader(clientSec)
			if src != "" {
				resp.Source = src
			}
			resp.Clients = parseClientConnections(src, body, port)
		}
	}

	return resp
}

func extractSourceHeader(section string) (string, string) {
	lines := strings.Split(strings.ReplaceAll(section, "\r\n", "\n"), "\n")
	src := ""
	start := 0
	for i, l := range lines {
		trimmed := strings.TrimSpace(l)
		if trimmed == "" {
			continue
		}
		if strings.HasPrefix(trimmed, "SRC=") {
			src = strings.TrimSpace(strings.TrimPrefix(trimmed, "SRC="))
			start = i + 1
			break
		}
		start = i
		break
	}
	return src, strings.Join(lines[start:], "\n")
}

func parseListeningPorts(src, body string) []ListeningPort {
	byPort := make(map[int]ListeningPort)
	switch src {
	case "ss":
		for _, line := range nonEmptyLines(body) {
			fields := strings.Fields(line)
			if len(fields) < 4 {
				continue
			}
			if strings.EqualFold(fields[0], "State") || strings.EqualFold(fields[0], "Netid") {
				continue
			}
			// ss -tlpnH columns: State Recv-Q Send-Q Local_Address:Port Peer_Address:Port [Process]
			if len(fields) < 5 {
				continue
			}
			lAddr, lPort, ok := splitHostPortNormalized(fields[3])
			if !ok || lPort <= 0 {
				continue
			}
			proc := ""
			if len(fields) >= 6 {
				proc = parseSSProcess(strings.Join(fields[5:], " "))
			}
			cur, exists := byPort[lPort]
			if !exists || (cur.Process == "" && proc != "") {
				byPort[lPort] = ListeningPort{Port: lPort, Address: lAddr, Process: proc}
			}
		}
	case "netstat":
		for _, line := range nonEmptyLines(body) {
			fields := strings.Fields(line)
			if len(fields) < 6 || !strings.HasPrefix(strings.ToLower(fields[0]), "tcp") {
				continue
			}
			lAddr, lPort, ok := splitHostPortNormalized(fields[3])
			if !ok || lPort <= 0 {
				continue
			}
			proc := ""
			if len(fields) >= 7 {
				proc = cleanNetstatProc(fields[6])
			}
			cur, exists := byPort[lPort]
			if !exists || (cur.Process == "" && proc != "") {
				byPort[lPort] = ListeningPort{Port: lPort, Address: lAddr, Process: proc}
			}
		}
	case "proc":
		for _, rec := range parseProcNetTCP(body) {
			if rec.state != "LISTEN" || rec.localPort <= 0 {
				continue
			}
			if _, exists := byPort[rec.localPort]; !exists {
				byPort[rec.localPort] = ListeningPort{Port: rec.localPort, Address: rec.localAddr}
			}
		}
	}

	out := make([]ListeningPort, 0, len(byPort))
	for _, item := range byPort {
		out = append(out, item)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].Port < out[j].Port
	})
	return out
}

func parseClientConnections(src, body string, targetPort int) []TCPClientInfo {
	var raw []TCPClientInfo
	switch src {
	case "ss":
		for _, line := range nonEmptyLines(body) {
			fields := strings.Fields(line)
			if len(fields) < 5 {
				continue
			}
			if strings.EqualFold(fields[0], "State") || strings.EqualFold(fields[0], "Netid") {
				continue
			}
			state := normalizeTCPState(fields[0])
			if state == "LISTEN" {
				continue
			}
			recvQ, _ := strconv.ParseInt(fields[1], 10, 64)
			sendQ, _ := strconv.ParseInt(fields[2], 10, 64)
			lAddr, lPort, okL := splitHostPortNormalized(fields[3])
			rAddr, rPort, okR := splitHostPortNormalized(fields[4])
			if !okL || !okR || lPort != targetPort || !isValidRemotePeer(rAddr, rPort) {
				continue
			}
			proc := ""
			if len(fields) >= 6 {
				proc = parseSSProcess(strings.Join(fields[5:], " "))
			}
			raw = append(raw, TCPClientInfo{
				Key:        SafeClientKey(rAddr, rPort, "endpoint"),
				RemoteIP:   rAddr,
				RemotePort: rPort,
				LocalAddr:  lAddr,
				LocalPort:  lPort,
				State:      state,
				RecvQ:      recvQ,
				SendQ:      sendQ,
				Process:    proc,
			})
		}
	case "netstat":
		for _, line := range nonEmptyLines(body) {
			fields := strings.Fields(line)
			if len(fields) < 6 || !strings.HasPrefix(strings.ToLower(fields[0]), "tcp") {
				continue
			}
			state := normalizeTCPState(fields[5])
			if state == "LISTEN" {
				continue
			}
			recvQ, _ := strconv.ParseInt(fields[1], 10, 64)
			sendQ, _ := strconv.ParseInt(fields[2], 10, 64)
			lAddr, lPort, okL := splitHostPortNormalized(fields[3])
			rAddr, rPort, okR := splitHostPortNormalized(fields[4])
			if !okL || !okR || lPort != targetPort || !isValidRemotePeer(rAddr, rPort) {
				continue
			}
			proc := ""
			if len(fields) >= 7 {
				proc = cleanNetstatProc(fields[6])
			}
			raw = append(raw, TCPClientInfo{
				Key:        SafeClientKey(rAddr, rPort, "endpoint"),
				RemoteIP:   rAddr,
				RemotePort: rPort,
				LocalAddr:  lAddr,
				LocalPort:  lPort,
				State:      state,
				RecvQ:      recvQ,
				SendQ:      sendQ,
				Process:    proc,
			})
		}
	case "proc":
		for _, rec := range parseProcNetTCP(body) {
			if rec.state == "LISTEN" || rec.localPort != targetPort || !isValidRemotePeer(rec.remoteAddr, rec.remotePort) {
				continue
			}
			raw = append(raw, TCPClientInfo{
				Key:        SafeClientKey(rec.remoteAddr, rec.remotePort, "endpoint"),
				RemoteIP:   rec.remoteAddr,
				RemotePort: rec.remotePort,
				LocalAddr:  rec.localAddr,
				LocalPort:  rec.localPort,
				State:      rec.state,
				RecvQ:      rec.recvQ,
				SendQ:      rec.sendQ,
			})
		}
	}

	// Deduplicate by (RemoteIP, RemotePort, LocalPort), preferring ESTABLISHED and non-empty process.
	dedup := make(map[string]TCPClientInfo, len(raw))
	for _, c := range raw {
		k := fmt.Sprintf("%s|%d|%d", c.RemoteIP, c.RemotePort, c.LocalPort)
		existing, ok := dedup[k]
		if !ok {
			dedup[k] = c
			continue
		}
		if existing.State != "ESTABLISHED" && c.State == "ESTABLISHED" {
			if c.Process == "" {
				c.Process = existing.Process
			}
			dedup[k] = c
		} else if existing.Process == "" && c.Process != "" {
			existing.Process = c.Process
			dedup[k] = existing
		}
	}

	out := make([]TCPClientInfo, 0, len(dedup))
	for _, c := range dedup {
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool {
		ei := out[i].State == "ESTABLISHED"
		ej := out[j].State == "ESTABLISHED"
		if ei != ej {
			return ei
		}
		if out[i].RemoteIP != out[j].RemoteIP {
			return out[i].RemoteIP < out[j].RemoteIP
		}
		return out[i].RemotePort < out[j].RemotePort
	})
	return out
}

func isValidRemotePeer(ip string, port int) bool {
	if port <= 0 || ip == "" || ip == "*" || ip == "0.0.0.0" || ip == "::" {
		return false
	}
	return net.ParseIP(ip) != nil
}

func normalizeTCPState(s string) string {
	u := strings.ToUpper(strings.TrimSpace(s))
	switch u {
	case "ESTAB":
		return "ESTABLISHED"
	case "SYN-SENT":
		return "SYN_SENT"
	case "SYN-RECV":
		return "SYN_RECV"
	case "FIN-WAIT-1":
		return "FIN_WAIT1"
	case "FIN-WAIT-2":
		return "FIN_WAIT2"
	case "TIME-WAIT":
		return "TIME_WAIT"
	case "CLOSE-WAIT":
		return "CLOSE_WAIT"
	case "LAST-ACK":
		return "LAST_ACK"
	default:
		return u
	}
}

func parseSSProcess(s string) string {
	m := ssProcRE.FindStringSubmatch(s)
	if len(m) == 3 {
		return fmt.Sprintf("%s (pid=%s)", m[1], m[2])
	}
	return ""
}

func cleanNetstatProc(s string) string {
	s = strings.TrimSpace(s)
	if s == "-" || s == "" {
		return ""
	}
	if netstatProcRE.MatchString(s) {
		parts := strings.SplitN(s, "/", 2)
		return fmt.Sprintf("%s (pid=%s)", parts[1], parts[0])
	}
	return s
}

func splitHostPortNormalized(raw string) (string, int, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", 0, false
	}
	// Strip surrounding brackets around IPv4-mapped IPv6 like [::ffff:1.2.3.4]:54321
	lastColon := strings.LastIndexByte(raw, ':')
	if lastColon <= 0 || lastColon == len(raw)-1 {
		return "", 0, false
	}
	host := raw[:lastColon]
	portStr := raw[lastColon+1:]
	port, err := strconv.Atoi(portStr)
	if err != nil || port < 0 || port > 65535 {
		return "", 0, false
	}
	host = strings.TrimPrefix(host, "[")
	host = strings.TrimSuffix(host, "]")
	if idx := strings.IndexByte(host, '%'); idx >= 0 {
		host = host[:idx]
	}
	if host == "*" || host == "" {
		return "*", port, true
	}
	if parsed := net.ParseIP(host); parsed != nil {
		if v4 := parsed.To4(); v4 != nil {
			host = v4.String()
		} else {
			host = parsed.String()
		}
	}
	return host, port, true
}

type procTCPRecord struct {
	localAddr  string
	localPort  int
	remoteAddr string
	remotePort int
	state      string
	recvQ      int64
	sendQ      int64
}

func parseProcNetTCP(body string) []procTCPRecord {
	parts := strings.Split(body, "---TCP6---")
	var out []procTCPRecord
	if len(parts) >= 1 {
		out = append(out, parseProcNetTCPTable(parts[0], false)...)
	}
	if len(parts) >= 2 {
		out = append(out, parseProcNetTCPTable(parts[1], true)...)
	}
	return out
}

func parseProcNetTCPTable(table string, isV6 bool) []procTCPRecord {
	var out []procTCPRecord
	for _, line := range nonEmptyLines(table) {
		fields := strings.Fields(line)
		if len(fields) < 5 || strings.EqualFold(fields[0], "sl") {
			continue
		}
		lAddr, lPort, okL := decodeProcHexAddrPort(fields[1], isV6)
		rAddr, rPort, okR := decodeProcHexAddrPort(fields[2], isV6)
		if !okL || !okR {
			continue
		}
		state := decodeProcTCPState(fields[3])
		var sendQ, recvQ int64
		if qParts := strings.SplitN(fields[4], ":", 2); len(qParts) == 2 {
			sendQ, _ = strconv.ParseInt(qParts[0], 16, 64)
			recvQ, _ = strconv.ParseInt(qParts[1], 16, 64)
		}
		out = append(out, procTCPRecord{
			localAddr:  lAddr,
			localPort:  lPort,
			remoteAddr: rAddr,
			remotePort: rPort,
			state:      state,
			recvQ:      recvQ,
			sendQ:      sendQ,
		})
	}
	return out
}

func decodeProcHexAddrPort(hexAddrPort string, isV6 bool) (string, int, bool) {
	parts := strings.SplitN(strings.TrimSpace(hexAddrPort), ":", 2)
	if len(parts) != 2 {
		return "", 0, false
	}
	port64, err := strconv.ParseInt(parts[1], 16, 32)
	if err != nil {
		return "", 0, false
	}
	raw, err := hex.DecodeString(parts[0])
	if err != nil {
		return "", 0, false
	}
	if !isV6 && len(raw) == 4 {
		ip := net.IP{raw[3], raw[2], raw[1], raw[0]}
		return ip.String(), int(port64), true
	}
	if isV6 && len(raw) == 16 {
		// Linux /proc/net/tcp6 stores 4 little-endian 32-bit words.
		var buf [16]byte
		for w := 0; w < 4; w++ {
			val := binary.LittleEndian.Uint32(raw[w*4 : (w+1)*4])
			binary.BigEndian.PutUint32(buf[w*4:(w+1)*4], val)
		}
		ip := net.IP(buf[:])
		if v4 := ip.To4(); v4 != nil {
			return v4.String(), int(port64), true
		}
		return ip.String(), int(port64), true
	}
	return "", 0, false
}

func decodeProcTCPState(hexState string) string {
	switch strings.ToUpper(strings.TrimSpace(hexState)) {
	case "01":
		return "ESTABLISHED"
	case "02":
		return "SYN_SENT"
	case "03":
		return "SYN_RECV"
	case "04":
		return "FIN_WAIT1"
	case "05":
		return "FIN_WAIT2"
	case "06":
		return "TIME_WAIT"
	case "07":
		return "CLOSE"
	case "08":
		return "CLOSE_WAIT"
	case "09":
		return "LAST_ACK"
	case "0A":
		return "LISTEN"
	case "0B":
		return "CLOSING"
	default:
		return hexState
	}
}

// SafeClientKey produces a URL- and filename-safe canonical identifier for a client target.
func SafeClientKey(ip string, port int, matchMode string) string {
	cleanIP := strings.NewReplacer(":", "-", "/", "_", " ", "").Replace(strings.TrimSpace(ip))
	if strings.EqualFold(strings.TrimSpace(matchMode), "ip") {
		return cleanIP
	}
	return fmt.Sprintf("%s_%d", cleanIP, port)
}

// NormalizeIPString parses and normalizes an IPv4/IPv6 (and IPv4-mapped IPv6) string.
func NormalizeIPString(raw string) (string, bool) {
	s := strings.TrimSpace(raw)
	s = strings.TrimPrefix(s, "[")
	s = strings.TrimSuffix(s, "]")
	if idx := strings.IndexByte(s, '%'); idx >= 0 {
		s = s[:idx]
	}
	ip := net.ParseIP(s)
	if ip == nil {
		return "", false
	}
	if v4 := ip.To4(); v4 != nil {
		return v4.String(), true
	}
	return ip.String(), true
}

// NormalizeAndValidateMultiCaptureConfig validates and canonicalizes MultiCaptureConfig in-place.
func NormalizeAndValidateMultiCaptureConfig(cfg *MultiCaptureConfig) error {
	if cfg == nil {
		return errors.New("config is required")
	}
	if cfg.ServerID == 0 {
		return errors.New("serverId is required")
	}
	if cfg.Port < 1 || cfg.Port > 65535 {
		return errors.New("port must be between 1 and 65535")
	}
	iface := strings.TrimSpace(cfg.Interface)
	if iface != "" && !validInterfaceRE.MatchString(iface) {
		return errors.New("invalid network interface name")
	}
	if iface == "" {
		iface = "any"
	}
	cfg.Interface = iface

	mode := strings.ToLower(strings.TrimSpace(cfg.MatchMode))
	if mode == "" {
		mode = "endpoint"
	}
	if mode != "endpoint" && mode != "ip" {
		return errors.New("matchMode must be 'endpoint' or 'ip'")
	}
	cfg.MatchMode = mode

	if cfg.Snaplen < 0 || cfg.Snaplen > 262144 {
		return errors.New("snaplen must be between 0 and 262144")
	}
	if len(cfg.Clients) == 0 {
		return errors.New("at least one TCP client must be selected")
	}
	if len(cfg.Clients) > 100 {
		return errors.New("at most 100 TCP clients can be selected at once")
	}

	seen := make(map[string]struct{}, len(cfg.Clients))
	normalized := make([]MultiCaptureClientTarget, 0, len(cfg.Clients))
	for _, c := range cfg.Clients {
		normIP, ok := NormalizeIPString(c.RemoteIP)
		if !ok {
			return fmt.Errorf("invalid client remote IP: %q", c.RemoteIP)
		}
		port := c.RemotePort
		if mode == "endpoint" {
			if port < 1 || port > 65535 {
				return fmt.Errorf("invalid remotePort %d for client %s", port, normIP)
			}
		} else {
			port = 0
		}
		key := SafeClientKey(normIP, port, mode)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		normalized = append(normalized, MultiCaptureClientTarget{
			Key:        key,
			RemoteIP:   normIP,
			RemotePort: port,
			Label:      strings.TrimSpace(c.Label),
		})
	}
	if len(normalized) == 0 {
		return errors.New("no valid TCP clients selected")
	}
	cfg.Clients = normalized
	return nil
}

// BuildMultiTcpdumpCommand constructs the remote tcpdump command for multi-client demux capture.
func BuildMultiTcpdumpCommand(cfg MultiCaptureConfig, env ServerEnvInfo) (baseCmd string, displayCmd string) {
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
	args = append(args, "-w", "-")

	bpf := fmt.Sprintf("tcp and port %d", cfg.Port)
	if len(cfg.Clients) > 0 && len(cfg.Clients) <= 20 {
		var clauses []string
		for _, c := range cfg.Clients {
			if cfg.MatchMode == "ip" {
				clauses = append(clauses, fmt.Sprintf("host %s", c.RemoteIP))
			} else {
				clauses = append(clauses, fmt.Sprintf("(host %s and port %d)", c.RemoteIP, c.RemotePort))
			}
		}
		candidate := fmt.Sprintf("tcp and port %d and (%s)", cfg.Port, strings.Join(clauses, " or "))
		if len(candidate) <= 900 {
			bpf = candidate
		}
	}
	args = append(args, ShellQuote(bpf))

	baseCmd = strings.Join(args, " ")
	displayCmd = baseCmd
	if !env.IsRoot && env.CanSudo {
		baseCmd = "sudo -n " + baseCmd
		displayCmd = "sudo " + displayCmd
	}
	return baseCmd, displayCmd
}
