import { decodeBase64Flexible, parseProxyUri, SUPPORTED_PROXY_SCHEMES } from "./clash/proxy";
import type { Subscription } from "./config";
import { safeFetchText } from "./net";

export interface FetchSubResult {
  nodes: string[];
  error?: string;
}

const SUB_USER_AGENT = "clash-verge/v2.0.0";

function extractProxyUris(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => SUPPORTED_PROXY_SCHEMES.some((scheme) => line.startsWith(scheme)))
    .filter((line) => parseProxyUri(line) !== null);
}

export async function fetchSubscription(
  sub: Subscription,
  timeoutMs = 30000,
): Promise<FetchSubResult> {
  try {
    const res = await safeFetchText(sub.url, {
      timeoutMs,
      headers: { "user-agent": SUB_USER_AGENT },
    });
    if (!res.ok) {
      const error = `HTTP ${res.status}`;
      console.warn(`[sub-ok] failed to fetch "${sub.name}": ${error}`);
      return { nodes: [], error };
    }

    const raw = res.text.trim();
    let nodes = extractProxyUris(raw);
    if (nodes.length === 0 && raw) {
      const decoded = decodeBase64Flexible(raw);
      nodes = extractProxyUris(decoded);
    }

    if (nodes.length === 0) {
      const error = "未解析到有效节点（不支持的订阅格式）";
      console.warn(`[sub-ok] failed to parse "${sub.name}": ${error}`);
      return { nodes: [], error };
    }

    return { nodes };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    const error = isTimeout
      ? `超时 (${timeoutMs / 1000}s)`
      : err instanceof Error
        ? err.message
        : String(err);
    console.warn(`[sub-ok] error fetching "${sub.name}": ${error}`);
    return { nodes: [], error };
  }
}

function safeDecodeURIComponent(str: string): string {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

export function filterNodes(lists: string[][], filter?: string): string[] {
  let nodes = Array.from(new Set(lists.flat()));
  if (filter) {
    const regex = new RegExp(filter);
    nodes = nodes.filter((node) => regex.test(safeDecodeURIComponent(node)));
  }
  return nodes;
}
