export interface ClashProxy {
  name: string;
  type: "vless";
  server: string;
  port: number;
  uuid: string;
  udp: boolean;
  network?: string;
  tls?: boolean;
  servername?: string;
  "client-fingerprint"?: string;
  flow?: string;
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

function safeDecode(str: string): string {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

export function parseVlessUri(uri: string): ClashProxy | null {
  if (!uri.startsWith("vless://")) return null;

  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return null;
  }

  const server = parsed.hostname;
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

export function parseProxies(
  groups: { prefix: string; uris: string[] }[],
): ClashProxy[] {
  const usedNames = new Map<string, number>();
  const proxies: ClashProxy[] = [];

  for (const { prefix, uris } of groups) {
    for (const uri of uris) {
      const proxy = parseVlessUri(uri);
      if (!proxy) continue;

      proxy.name = prefix ? `[${prefix}] ${proxy.name}` : proxy.name;

      const count = usedNames.get(proxy.name) ?? 0;
      usedNames.set(proxy.name, count + 1);
      if (count > 0) {
        proxy.name = `${proxy.name} #${count + 1}`;
      }

      proxies.push(proxy);
    }
  }

  return proxies;
}
