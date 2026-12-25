export interface ClashProxy {
  name: string;
  type: "vless" | "ss" | "vmess" | "trojan" | "hysteria2" | "tuic";
  server: string;
  port: number;
  udp?: boolean;
  uuid?: string;
  password?: string;
  cipher?: string;
  alterId?: number;
  network?: string;
  tls?: boolean;
  servername?: string;
  sni?: string;
  "skip-cert-verify"?: boolean;
  alpn?: string[];
  "client-fingerprint"?: string;
  flow?: string;
  obfs?: string;
  "obfs-password"?: string;
  "congestion-controller"?: string;
  "udp-relay-mode"?: string;
  "reality-opts"?: {
    "public-key": string;
    "short-id"?: string;
  };
  "ws-opts"?: {
    path?: string;
    headers?: Record<string, string>;
  };
  "grpc-opts"?: {
    "grpc-service-name": string;
  };
}

export const SUPPORTED_PROXY_SCHEMES = [
  "vless://",
  "ss://",
  "vmess://",
  "trojan://",
  "hysteria2://",
  "hy2://",
  "tuic://",
] as const;

function safeDecode(str: string): string {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

function extractUrlAuth(parsed: URL): string {
  const user = safeDecode(parsed.username);
  const pass = safeDecode(parsed.password);
  return pass ? `${user}:${pass}` : user;
}

export function decodeBase64Flexible(raw: string): string {
  const normalized = raw.trim().replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4;
  const padded = pad === 0 ? normalized : normalized + "=".repeat(4 - pad);
  return Buffer.from(padded, "base64").toString("utf8");
}

function stripBrackets(host: string): string {
  return host.replace(/^\[|\]$/g, "");
}

function isTruthyParam(val: string | null): boolean {
  if (!val) return false;
  return val === "1" || val.toLowerCase() === "true";
}

function parseAlpn(raw: string | null): string[] | undefined {
  if (!raw) return undefined;
  const list = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? list : undefined;
}

export function parseVlessUri(uri: string): ClashProxy | null {
  if (!uri.startsWith("vless://")) return null;

  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return null;
  }

  const server = stripBrackets(parsed.hostname);
  const port = Number(parsed.port);
  const uuid = parsed.username;
  if (!server || !port || !uuid) return null;

  const params = parsed.searchParams;
  const rawName = parsed.hash ? safeDecode(parsed.hash.slice(1)).trim() : "";
  const name = rawName || `${server}:${port}`;
  const network = params.get("type") || "tcp";
  const security = params.get("security") || "none";
  const sni = params.get("sni") || "";
  const fp = params.get("fp") || "";
  const flow = params.get("flow") || "";
  const pbk = params.get("pbk") || "";
  const sid = params.get("sid") || "";

  const proxy: ClashProxy = {
    name,
    type: "vless",
    server,
    port,
    uuid,
    udp: true,
    network,
  };

  if (security === "tls" || security === "reality") {
    proxy.tls = true;
    if (sni) proxy.servername = sni;
    if (fp) proxy["client-fingerprint"] = fp;
    if (isTruthyParam(params.get("allowInsecure") ?? params.get("insecure"))) {
      proxy["skip-cert-verify"] = true;
    }
    const alpn = parseAlpn(params.get("alpn"));
    if (alpn) proxy.alpn = alpn;
  }

  if (flow) {
    proxy.flow = flow;
  }

  if (security === "reality" && pbk) {
    proxy["reality-opts"] = {
      "public-key": pbk,
      ...(sid ? { "short-id": sid } : {}),
    };
  }

  if (network === "ws") {
    const path = params.get("path") || "";
    const host = params.get("host") || "";
    if (path || host) {
      proxy["ws-opts"] = {
        ...(path ? { path } : {}),
        ...(host ? { headers: { Host: host } } : {}),
      };
    }
  } else if (network === "grpc") {
    const serviceName = params.get("serviceName") || "";
    if (serviceName) {
      proxy["grpc-opts"] = { "grpc-service-name": serviceName };
    }
  }

  return proxy;
}

function parseHostPort(hostPort: string): { server: string; port: number } | null {
  try {
    const u = new URL(`http://${hostPort}`);
    const server = stripBrackets(u.hostname);
    const cleanHostPort = hostPort.replace(/\/.*$/, "");
    const port = u.port ? Number(u.port) : cleanHostPort.endsWith(":80") ? 80 : 0;
    if (!server || !port) return null;
    return { server, port };
  } catch {
    return null;
  }
}

export function parseSsUri(uri: string): ClashProxy | null {
  if (!uri.startsWith("ss://")) return null;

  const hashIdx = uri.indexOf("#");
  const rawName = hashIdx >= 0 ? safeDecode(uri.slice(hashIdx + 1)).trim() : "";
  const main = hashIdx >= 0 ? uri.slice(5, hashIdx) : uri.slice(5);
  const queryIdx = main.indexOf("?");
  const core = queryIdx >= 0 ? main.slice(0, queryIdx) : main;

  let cipher = "";
  let password = "";
  let server = "";
  let port = 0;

  const atIdx = core.lastIndexOf("@");
  if (atIdx >= 0) {
    const userInfoRaw = core.slice(0, atIdx);
    const hostPort = core.slice(atIdx + 1);
    const urlDecodedUser = safeDecode(userInfoRaw);
    const decodedUser = urlDecodedUser.includes(":")
      ? urlDecodedUser
      : decodeBase64Flexible(urlDecodedUser);
    const colonIdx = decodedUser.indexOf(":");
    if (colonIdx <= 0) return null;
    cipher = decodedUser.slice(0, colonIdx);
    password = decodedUser.slice(colonIdx + 1);
    const hp = parseHostPort(hostPort);
    if (!hp) return null;
    server = hp.server;
    port = hp.port;
  } else {
    const decoded = decodeBase64Flexible(core);
    const lastAt = decoded.lastIndexOf("@");
    if (lastAt <= 0) return null;
    const creds = decoded.slice(0, lastAt);
    const hostPort = decoded.slice(lastAt + 1);
    const colonIdx = creds.indexOf(":");
    if (colonIdx <= 0) return null;
    cipher = creds.slice(0, colonIdx);
    password = creds.slice(colonIdx + 1);
    const hp = parseHostPort(hostPort);
    if (!hp) return null;
    server = hp.server;
    port = hp.port;
  }

  if (!cipher || !password || !server || !port) return null;

  return {
    name: rawName || `${server}:${port}`,
    type: "ss",
    server,
    port,
    cipher,
    password,
    udp: true,
  };
}

export function parseVmessUri(uri: string): ClashProxy | null {
  if (!uri.startsWith("vmess://")) return null;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(decodeBase64Flexible(uri.slice(8))) as Record<string, unknown>;
  } catch {
    return null;
  }

  const server = typeof data.add === "string" ? stripBrackets(data.add.trim()) : "";
  const port = Number(data.port);
  const uuid = typeof data.id === "string" ? data.id.trim() : "";
  if (!server || !port || !uuid) return null;

  const name =
    typeof data.ps === "string" && data.ps.trim() ? data.ps.trim() : `${server}:${port}`;
  const network = typeof data.net === "string" && data.net ? data.net : "tcp";
  const tlsEnabled = data.tls === "tls" || data.tls === true;
  const sni = typeof data.sni === "string" && data.sni ? data.sni : typeof data.host === "string" ? data.host : "";
  const alterId = Number.isFinite(Number(data.aid)) ? Number(data.aid) : 0;
  const cipher = typeof data.scy === "string" && data.scy ? data.scy : "auto";

  const proxy: ClashProxy = {
    name,
    type: "vmess",
    server,
    port,
    uuid,
    alterId,
    cipher,
    udp: true,
    network,
  };

  if (tlsEnabled) {
    proxy.tls = true;
    if (sni) proxy.servername = sni;
    if (isTruthyParam(String(data.allowInsecure ?? data.skipCertVerify ?? ""))) {
      proxy["skip-cert-verify"] = true;
    }
    const alpn = parseAlpn(typeof data.alpn === "string" ? data.alpn : null);
    if (alpn) proxy.alpn = alpn;
  }

  if (network === "ws") {
    const path = typeof data.path === "string" ? data.path : "";
    const host = typeof data.host === "string" ? data.host : "";
    if (path || host) {
      proxy["ws-opts"] = {
        ...(path ? { path } : {}),
        ...(host ? { headers: { Host: host } } : {}),
      };
    }
  } else if (network === "grpc") {
    const serviceName = typeof data.path === "string" ? data.path : "";
    if (serviceName) {
      proxy["grpc-opts"] = { "grpc-service-name": serviceName };
    }
  }

  return proxy;
}

export function parseTrojanUri(uri: string): ClashProxy | null {
  if (!uri.startsWith("trojan://")) return null;
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return null;
  }

  const server = stripBrackets(parsed.hostname);
  const port = Number(parsed.port) || 443;
  const password = extractUrlAuth(parsed);
  if (!server || !port || !password) return null;

  const params = parsed.searchParams;
  const rawName = parsed.hash ? safeDecode(parsed.hash.slice(1)).trim() : "";
  const sni = params.get("sni") || params.get("peer") || "";
  const network = params.get("type") || undefined;

  const proxy: ClashProxy = {
    name: rawName || `${server}:${port}`,
    type: "trojan",
    server,
    port,
    password,
    udp: true,
    ...(sni ? { sni } : {}),
    ...(network && network !== "tcp" ? { network } : {}),
  };

  if (isTruthyParam(params.get("allowInsecure") ?? params.get("insecure"))) {
    proxy["skip-cert-verify"] = true;
  }
  const alpn = parseAlpn(params.get("alpn"));
  if (alpn) proxy.alpn = alpn;

  if (network === "ws") {
    const path = params.get("path") || "";
    const host = params.get("host") || "";
    if (path || host) {
      proxy["ws-opts"] = {
        ...(path ? { path } : {}),
        ...(host ? { headers: { Host: host } } : {}),
      };
    }
  } else if (network === "grpc") {
    const serviceName = params.get("serviceName") || "";
    if (serviceName) {
      proxy["grpc-opts"] = { "grpc-service-name": serviceName };
    }
  }

  return proxy;
}

export function parseHysteria2Uri(uri: string): ClashProxy | null {
  if (!uri.startsWith("hysteria2://") && !uri.startsWith("hy2://")) return null;
  const normalized = uri.startsWith("hy2://") ? `hysteria2://${uri.slice(6)}` : uri;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }

  const server = stripBrackets(parsed.hostname);
  const port = Number(parsed.port) || 443;
  const password = extractUrlAuth(parsed);
  if (!server || !port || !password) return null;

  const params = parsed.searchParams;
  const rawName = parsed.hash ? safeDecode(parsed.hash.slice(1)).trim() : "";
  const sni = params.get("sni") || "";
  const obfs = params.get("obfs") || "";
  const obfsPassword = params.get("obfs-password") || "";

  const proxy: ClashProxy = {
    name: rawName || `${server}:${port}`,
    type: "hysteria2",
    server,
    port,
    password,
    ...(sni ? { sni } : {}),
    ...(obfs ? { obfs } : {}),
    ...(obfsPassword ? { "obfs-password": obfsPassword } : {}),
  };

  if (isTruthyParam(params.get("insecure") ?? params.get("allowInsecure"))) {
    proxy["skip-cert-verify"] = true;
  }
  const alpn = parseAlpn(params.get("alpn"));
  if (alpn) proxy.alpn = alpn;

  return proxy;
}

export function parseTuicUri(uri: string): ClashProxy | null {
  if (!uri.startsWith("tuic://")) return null;
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return null;
  }

  const server = stripBrackets(parsed.hostname);
  const port = Number(parsed.port) || 443;
  const uuid = safeDecode(parsed.username);
  const password = safeDecode(parsed.password);
  if (!server || !port || !uuid) return null;

  const params = parsed.searchParams;
  const rawName = parsed.hash ? safeDecode(parsed.hash.slice(1)).trim() : "";
  const sni = params.get("sni") || "";
  const cc = params.get("congestion_control") || "";
  const udpRelayMode = params.get("udp_relay_mode") || "";

  const proxy: ClashProxy = {
    name: rawName || `${server}:${port}`,
    type: "tuic",
    server,
    port,
    uuid,
    ...(password ? { password } : {}),
    ...(sni ? { sni } : {}),
    ...(cc ? { "congestion-controller": cc } : {}),
    ...(udpRelayMode ? { "udp-relay-mode": udpRelayMode } : {}),
  };

  if (isTruthyParam(params.get("allow_insecure") ?? params.get("insecure") ?? params.get("allowInsecure"))) {
    proxy["skip-cert-verify"] = true;
  }
  const alpn = parseAlpn(params.get("alpn"));
  if (alpn) proxy.alpn = alpn;

  return proxy;
}

export function parseProxyUri(uri: string): ClashProxy | null {
  const trimmed = uri.trim();
  if (trimmed.startsWith("vless://")) return parseVlessUri(trimmed);
  if (trimmed.startsWith("ss://")) return parseSsUri(trimmed);
  if (trimmed.startsWith("vmess://")) return parseVmessUri(trimmed);
  if (trimmed.startsWith("trojan://")) return parseTrojanUri(trimmed);
  if (trimmed.startsWith("hysteria2://") || trimmed.startsWith("hy2://")) {
    return parseHysteria2Uri(trimmed);
  }
  if (trimmed.startsWith("tuic://")) return parseTuicUri(trimmed);
  return null;
}

export function parseProxies(
  groups: { prefix: string; uris: string[] }[],
): ClashProxy[] {
  const usedNames = new Set<string>();
  const proxies: ClashProxy[] = [];

  for (const { prefix, uris } of groups) {
    for (const uri of uris) {
      const proxy = parseProxyUri(uri);
      if (!proxy) continue;

      const baseName = prefix ? `[${prefix}] ${proxy.name}` : proxy.name;
      let finalName = baseName;
      let suffix = 2;
      while (usedNames.has(finalName)) {
        finalName = `${baseName} #${suffix}`;
        suffix += 1;
      }
      usedNames.add(finalName);
      proxy.name = finalName;

      proxies.push(proxy);
    }
  }

  return proxies;
}
