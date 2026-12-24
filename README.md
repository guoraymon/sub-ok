# sub-ok

轻量级代理订阅聚合与 Clash 配置生成服务，内置 Web 管理面板，基于 Bun + React 构建。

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

## 开发与测试

```bash
bun test
bun run typecheck
```
