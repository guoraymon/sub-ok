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
- `SUB_OK_PASSWORD`：管理面板访问密码（优先级高于 `config.json` 中的 `password`）。若未通过环境变量或 `config.json` 配置密码，交互式终端启动时会提示通过命令行设置并保存到 `config.json`；非交互式环境下会直接拒绝启动。
- `TRUST_PROXY`：设为 `1` 或 `true` 时，登录限流将信任反向代理传入的 `X-Forwarded-For` 客户端 IP（默认关闭，仅在置于受信任反代后方时开启）。

## 单文件编译与部署

基于 Bun 1.5 单文件可执行编译（内置 Tailwind CSS 打包），支持本地打包及 SSH 远程原子部署：

```bash
# 本地编译单文件到 dist/sub-ok
bun run build
# 或通过部署脚本（自动执行 typecheck + test + 编译）
./scripts/deploy.sh

# 交叉编译并部署到远程 Linux 服务器（默认 /opt/sub-ok + 自动安装/重启 systemd 服务）
./scripts/deploy.sh user@your-server

# 指定架构或自定义目录/服务名（设置 SKIP_SYSTEMD=1 可跳过 systemd）
TARGET=bun-linux-arm64 SERVICE_NAME=sub-ok ./scripts/deploy.sh user@your-server /opt/sub-ok
```

> 注意：服务默认在当前工作目录下读写 `config.json`、`.cache.json` 和 `.rules-cache.json`，使用 systemd 托管时请确保在 Unit 文件中设置 `WorkingDirectory=/opt/sub-ok`。

## 开发与测试

```bash
bun test
bun run typecheck
```
