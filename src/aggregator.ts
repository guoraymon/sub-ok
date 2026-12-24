import type { Subscription } from "./config";

export async function fetchSubscription(
  sub: Subscription,
  timeoutMs = 10000,
): Promise<string[]> {
  try {
    const res = await fetch(sub.url, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      console.warn(`[sub-ok] failed to fetch "${sub.name}": HTTP ${res.status}`);
      return [];
    }
    const decoded = Buffer.from((await res.text()).trim(), "base64").toString("utf8");
    return decoded
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch (err) {
    console.warn(`[sub-ok] error fetching "${sub.name}":`, err);
    return [];
  }
}

function safeDecodeURIComponent(str: string): string {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

export async function aggregateSubscriptions(
  subs: Subscription[],
  filter?: string,
  timeoutMs = 10000,
): Promise<string> {
  const lists = await Promise.all(subs.map((sub) => fetchSubscription(sub, timeoutMs)));
  let nodes = Array.from(new Set(lists.flat()));
  if (filter) {
    const regex = new RegExp(filter);
    nodes = nodes.filter((node) => regex.test(safeDecodeURIComponent(node)));
  }
  return Buffer.from(nodes.join("\n"), "utf8").toString("base64");
}
