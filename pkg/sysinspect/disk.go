package sysinspect

import (
	"errors"
	"fmt"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

// DiskPartition represents one mounted filesystem and its space/inode statistics.
type DiskPartition struct {
	Device       string  `json:"device"`
	FSType       string  `json:"fsType"`
	MountPoint   string  `json:"mountPoint"`
	TotalBytes   int64   `json:"totalBytes"`
	UsedBytes    int64   `json:"usedBytes"`
	AvailBytes   int64   `json:"availBytes"`
	UsedPercent  float64 `json:"usedPercent"`
	InodesTotal  int64   `json:"inodesTotal"`
	InodesUsed   int64   `json:"inodesUsed"`
	InodesAvail  int64   `json:"inodesAvail"`
	InodePercent float64 `json:"inodePercent"`
	IsVirtual    bool    `json:"isVirtual"`
}

// DiskOverview summarizes disk partitions on a remote host.
type DiskOverview struct {
	ServerID         uint64          `json:"serverId"`
	ServerName       string          `json:"serverName"`
	TotalBytes       int64           `json:"totalBytes"`
	UsedBytes        int64           `json:"usedBytes"`
	AvailBytes       int64           `json:"availBytes"`
	UsedPercent      float64         `json:"usedPercent"`
	Partitions       []DiskPartition `json:"partitions"`
	VirtualCount     int             `json:"virtualCount"`
	PhysicalCount    int             `json:"physicalCount"`
}

// DiskDirEntry represents an immediate child directory or file in a directory analysis.
type DiskDirEntry struct {
	Name      string  `json:"name"`
	Path      string  `json:"path"`
	SizeBytes int64   `json:"sizeBytes"`
	Percent   float64 `json:"percent"`
	Type      string  `json:"type"` // "dir" | "file" | "link" | "other"
	ModTime   int64   `json:"modTime"`
	Mode      string  `json:"mode"`
}

// DiskDirAnalysis holds the disk usage breakdown for a directory.
type DiskDirAnalysis struct {
	ServerID   uint64         `json:"serverId"`
	Path       string         `json:"path"`
	ParentPath string         `json:"parentPath"`
	TotalBytes int64          `json:"totalBytes"`
	Entries    []DiskDirEntry `json:"entries"`
	Truncated  bool           `json:"truncated"`
	DurationMs int64          `json:"durationMs"`
	ScannedAt  int64          `json:"scannedAt,omitempty"`
	FromCache  bool           `json:"fromCache,omitempty"`
}

// LargeFileEntry represents a single large file found during scanning.
type LargeFileEntry struct {
	Path      string `json:"path"`
	Name      string `json:"name"`
	Dir       string `json:"dir"`
	Extension string `json:"extension"`
	SizeBytes int64  `json:"sizeBytes"`
	ModTime   int64  `json:"modTime"`
}

// FileExtStat aggregates count and total size by file extension.
type FileExtStat struct {
	Extension  string `json:"extension"`
	Count      int    `json:"count"`
	TotalBytes int64  `json:"totalBytes"`
}

// LargeFilesResult contains matched large files and extension summary.
type LargeFilesResult struct {
	ServerID    uint64           `json:"serverId"`
	Path        string           `json:"path"`
	MinSizeMB   int              `json:"minSizeMB"`
	TotalFound  int              `json:"totalFound"`
	TotalBytes  int64            `json:"totalBytes"`
	Files       []LargeFileEntry `json:"files"`
	ByExtension []FileExtStat    `json:"byExtension"`
	DurationMs  int64            `json:"durationMs"`
	ScannedAt   int64            `json:"scannedAt,omitempty"`
	FromCache   bool             `json:"fromCache,omitempty"`
}

// DiskOverviewScript gathers filesystem and inode usage via POSIX df.
const DiskOverviewScript = `export LC_ALL=C
echo "===DF_BYTES==="
if df -B1 -P -T >/dev/null 2>&1; then
  echo "FMT=GNU"
  df -B1 -P -T 2>/dev/null
else
  echo "FMT=KB"
  df -k -P 2>/dev/null
fi
echo "===DF_INODES==="
df -i -P 2>/dev/null || true
`

var virtualFSTypes = map[string]bool{
	"tmpfs":      true,
	"devtmpfs":   true,
	"squashfs":   true,
	"overlay":    true,
	"proc":       true,
	"sysfs":      true,
	"cgroup":     true,
	"cgroup2":    true,
	"devpts":     true,
	"ramfs":      true,
	"autofs":     true,
	"nsfs":       true,
	"fusectl":    true,
	"pstore":     true,
	"mqueue":     true,
	"hugetlbfs":  true,
	"debugfs":    true,
	"tracefs":    true,
	"securityfs": true,
	"configfs":   true,
	"binfmt_misc": true,
	"rpc_pipefs": true,
	"efivarfs":   true,
}

// ShellQuote safely single-quotes a string for POSIX sh.
func ShellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

// SanitizeRemotePath validates and cleans a remote POSIX directory path.
func SanitizeRemotePath(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "/", nil
	}
	if len(trimmed) > 1024 {
		return "", errors.New("path too long (max 1024 chars)")
	}
	if strings.ContainsAny(trimmed, "\x00\r\n") {
		return "", errors.New("path contains invalid control characters")
	}
	cleaned := path.Clean(trimmed)
	if !strings.HasPrefix(cleaned, "/") {
		return "", errors.New("path must be absolute (start with /)")
	}
	return cleaned, nil
}

// ParseDiskOverview parses the stdout of DiskOverviewScript.
func ParseDiskOverview(out string, serverID uint64, serverName string) DiskOverview {
	sections := splitSections(out)
	overview := DiskOverview{
		ServerID:   serverID,
		ServerName: serverName,
		Partitions: []DiskPartition{},
	}

	inodesByMount := make(map[string][3]int64)
	for _, line := range nonEmptyLines(sections["DF_INODES"]) {
		fields := strings.Fields(line)
		if len(fields) < 6 || strings.EqualFold(fields[0], "Filesystem") {
			continue
		}
		mount := strings.Join(fields[5:], " ")
		iTotal, _ := strconv.ParseInt(fields[1], 10, 64)
		iUsed, _ := strconv.ParseInt(fields[2], 10, 64)
		iAvail, _ := strconv.ParseInt(fields[3], 10, 64)
		inodesByMount[mount] = [3]int64{iTotal, iUsed, iAvail}
	}

	dfLines := nonEmptyLines(sections["DF_BYTES"])
	isGNU := false
	startIdx := 0
	if len(dfLines) > 0 && strings.HasPrefix(dfLines[0], "FMT=") {
		isGNU = strings.TrimPrefix(dfLines[0], "FMT=") == "GNU"
		startIdx = 1
	}

	seenPhysicalDev := make(map[string]bool)
	for _, line := range dfLines[startIdx:] {
		fields := strings.Fields(line)
		if len(fields) < 6 || strings.EqualFold(fields[0], "Filesystem") {
			continue
		}
		var dev, fsType, mount string
		var totalB, usedB, availB int64
		if isGNU && len(fields) >= 7 {
			dev = fields[0]
			fsType = strings.ToLower(fields[1])
			totalB, _ = strconv.ParseInt(fields[2], 10, 64)
			usedB, _ = strconv.ParseInt(fields[3], 10, 64)
			availB, _ = strconv.ParseInt(fields[4], 10, 64)
			mount = strings.Join(fields[6:], " ")
		} else {
			dev = fields[0]
			tKB, _ := strconv.ParseInt(fields[1], 10, 64)
			uKB, _ := strconv.ParseInt(fields[2], 10, 64)
			aKB, _ := strconv.ParseInt(fields[3], 10, 64)
			totalB = tKB * 1024
			usedB = uKB * 1024
			availB = aKB * 1024
			mount = strings.Join(fields[5:], " ")
		}

		isVirtual := isVirtualPartition(dev, fsType, mount)
		usedPct := 0.0
		if totalB > 0 {
			usedPct = float64(usedB) * 100.0 / float64(totalB)
		} else if usedB+availB > 0 {
			usedPct = float64(usedB) * 100.0 / float64(usedB+availB)
		}

		inodes := inodesByMount[mount]
		inodePct := 0.0
		if inodes[0] > 0 {
			inodePct = float64(inodes[1]) * 100.0 / float64(inodes[0])
		}

		part := DiskPartition{
			Device:       dev,
			FSType:       fsType,
			MountPoint:   mount,
			TotalBytes:   totalB,
			UsedBytes:    usedB,
			AvailBytes:   availB,
			UsedPercent:  usedPct,
			InodesTotal:  inodes[0],
			InodesUsed:   inodes[1],
			InodesAvail:  inodes[2],
			InodePercent: inodePct,
			IsVirtual:    isVirtual,
		}
		overview.Partitions = append(overview.Partitions, part)
		if isVirtual {
			overview.VirtualCount++
		} else {
			overview.PhysicalCount++
			if !seenPhysicalDev[dev] {
				seenPhysicalDev[dev] = true
				overview.TotalBytes += totalB
				overview.UsedBytes += usedB
				overview.AvailBytes += availB
			}
		}
	}

	if overview.TotalBytes > 0 {
		overview.UsedPercent = float64(overview.UsedBytes) * 100.0 / float64(overview.TotalBytes)
	}

	sort.Slice(overview.Partitions, func(i, j int) bool {
		if overview.Partitions[i].IsVirtual != overview.Partitions[j].IsVirtual {
			return !overview.Partitions[i].IsVirtual
		}
		if overview.Partitions[i].MountPoint == "/" {
			return true
		}
		if overview.Partitions[j].MountPoint == "/" {
			return false
		}
		return overview.Partitions[i].TotalBytes > overview.Partitions[j].TotalBytes
	})

	return overview
}

func isVirtualPartition(dev, fsType, mount string) bool {
	if fsType != "" && virtualFSTypes[strings.ToLower(fsType)] {
		return true
	}
	if virtualFSTypes[strings.ToLower(dev)] || dev == "none" || dev == "udev" {
		return true
	}
	if strings.HasPrefix(mount, "/proc") || strings.HasPrefix(mount, "/sys") || strings.HasPrefix(mount, "/dev") || strings.HasPrefix(mount, "/run") || strings.HasPrefix(mount, "/snap") {
		return true
	}
	return false
}

// BuildDiskDirScript builds a POSIX script to compute immediate child sizes and metadata under cleanPath.
func BuildDiskDirScript(cleanPath string, oneFS bool) string {
	qPath := ShellQuote(cleanPath)
	var b strings.Builder
	b.WriteString("export LC_ALL=C\n")
	b.WriteString("TARGET=" + qPath + "\n")
	b.WriteString("if [ ! -d \"$TARGET\" ]; then echo \"===ERR===\"; echo \"NOT_DIR\"; exit 0; fi\n")
	b.WriteString("echo \"===DU===\"\n")
	b.WriteString("TIMEOUT_BIN=$(command -v timeout 2>/dev/null || true)\n")
	b.WriteString("run_du() {\n")
	b.WriteString("  if [ -n \"$TIMEOUT_BIN\" ]; then \"$TIMEOUT_BIN\" 30 \"$@\"; else \"$@\"; fi\n")
	b.WriteString("}\n")

	xFlag := ""
	if oneFS {
		xFlag = " -x"
	} else {
		xFlag = " --exclude=/proc --exclude=/sys --exclude=/dev --exclude=/run"
	}
	b.WriteString("if du -B1 --max-depth=0 /dev/null >/dev/null 2>&1; then\n")
	b.WriteString("  echo \"UNIT=B\"\n")
	b.WriteString("  run_du du -a -B1 --max-depth=1" + xFlag + " \"$TARGET\" 2>/dev/null | sort -rn | head -n 202\n")
	b.WriteString("else\n")
	b.WriteString("  echo \"UNIT=KB\"\n")
	if oneFS {
		b.WriteString("  run_du du -a -k -x -d 1 \"$TARGET\" 2>/dev/null | sort -rn | head -n 202\n")
	} else {
		b.WriteString("  run_du du -a -k -d 1 \"$TARGET\" 2>/dev/null | sort -rn | head -n 202\n")
	}
	b.WriteString("fi\n")

	b.WriteString("echo \"===META===\"\n")
	b.WriteString("if [ \"$TARGET\" = \"/\" ]; then\n")
	b.WriteString("  for p in /* /.*; do\n")
	b.WriteString("    bn=${p##*/}\n")
	b.WriteString("    if [ \"$bn\" = \".\" ] || [ \"$bn\" = \"..\" ]; then continue; fi\n")
	b.WriteString("    if [ ! -e \"$p\" ] && [ ! -L \"$p\" ]; then continue; fi\n")
	b.WriteString("    t=\"other\"; if [ -L \"$p\" ]; then t=\"link\"; elif [ -d \"$p\" ]; then t=\"dir\"; elif [ -f \"$p\" ]; then t=\"file\"; fi\n")
	b.WriteString("    st=$(stat -c '%Y|%a' \"$p\" 2>/dev/null || echo '0|')\n")
	b.WriteString("    printf '%s\\t%s\\t%s\\n' \"$t\" \"$st\" \"$p\"\n")
	b.WriteString("  done\n")
	b.WriteString("else\n")
	b.WriteString("  for p in \"$TARGET\"/* \"$TARGET\"/.*; do\n")
	b.WriteString("    bn=${p##*/}\n")
	b.WriteString("    if [ \"$bn\" = \".\" ] || [ \"$bn\" = \"..\" ]; then continue; fi\n")
	b.WriteString("    if [ ! -e \"$p\" ] && [ ! -L \"$p\" ]; then continue; fi\n")
	b.WriteString("    t=\"other\"; if [ -L \"$p\" ]; then t=\"link\"; elif [ -d \"$p\" ]; then t=\"dir\"; elif [ -f \"$p\" ]; then t=\"file\"; fi\n")
	b.WriteString("    st=$(stat -c '%Y|%a' \"$p\" 2>/dev/null || echo '0|')\n")
	b.WriteString("    printf '%s\\t%s\\t%s\\n' \"$t\" \"$st\" \"$p\"\n")
	b.WriteString("  done\n")
	b.WriteString("fi\n")
	return b.String()
}

// ParseDiskDirOutput parses the stdout of BuildDiskDirScript into DiskDirAnalysis.
func ParseDiskDirOutput(out string, serverID uint64, cleanPath string, durationMs int64) (DiskDirAnalysis, error) {
	sections := splitSections(out)
	if strings.Contains(sections["ERR"], "NOT_DIR") {
		return DiskDirAnalysis{}, fmt.Errorf("remote path %q does not exist or is not a directory", cleanPath)
	}

	parent := path.Dir(cleanPath)
	if cleanPath == "/" {
		parent = "/"
	}

	analysis := DiskDirAnalysis{
		ServerID:   serverID,
		Path:       cleanPath,
		ParentPath: parent,
		Entries:    []DiskDirEntry{},
		DurationMs: durationMs,
	}

	type metaInfo struct {
		typ     string
		modTime int64
		mode    string
	}
	metaMap := make(map[string]metaInfo)
	for _, line := range strings.Split(strings.ReplaceAll(sections["META"], "\r\n", "\n"), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		parts := strings.SplitN(line, "\t", 3)
		if len(parts) != 3 {
			continue
		}
		mParts := strings.SplitN(strings.TrimSpace(parts[1]), "|", 2)
		var mod int64
		mode := ""
		if len(mParts) >= 1 {
			mod, _ = strconv.ParseInt(mParts[0], 10, 64)
		}
		if len(mParts) >= 2 {
			mode = mParts[1]
		}
		p := path.Clean(strings.TrimSpace(parts[2]))
		metaMap[p] = metaInfo{
			typ:     strings.TrimSpace(parts[0]),
			modTime: mod,
			mode:    mode,
		}
	}

	duLines := nonEmptyLines(sections["DU"])
	mult := int64(1)
	startIdx := 0
	if len(duLines) > 0 && strings.HasPrefix(duLines[0], "UNIT=") {
		if strings.TrimPrefix(duLines[0], "UNIT=") == "KB" {
			mult = 1024
		}
		startIdx = 1
	}

	entries := make([]DiskDirEntry, 0)
	var sumChildren int64
	for _, line := range duLines[startIdx:] {
		idx := strings.IndexAny(line, " \t")
		if idx <= 0 {
			continue
		}
		sizeVal, err := strconv.ParseInt(strings.TrimSpace(line[:idx]), 10, 64)
		if err != nil {
			continue
		}
		sizeBytes := sizeVal * mult
		entryPath := path.Clean(strings.TrimSpace(line[idx+1:]))
		if entryPath == cleanPath {
			analysis.TotalBytes = sizeBytes
			continue
		}
		meta, hasMeta := metaMap[entryPath]
		typ := "other"
		if hasMeta {
			typ = meta.typ
		}
		entries = append(entries, DiskDirEntry{
			Name:      path.Base(entryPath),
			Path:      entryPath,
			SizeBytes: sizeBytes,
			Type:      typ,
			ModTime:   meta.modTime,
			Mode:      meta.mode,
		})
		sumChildren += sizeBytes
	}

	if analysis.TotalBytes == 0 && sumChildren > 0 {
		analysis.TotalBytes = sumChildren
	}
	if len(entries) > 200 {
		analysis.Truncated = true
		entries = entries[:200]
	}

	sort.Slice(entries, func(i, j int) bool {
		if entries[i].SizeBytes != entries[j].SizeBytes {
			return entries[i].SizeBytes > entries[j].SizeBytes
		}
		return entries[i].Name < entries[j].Name
	})

	if analysis.TotalBytes > 0 {
		for i := range entries {
			entries[i].Percent = float64(entries[i].SizeBytes) * 100.0 / float64(analysis.TotalBytes)
		}
	}
	analysis.Entries = entries
	return analysis, nil
}

// BuildLargeFilesScript builds a script to find the largest files under cleanPath.
func BuildLargeFilesScript(cleanPath string, minSizeMB, limit int, oneFS bool) string {
	if minSizeMB < 0 {
		minSizeMB = 0
	}
	if minSizeMB > 1048576 {
		minSizeMB = 1048576
	}
	if limit <= 0 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}

	qPath := ShellQuote(cleanPath)
	var b strings.Builder
	b.WriteString("export LC_ALL=C\n")
	b.WriteString("TARGET=" + qPath + "\n")
	b.WriteString("if [ ! -d \"$TARGET\" ]; then echo \"===ERR===\"; echo \"NOT_DIR\"; exit 0; fi\n")
	b.WriteString("echo \"===LARGE_FILES===\"\n")

	xdev := ""
	if oneFS {
		xdev = " -xdev"
	}
	prune := ""
	if cleanPath == "/" {
		prune = "\\( -path /proc -o -path /sys -o -path /dev -o -path /run \\) -prune -o "
	}
	sizeExpr := ""
	if minSizeMB > 0 {
		sizeExpr = fmt.Sprintf("-size +%dM ", minSizeMB)
	}

	b.WriteString("if find \"$TARGET\" -maxdepth 0 -printf '' >/dev/null 2>&1; then\n")
	b.WriteString("  echo \"FMT=GNU\"\n")
	b.WriteString(fmt.Sprintf("  find \"$TARGET\"%s %s-type f %s-printf '%%s\\t%%T@\\t%%p\\n' 2>/dev/null | sort -t '\t' -k1,1nr | head -n %d\n",
		xdev, prune, sizeExpr, limit))
	b.WriteString("else\n")
	b.WriteString("  echo \"FMT=LS\"\n")
	b.WriteString(fmt.Sprintf("  find \"$TARGET\"%s %s-type f %s-exec ls -ln {} + 2>/dev/null | awk '{print $5 \"\\t0\\t\" $NF}' | sort -t '\t' -k1,1nr | head -n %d\n",
		xdev, prune, sizeExpr, limit))
	b.WriteString("fi\n")
	return b.String()
}

// ParseLargeFilesOutput parses stdout of BuildLargeFilesScript into LargeFilesResult.
func ParseLargeFilesOutput(out string, serverID uint64, cleanPath string, minSizeMB int, durationMs int64) (LargeFilesResult, error) {
	sections := splitSections(out)
	if strings.Contains(sections["ERR"], "NOT_DIR") {
		return LargeFilesResult{}, fmt.Errorf("remote path %q does not exist or is not a directory", cleanPath)
	}

	res := LargeFilesResult{
		ServerID:    serverID,
		Path:        cleanPath,
		MinSizeMB:   minSizeMB,
		Files:       []LargeFileEntry{},
		ByExtension: []FileExtStat{},
		DurationMs:  durationMs,
	}

	lines := strings.Split(strings.ReplaceAll(sections["LARGE_FILES"], "\r\n", "\n"), "\n")
	extMap := make(map[string]*FileExtStat)

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "FMT=") {
			continue
		}
		parts := strings.SplitN(line, "\t", 3)
		if len(parts) != 3 {
			continue
		}
		sizeBytes, err := strconv.ParseInt(strings.TrimSpace(parts[0]), 10, 64)
		if err != nil || sizeBytes < 0 {
			continue
		}
		var modTime int64
		if fMod, fErr := strconv.ParseFloat(strings.TrimSpace(parts[1]), 64); fErr == nil {
			modTime = int64(fMod)
		}
		filePath := path.Clean(strings.TrimSpace(parts[2]))
		name := path.Base(filePath)
		dir := path.Dir(filePath)
		ext := detectFileExtension(name)

		res.Files = append(res.Files, LargeFileEntry{
			Path:      filePath,
			Name:      name,
			Dir:       dir,
			Extension: ext,
			SizeBytes: sizeBytes,
			ModTime:   modTime,
		})
		res.TotalBytes += sizeBytes

		st, ok := extMap[ext]
		if !ok {
			st = &FileExtStat{Extension: ext}
			extMap[ext] = st
		}
		st.Count++
		st.TotalBytes += sizeBytes
	}

	res.TotalFound = len(res.Files)
	for _, st := range extMap {
		res.ByExtension = append(res.ByExtension, *st)
	}
	sort.Slice(res.ByExtension, func(i, j int) bool {
		if res.ByExtension[i].TotalBytes != res.ByExtension[j].TotalBytes {
			return res.ByExtension[i].TotalBytes > res.ByExtension[j].TotalBytes
		}
		return res.ByExtension[i].Count > res.ByExtension[j].Count
	})

	return res, nil
}

func detectFileExtension(name string) string {
	lower := strings.ToLower(name)
	for _, compound := range []string{".tar.gz", ".tar.bz2", ".tar.xz", ".tar.zst"} {
		if strings.HasSuffix(lower, compound) {
			return compound
		}
	}
	ext := strings.ToLower(filepath.Ext(name))
	if ext == "" || ext == "." {
		return "(无后缀)"
	}
	return ext
}

func splitSections(s string) map[string]string {
	out := map[string]string{}
	cur := ""
	var buf strings.Builder
	for _, line := range strings.Split(strings.ReplaceAll(s, "\r\n", "\n"), "\n") {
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
	for _, l := range strings.Split(strings.ReplaceAll(s, "\r\n", "\n"), "\n") {
		l = strings.TrimSpace(l)
		if l != "" {
			out = append(out, l)
		}
	}
	return out
}
