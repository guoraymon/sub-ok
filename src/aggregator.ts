import type { Subscription } from "./config";

export interface FetchSubResult {
  nodes: string[];
  error?: string;
}

export async function fetchSubscription(
  sub: Subscription,
  timeoutMs = 30000,
): Promise<FetchSubResult> {
  try {
    const res = await fetch(sub.url, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const error = `HTTP ${res.status}`;
      console.warn(`[sub-ok] failed to fetch "${sub.name}": ${error}`);
      return { nodes: [], error };
    }
    const decoded = Buffer.from((await res.text()).trim(), "base64").toString("utf8");
    const nodes = decoded
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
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
