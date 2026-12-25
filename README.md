# sub-ok

轻量级代理订阅聚合与 Clash 配置生成服务，内置 Web 管理面板，基于 Bun + React 构建。

![sub-ok 管理面板演示](docs/demo.jpg)

<sub>注：以上为真实界面截图，经 AI 脱敏处理，部分小字可能存在轻微变形。</sub>

## 功能特性

- 聚合多个上游订阅（支持纯文本 URI、标准 Base64 / URL-safe Base64）
- 支持常见代理协议解析：`vless`、`ss`、`vmess`、`trojan`、`hysteria2`/`hy2`、`tuic`
- 支持节点正则过滤与实时预览
- 支持多套 ACL4SSR 分流规则（含 `clash-classic:`、`clash-domain:`、`clash-ipcidr:`）及自定义规则
- 支持管理面板密码保护，使用 HMAC 派生只读订阅 Token（`/sub?token=...`）与会话 Cookie

## 一键安装

Linux（x64）和 macOS（Apple Silicon）可直接安装预编译单文件（无需 `sudo`，默认安装到 `~/.local/bin/sub-ok`）：

```bash
curl -fsSL https://raw.githubusercontent.com/guoraymon/sub-ok/main/install.sh | sh
```

安装后直接后台启动：

```bash
sub-ok start       # 首次运行将交互式引导设置管理面板密码并后台启动
sub-ok status      # 查看运行状态
sub-ok logs -n 50  # 查看最近日志
sub-ok restart     # 重启后台进程
sub-ok stop        # 停止后台进程
```

## 快速开始

```bash
bun install
bun run dev
```

生产启动：

```bash
bun run start
```

默认监听 `http://localhost:3000`，Web 面板位于 `/`，Clash 聚合订阅位于 `/sub`。

## 环境变量

- `PORT`：服务监听端口（默认 `3000`）
- `SUB_OK_HOME`：数据与配置目录（默认 `~/.sub-ok`，存放 `config.json`、`.cache.json`、`.rules-cache.json`、`.sub-ok.pid`、`.sub-ok.log`）
- `SUB_OK_PASSWORD`：管理面板访问密码（优先级高于 `config.json` 中的 `password`）。若未通过环境变量或 `config.json` 配置密码，交互式终端启动时会提示通过命令行设置并保存到 `config.json`；非交互式环境下会直接拒绝启动。
- `TRUST_PROXY`：设为 `1` 或 `true` 时，登录限流将信任反向代理传入的 `X-Forwarded-For` 客户端 IP（默认关闭，仅在置于受信任反代后方时开启）。

## 单文件编译与运行

基于 Bun 1.5 单文件 AOT + Trim 编译（内置 Tailwind CSS 打包）与无 `sudo` 后台进程管理：

```bash
# 本地编译单文件到 dist/sub-ok
bun run build

# 后台运行与管理（默认在 ~/.sub-ok 下读写配置、缓存、PID 和日志，可通过 SUB_OK_HOME 覆盖）
./dist/sub-ok start       # 后台启动（首次运行若未设密码将交互式引导设置）
./dist/sub-ok status      # 查看运行状态
./dist/sub-ok logs -n 50  # 查看最近日志
./dist/sub-ok restart     # 重启后台进程
./dist/sub-ok stop        # 停止后台进程
```

> 提示：直接运行 `./dist/sub-ok`（或 `./dist/sub-ok run`）会保持前台运行，适合开发调试、Docker 或自行配合 `launchd` / `systemd --user` 使用。

## 开发与测试

```bash
bun test
bun run typecheck
```
