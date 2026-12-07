<div align="center">
  <br>
  <img width="360" style="max-width:80%" src=".github/brand.svg" title="哪吒监控 Nezha Agent Dashboard">
  <br>
  <br>
  <a href="https://github.com/kunker001/nezha-agent-dashboard/releases">
    <img alt="GitHub Release" src="https://img.shields.io/github/v/release/kunker001/nezha-agent-dashboard?color=brightgreen&style=for-the-badge&logo=github&label=Release">
  </a>&nbsp;
  <a href="https://github.com/kunker001/nezha-agent-dashboard/actions">
    <img alt="Build Status" src="https://img.shields.io/github/actions/workflow/status/kunker001/nezha-agent-dashboard/release.yml?branch=main&style=for-the-badge&logo=github&label=Release%20CI">
  </a>&nbsp;
  <a href="https://github.com/kunker001/nezha-agent-dashboard/pkgs/container/nezha-agent-dashboard">
    <img alt="Docker Image" src="https://img.shields.io/badge/GHCR-nezha--agent--dashboard-2496ED?style=for-the-badge&logo=docker&logoColor=white">
  </a>&nbsp;
  <img alt="Go Version" src="https://img.shields.io/badge/Go-1.26+-00ADD8?style=for-the-badge&logo=go&logoColor=white">&nbsp;
  <a href="LICENSE">
    <img alt="License" src="https://img.shields.io/github/license/kunker001/nezha-agent-dashboard?style=for-the-badge">
  </a>
  <br><br>
  <p><b>Nezha Agent Dashboard</b> — 基于 <a href="https://github.com/nezhahq/nezha">哪吒监控 (Nezha)</a> 深度增强的轻量级服务器运维与可观测性控制台。</p>
  <p>集成了 <b>实时网络抓包与 TCP 客户端分流</b>、<b>性能监控（CPU / 内存 / 进程）</b>、<b>磁盘空间与大文件分析</b>、<b>端口转发管理</b>、<b>AI 运维助手</b>、<b>服务发布</b> 与 <b>Web 终端 / 文件管理</b>。</p>
</div>

---

## 核心特性

### 1. 实时网络抓包 & TCP 客户端多选分流抓包
- **TCP 客户端发现与多选分流**：输入本地 TCP 监听端口或一键点选自动识别的本机监听端口，通过 `ss` / `netstat` / `/proc/net/tcp(6)` 实时列出已连接的客户端；勾选任意多个客户端并发抓包，**服务端按客户端实时分流写入独立 `.pcap` 文件**，列表实时刷新各客户端抓包数、速率（`pkt/s`）与文件大小，支持单客户端下载或全部打包 `.zip` 导出。
- **实时流式抓包与协议解析**：通过 Agent PTY 流式回传标准 libpcap 数据，内置虚拟滚动报文列表、协议层级解析树（Ethernet / SLL / SLL2 / IPv4 / IPv6 / TCP / UDP / SIP / HTTP / DNS 等）与十六进制/ASCII 原始视图。
- **GB28181 / SIP 专项过滤**：支持按 20 位国标通道 ID、SIP 请求方法（`INVITE` / `REGISTER` / `MESSAGE` 等）、响应状态码及 GB28181 `CmdType`（`Keepalive` / `Catalog` / `RecordInfo` 等）精准过滤。
- **内置多架构静态 `tcpdump` 离线部署**：内置 `x86_64`、`aarch64`、`armhf`、`x86` 静态 `tcpdump` 包，目标主机无 `tcpdump` 时可在界面一键离线推送安装。

### 2. 性能监控（CPU 占用 & 内存占用查看）
- **CPU 多维观测**：基于 `/proc/stat` 双采样计算实时总 CPU 使用率、时间片构成（User / Sys / IOWait / Nice / IRQ / Steal / Idle）、所有逻辑核（`cpu0..cpuN`）单核负载网格，以及 Load Average（1/5/15）、运行队列与系统运行时长。
- **内存与 Swap 细分**：读取 `/proc/meminfo` 展示物理内存实际已用、Available、Free、Buffers、Page Cache、Slab（含可回收 Slab）、Shmem 与 Swap 占用比例。
- **实时趋势与进程排行**：支持自动刷新间隔（关闭 / 3s / 5s / 10s）与最近 60 次采样的 CPU/内存实时趋势折线图；提供 **Top CPU** 与 **Top 内存** 进程排行表，支持关键字筛选与完整命令行一键复制。

### 3. 磁盘文件分析
- **分区与 Inode 概览**：展示各挂载点容量、可用空间、空间占比与 Inode 占用进度条，支持切换显示/隐藏 `tmpfs` / `overlay` 等虚拟文件系统，点击挂载点直接进入分析。
- **目录空间逐层下钻**：统计指定目录下子目录与文件占用大小及百分比，支持面包屑导航、返回上级、快捷路径（`/`、`/var`、`/var/log`、`/home`、`/opt`、`/tmp`）及 `-x` 仅限当前文件系统统计。
- **大文件扫描与后缀分布**：按自定义阈值（`≥ 1 MB` ~ `≥ 1 GB`）与 Top N 扫描大文件，自动汇总按文件后缀（`.log`、`.tar.gz`、`.mp4`、`.pcap` 等）的空间分布并支持点击筛选与路径复制。

### 4. 管理后台与运维能力增强
- **Astryx 极简管理控制台**：基于 `@astryxdesign/core` 与 React 19 + Tailwind CSS 重构管理端 UI，支持服务器列表在线状态优先排序、搜索过滤、快捷端口转发管理弹窗与创建时间/最近上线时间展示。
- **Web 终端 & 文件管理 & 批量部署**：支持在线 WebSSH 终端、远程文件浏览器与上传下载、服务发布模板与批量发布任务。
- **AI 运维与安全治理**：内置受控 AI 运维对话与命令审批（支持 MCP / OAuth2 / PAT 细粒度 Scope）、Agent 设备接入审批（`RejectedAgentDevices`）、上线下线记录与内置 WAF。

---

## 界面截图

### 服务器总览
![服务器总览](docs/screenshots/server-list.png)

### 实时网络抓包与协议解析（支持 SIP / GB28181）
![实时网络抓包](docs/screenshots/capture-live.png)

### TCP 客户端列表多选抓包（实时抓包数 & 每客户端独立 `.pcap` 文件）
![TCP 客户端多选抓包](docs/screenshots/capture-tcp-clients.png)

### 性能监控（CPU 多核 / 内存详情 / 实时趋势 / Top 进程）
![性能监控](docs/screenshots/resource-monitor.png)

### 磁盘文件分析（分区 Inode / 目录占用下钻 / 大文件扫描）
![磁盘分析](docs/screenshots/disk-analysis.png)

---

## 快速安装与部署

> 安装包已统一命名为 `nezha-dashboard-linux-<arch>`，支持 Linux `amd64` / `arm64` / `armv7` 一键安装与服务托管。

### 方式一：Linux 在线一键安装（推荐）

自动识别 `x86_64`、`arm64`、`armv7` 架构，下载对应发行包并配置 systemd 服务：

```bash
curl -fsSL https://raw.githubusercontent.com/kunker001/nezha-agent-dashboard/main/script/install-online.sh | sudo sh
```

指定监听端口（默认 `8008`）：

```bash
curl -fsSL https://raw.githubusercontent.com/kunker001/nezha-agent-dashboard/main/script/install-online.sh | sudo env NZ_LISTEN_PORT=8009 sh
```

卸载：

```bash
curl -fsSL https://raw.githubusercontent.com/kunker001/nezha-agent-dashboard/main/script/install-online.sh | sudo sh -s -- --uninstall
```

### 方式二：离线单文件安装包（`.run`）或压缩包（`.tar.gz`）

从 [Releases](https://github.com/kunker001/nezha-agent-dashboard/releases) 下载对应架构的安装包：

```bash
# 1) 单文件自解压安装包（以 amd64 为例）
chmod +x nezha-dashboard-linux-amd64-installer.run
sudo ./nezha-dashboard-linux-amd64-installer.run

# 2) 或使用 tar.gz 压缩包
tar -xzf nezha-dashboard-linux-amd64.tar.gz
cd nezha-dashboard-linux-amd64
sudo ./install.sh
```

### 方式三：Docker / Docker Compose 部署

多架构镜像已发布至 GHCR（支持 `linux/amd64`、`linux/arm64`、`linux/arm/v7`）：

```bash
docker run -d \
  --name nezha-dashboard \
  --restart unless-stopped \
  --network host \
  -e TZ=Asia/Shanghai \
  -e NZ_ENABLE_AI_OPS=true \
  -e NZ_LISTEN_PORT=8008 \
  -v ./data:/dashboard/data \
  ghcr.io/kunker001/nezha-agent-dashboard:latest
```

或使用 [docker-compose.prod.yml](docker-compose.prod.yml)：

```bash
docker compose -f docker-compose.prod.yml up -d
```

---

## 本地开发与源码构建

### 环境要求
- Go `1.26+`
- Node.js `20+`（推荐 `24`）

### 构建前端与后端

```bash
# 1. 构建管理端前端
cd admin-frontend
npm ci
npm run build
cd ..

# 2. 同步静态资源到后端 embed 目录
rm -rf cmd/dashboard/admin-dist
mkdir -p cmd/dashboard/admin-dist
cp -r admin-frontend/dist/. cmd/dashboard/admin-dist/

# 3. 编译 Dashboard 二进制
go build -tags go_json -trimpath -o nezha-dashboard ./cmd/dashboard
```

### 运行单元测试

```bash
go test ./pkg/packetcapture/... ./pkg/sysinspect/...
go test ./cmd/dashboard/controller -run "TestCapture|TestMultiCapture"
```

---

## 致谢与许可

- 本项目基于开源项目 [nezhahq/nezha](https://github.com/nezhahq/nezha) 构建与扩展，遵循原仓库 [LICENSE](LICENSE) 开源协议。
- GeoIP 数据库由 [IPInfo](https://ipinfo.io/) 提供支持。
