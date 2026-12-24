export interface Subscription {
  name: string;
  url: string;
}

export interface Config {
  subscriptions: Subscription[];
}

export async function loadConfig(path = "./config.json"): Promise<Config> {
  const file = Bun.file(path);
  if (!(await file.exists())) {
    throw new Error(`Config file not found: ${path}`);
  }

  const raw = (await file.json()) as Partial<Config>;
  if (!Array.isArray(raw.subscriptions)) {
    throw new Error(`Invalid config: "subscriptions" must be an array`);
  }

  const subscriptions: Subscription[] = raw.subscriptions.map((item, idx) => {
    if (!item || typeof item.name !== "string" || typeof item.url !== "string") {
      throw new Error(`Invalid subscription at index ${idx}: requires string "name" and "url"`);
    }
    return { name: item.name.trim(), url: item.url.trim() };
  });

  return { subscriptions };
}
