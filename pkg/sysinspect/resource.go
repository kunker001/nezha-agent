package sysinspect

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
)

// CPUCoreStat holds percentage breakdown for one logical CPU core.
type CPUCoreStat struct {
	Core   string  `json:"core"`
	Usage  float64 `json:"usage"`
	User   float64 `json:"user"`
	System float64 `json:"system"`
	IOWait float64 `json:"iowait"`
}

// CPUUsageInfo holds overall and per-core CPU metrics from /proc/stat & /proc/loadavg.
type CPUUsageInfo struct {
	Model        string        `json:"model"`
	Cores        int           `json:"cores"`
	MHz          float64       `json:"mhz"`
	UsagePercent float64       `json:"usagePercent"`
	UserPercent  float64       `json:"userPercent"`
	SysPercent   float64       `json:"sysPercent"`
	NicePercent  float64       `json:"nicePercent"`
	IOWaitPct    float64       `json:"iowaitPercent"`
	IRQPercent   float64       `json:"irqPercent"`
	StealPercent float64       `json:"stealPercent"`
	IdlePercent  float64       `json:"idlePercent"`
	Load1        float64       `json:"load1"`
	Load5        float64       `json:"load5"`
	Load15       float64       `json:"load15"`
	RunningProcs int           `json:"runningProcs"`
	TotalProcs   int           `json:"totalProcs"`
	UptimeSec    int64         `json:"uptimeSec"`
	PerCore      []CPUCoreStat `json:"perCore"`
}

// MemoryUsageInfo holds detailed memory & swap statistics from /proc/meminfo.
type MemoryUsageInfo struct {
	TotalBytes       int64   `json:"totalBytes"`
	UsedBytes        int64   `json:"usedBytes"`
	AvailableBytes   int64   `json:"availableBytes"`
	FreeBytes        int64   `json:"freeBytes"`
	BuffersBytes     int64   `json:"buffersBytes"`
	CachedBytes      int64   `json:"cachedBytes"`
	SlabBytes        int64   `json:"slabBytes"`
	SReclaimable     int64   `json:"sReclaimable"`
	SUnreclaim       int64   `json:"sUnreclaim"`
	SharedBytes      int64   `json:"sharedBytes"`
	UsedPercent      float64 `json:"usedPercent"`
	SwapTotalBytes   int64   `json:"swapTotalBytes"`
	SwapUsedBytes    int64   `json:"swapUsedBytes"`
	SwapFreeBytes    int64   `json:"swapFreeBytes"`
	SwapUsedPercent  float64 `json:"swapUsedPercent"`
}

// ProcessUsage describes a single process from ps.
type ProcessUsage struct {
	PID        int     `json:"pid"`
	User       string  `json:"user"`
	Name       string  `json:"name"`
	Command    string  `json:"command"`
	State      string  `json:"state"`
	CPUPercent float64 `json:"cpuPercent"`
	MemPercent float64 `json:"memPercent"`
	RSSBytes   int64   `json:"rssBytes"`
	VSZBytes   int64   `json:"vszBytes"`
	Elapsed    string  `json:"elapsed"`
}

// ResourceSnapshot aggregates real-time CPU, memory, and top process usage.
type ResourceSnapshot struct {
	ServerID        uint64          `json:"serverId"`
	ServerName      string          `json:"serverName"`
	Timestamp       int64           `json:"timestamp"`
	CPU             CPUUsageInfo    `json:"cpu"`
	Memory          MemoryUsageInfo `json:"memory"`
	TopCPUProcesses []ProcessUsage  `json:"topCpuProcesses"`
	TopMemProcesses []ProcessUsage  `json:"topMemProcesses"`
}

// BuildResourceInspectScript builds a POSIX script sampling /proc/stat twice,
// reading /proc/meminfo, /proc/loadavg, /proc/uptime, /proc/cpuinfo, and top processes.
func BuildResourceInspectScript(topN, sampleMs int) string {
	if topN <= 0 {
		topN = 30
	}
	if topN < 5 {
		topN = 5
	}
	if topN > 100 {
		topN = 100
	}
	if sampleMs < 100 {
		sampleMs = 100
	}
	if sampleMs > 1500 {
		sampleMs = 1500
	}
	sleepArg := fmt.Sprintf("0.%03d", sampleMs)
	if sampleMs >= 1000 {
		sleepArg = fmt.Sprintf("%.3f", float64(sampleMs)/1000.0)
	}

	var b strings.Builder
	b.WriteString("export LC_ALL=C\n")
	b.WriteString("echo \"===STAT1===\"\n")
	b.WriteString("grep '^cpu' /proc/stat 2>/dev/null || true\n")
	b.WriteString(fmt.Sprintf("sleep %s 2>/dev/null || sleep 1\n", sleepArg))
	b.WriteString("echo \"===STAT2===\"\n")
	b.WriteString("grep '^cpu' /proc/stat 2>/dev/null || true\n")
	b.WriteString("echo \"===MEMINFO===\"\n")
	b.WriteString("cat /proc/meminfo 2>/dev/null || true\n")
	b.WriteString("echo \"===LOADAVG===\"\n")
	b.WriteString("cat /proc/loadavg 2>/dev/null || true\n")
	b.WriteString("echo \"===UPTIME===\"\n")
	b.WriteString("cat /proc/uptime 2>/dev/null || true\n")
	b.WriteString("echo \"===CPUINFO===\"\n")
	b.WriteString("grep -m 1 '^model name' /proc/cpuinfo 2>/dev/null || true\n")
	b.WriteString("grep -m 1 '^cpu MHz' /proc/cpuinfo 2>/dev/null || true\n")
	b.WriteString("nproc 2>/dev/null || grep -c '^processor' /proc/cpuinfo 2>/dev/null || echo 1\n")
	b.WriteString("echo \"===TOP_CPU===\"\n")
	b.WriteString(fmt.Sprintf("if ps -eo pid,user,pcpu,pmem,rss,vsz,stat,etime,comm,args --no-headers >/dev/null 2>&1; then\n"+
		"  echo \"FMT=PROCPS\"\n"+
		"  ps -eo pid=,user:24=,pcpu=,pmem=,rss=,vsz=,stat=,etime=,comm=,args= --sort=-pcpu 2>/dev/null | head -n %d\n"+
		"else\n"+
		"  echo \"FMT=SIMPLE\"\n"+
		"  ps -o pid,user,rss,vsz,stat,comm 2>/dev/null | head -n %d\n"+
		"fi\n", topN, topN+1))
	b.WriteString("echo \"===TOP_MEM===\"\n")
	b.WriteString(fmt.Sprintf("if ps -eo pid,user,pcpu,pmem,rss,vsz,stat,etime,comm,args --no-headers >/dev/null 2>&1; then\n"+
		"  echo \"FMT=PROCPS\"\n"+
		"  ps -eo pid=,user:24=,pcpu=,pmem=,rss=,vsz=,stat=,etime=,comm=,args= --sort=-rss 2>/dev/null | head -n %d\n"+
		"else\n"+
		"  echo \"FMT=SIMPLE\"\n"+
		"  ps -o pid,user,rss,vsz,stat,comm 2>/dev/null | head -n %d\n"+
		"fi\n", topN, topN+1))
	return b.String()
}

type procStatSample struct {
	user, nice, system, idle, iowait, irq, softirq, steal uint64
}

func (p procStatSample) total() uint64 {
	return p.user + p.nice + p.system + p.idle + p.iowait + p.irq + p.softirq + p.steal
}

func parseProcStatLines(section string) map[string]procStatSample {
	out := make(map[string]procStatSample)
	for _, line := range nonEmptyLines(section) {
		fields := strings.Fields(line)
		if len(fields) < 5 || !strings.HasPrefix(fields[0], "cpu") {
			continue
		}
		var vals [8]uint64
		for i := 0; i < 8 && i+1 < len(fields); i++ {
			vals[i], _ = strconv.ParseUint(fields[i+1], 10, 64)
		}
		out[fields[0]] = procStatSample{
			user:    vals[0],
			nice:    vals[1],
			system:  vals[2],
			idle:    vals[3],
			iowait:  vals[4],
			irq:     vals[5],
			softirq: vals[6],
			steal:   vals[7],
		}
	}
	return out
}

func computeCPUDelta(s1, s2 procStatSample) (usage, user, nice, sys, iowait, irq, steal, idle float64) {
	t1 := s1.total()
	t2 := s2.total()
	if t2 <= t1 {
		return 0, 0, 0, 0, 0, 0, 0, 100
	}
	dt := float64(t2 - t1)
	dUser := float64(s2.user - s1.user)
	dNice := float64(s2.nice - s1.nice)
	dSys := float64(s2.system - s1.system)
	dIdle := float64(s2.idle - s1.idle)
	dIOWait := float64(s2.iowait - s1.iowait)
	dIRQ := float64((s2.irq + s2.softirq) - (s1.irq + s1.softirq))
	dSteal := float64(s2.steal - s1.steal)

	user = clampPct(dUser * 100.0 / dt)
	nice = clampPct(dNice * 100.0 / dt)
	sys = clampPct(dSys * 100.0 / dt)
	iowait = clampPct(dIOWait * 100.0 / dt)
	irq = clampPct(dIRQ * 100.0 / dt)
	steal = clampPct(dSteal * 100.0 / dt)
	idle = clampPct((dIdle + dIOWait) * 100.0 / dt)
	usage = clampPct((dt - dIdle - dIOWait) * 100.0 / dt)
	return usage, user, nice, sys, iowait, irq, steal, idle
}

func clampPct(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 100 {
		return 100
	}
	return v
}

// ParseResourceSnapshot parses stdout of BuildResourceInspectScript into ResourceSnapshot.
func ParseResourceSnapshot(out string, serverID uint64, serverName string) ResourceSnapshot {
	sections := splitSections(out)
	snap := ResourceSnapshot{
		ServerID:        serverID,
		ServerName:      serverName,
		Timestamp:       time.Now().UnixMilli(),
		TopCPUProcesses: []ProcessUsage{},
		TopMemProcesses: []ProcessUsage{},
		CPU: CPUUsageInfo{
			PerCore: []CPUCoreStat{},
		},
	}

	// CPU stats
	stat1 := parseProcStatLines(sections["STAT1"])
	stat2 := parseProcStatLines(sections["STAT2"])
	if s1, ok1 := stat1["cpu"]; ok1 {
		if s2, ok2 := stat2["cpu"]; ok2 {
			u, usr, nice, sys, iow, irq, stl, idl := computeCPUDelta(s1, s2)
			snap.CPU.UsagePercent = u
			snap.CPU.UserPercent = usr
			snap.CPU.NicePercent = nice
			snap.CPU.SysPercent = sys
			snap.CPU.IOWaitPct = iow
			snap.CPU.IRQPercent = irq
			snap.CPU.StealPercent = stl
			snap.CPU.IdlePercent = idl
		}
	}

	type corePair struct {
		idx  int
		stat CPUCoreStat
	}
	var cores []corePair
	for name, s2 := range stat2 {
		if name == "cpu" || !strings.HasPrefix(name, "cpu") {
			continue
		}
		s1, ok1 := stat1[name]
		if !ok1 {
			continue
		}
		idx, err := strconv.Atoi(strings.TrimPrefix(name, "cpu"))
		if err != nil {
			continue
		}
		u, usr, _, sys, iow, _, _, _ := computeCPUDelta(s1, s2)
		cores = append(cores, corePair{
			idx: idx,
			stat: CPUCoreStat{
				Core:   name,
				Usage:  u,
				User:   usr,
				System: sys,
				IOWait: iow,
			},
		})
	}
	sort.Slice(cores, func(i, j int) bool { return cores[i].idx < cores[j].idx })
	for _, c := range cores {
		snap.CPU.PerCore = append(snap.CPU.PerCore, c.stat)
	}

	// CPU info
	for _, line := range nonEmptyLines(sections["CPUINFO"]) {
		lower := strings.ToLower(line)
		if strings.HasPrefix(lower, "model name") {
			if idx := strings.IndexByte(line, ':'); idx >= 0 {
				snap.CPU.Model = strings.TrimSpace(line[idx+1:])
			}
		} else if strings.HasPrefix(lower, "cpu mhz") {
			if idx := strings.IndexByte(line, ':'); idx >= 0 {
				snap.CPU.MHz, _ = strconv.ParseFloat(strings.TrimSpace(line[idx+1:]), 64)
			}
		} else if n, err := strconv.Atoi(strings.TrimSpace(line)); err == nil && n > 0 {
			snap.CPU.Cores = n
		}
	}
	if snap.CPU.Cores == 0 && len(snap.CPU.PerCore) > 0 {
		snap.CPU.Cores = len(snap.CPU.PerCore)
	}

	// Loadavg & uptime
	if loadFields := strings.Fields(sections["LOADAVG"]); len(loadFields) >= 4 {
		snap.CPU.Load1, _ = strconv.ParseFloat(loadFields[0], 64)
		snap.CPU.Load5, _ = strconv.ParseFloat(loadFields[1], 64)
		snap.CPU.Load15, _ = strconv.ParseFloat(loadFields[2], 64)
		if pParts := strings.SplitN(loadFields[3], "/", 2); len(pParts) == 2 {
			snap.CPU.RunningProcs, _ = strconv.Atoi(pParts[0])
			snap.CPU.TotalProcs, _ = strconv.Atoi(pParts[1])
		}
	}
	if upFields := strings.Fields(sections["UPTIME"]); len(upFields) >= 1 {
		if f, err := strconv.ParseFloat(upFields[0], 64); err == nil {
			snap.CPU.UptimeSec = int64(f)
		}
	}

	// Memory info (/proc/meminfo values are in KiB)
	memKB := make(map[string]int64)
	for _, line := range nonEmptyLines(sections["MEMINFO"]) {
		idx := strings.IndexByte(line, ':')
		if idx <= 0 {
			continue
		}
		key := strings.TrimSpace(line[:idx])
		fields := strings.Fields(line[idx+1:])
		if len(fields) == 0 {
			continue
		}
		val, err := strconv.ParseInt(fields[0], 10, 64)
		if err == nil {
			memKB[key] = val
		}
	}
	hasMemAvailable := false
	if _, ok := memKB["MemAvailable"]; ok {
		hasMemAvailable = true
	}

	totalB := memKB["MemTotal"] * 1024
	freeB := memKB["MemFree"] * 1024
	buffersB := memKB["Buffers"] * 1024
	cachedB := memKB["Cached"] * 1024
	slabB := memKB["Slab"] * 1024
	sReclaimB := memKB["SReclaimable"] * 1024
	sUnreclaimB := memKB["SUnreclaim"] * 1024
	sharedB := memKB["Shmem"] * 1024

	var availB int64
	if hasMemAvailable {
		availB = memKB["MemAvailable"] * 1024
	} else {
		availB = freeB + buffersB + cachedB + sReclaimB
		if availB > totalB {
			availB = totalB
		}
	}
	usedB := totalB - availB
	if usedB < 0 {
		usedB = 0
	}
	usedPct := 0.0
	if totalB > 0 {
		usedPct = float64(usedB) * 100.0 / float64(totalB)
	}

	swapTotalB := memKB["SwapTotal"] * 1024
	swapFreeB := memKB["SwapFree"] * 1024
	swapUsedB := swapTotalB - swapFreeB
	if swapUsedB < 0 {
		swapUsedB = 0
	}
	swapPct := 0.0
	if swapTotalB > 0 {
		swapPct = float64(swapUsedB) * 100.0 / float64(swapTotalB)
	}

	snap.Memory = MemoryUsageInfo{
		TotalBytes:      totalB,
		UsedBytes:       usedB,
		AvailableBytes:  availB,
		FreeBytes:       freeB,
		BuffersBytes:    buffersB,
		CachedBytes:     cachedB,
		SlabBytes:       slabB,
		SReclaimable:    sReclaimB,
		SUnreclaim:      sUnreclaimB,
		SharedBytes:     sharedB,
		UsedPercent:     usedPct,
		SwapTotalBytes:  swapTotalB,
		SwapUsedBytes:   swapUsedB,
		SwapFreeBytes:   swapFreeB,
		SwapUsedPercent: swapPct,
	}

	snap.TopCPUProcesses = parseProcessList(sections["TOP_CPU"], totalB)
	snap.TopMemProcesses = parseProcessList(sections["TOP_MEM"], totalB)
	return snap
}

func parseProcessList(section string, memTotalBytes int64) []ProcessUsage {
	lines := nonEmptyLines(section)
	if len(lines) == 0 {
		return []ProcessUsage{}
	}
	fmtMode := "PROCPS"
	start := 0
	if strings.HasPrefix(lines[0], "FMT=") {
		fmtMode = strings.TrimPrefix(lines[0], "FMT=")
		start = 1
	}

	out := make([]ProcessUsage, 0, len(lines)-start)
	for _, line := range lines[start:] {
		fields := strings.Fields(line)
		if fmtMode == "PROCPS" {
			if len(fields) < 9 {
				continue
			}
			pid, err := strconv.Atoi(fields[0])
			if err != nil {
				continue
			}
			pcpu, _ := strconv.ParseFloat(fields[2], 64)
			pmem, _ := strconv.ParseFloat(fields[3], 64)
			rssKB, _ := strconv.ParseInt(fields[4], 10, 64)
			vszKB, _ := strconv.ParseInt(fields[5], 10, 64)
			cmd := strings.Join(fields[9:], " ")
			if cmd == "" {
				cmd = fields[8]
			}
			out = append(out, ProcessUsage{
				PID:        pid,
				User:       fields[1],
				CPUPercent: pcpu,
				MemPercent: pmem,
				RSSBytes:   rssKB * 1024,
				VSZBytes:   vszKB * 1024,
				State:      fields[6],
				Elapsed:    fields[7],
				Name:       fields[8],
				Command:    cmd,
			})
		} else {
			if len(fields) < 6 || strings.EqualFold(fields[0], "PID") {
				continue
			}
			pid, err := strconv.Atoi(fields[0])
			if err != nil {
				continue
			}
			rssKB, _ := strconv.ParseInt(fields[2], 10, 64)
			vszKB, _ := strconv.ParseInt(fields[3], 10, 64)
			rssB := rssKB * 1024
			pmem := 0.0
			if memTotalBytes > 0 && rssB > 0 {
				pmem = float64(rssB) * 100.0 / float64(memTotalBytes)
			}
			cmd := strings.Join(fields[5:], " ")
			out = append(out, ProcessUsage{
				PID:        pid,
				User:       fields[1],
				RSSBytes:   rssB,
				VSZBytes:   vszKB * 1024,
				MemPercent: pmem,
				State:      fields[4],
				Name:       fields[5],
				Command:    cmd,
			})
		}
	}
	return out
}
