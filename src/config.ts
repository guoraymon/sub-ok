export interface Subscription {
  name: string;
  url: string;
  cacheTtlMin?: number;
}

export interface Config {
  filter?: string;
  ruleUrl?: string;
  ruleCacheTtlHours?: number;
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
  if (raw.filter !== undefined && typeof raw.filter !== "string") {
    throw new Error(`Invalid config: "filter" must be a string`);
  }
  if (raw.ruleUrl !== undefined && typeof raw.ruleUrl !== "string") {
    throw new Error(`Invalid config: "ruleUrl" must be a string`);
  }

  const subscriptions: Subscription[] = raw.subscriptions.map((item, idx) => {
    if (!item || typeof item.name !== "string" || typeof item.url !== "string") {
      throw new Error(`Invalid subscription at index ${idx}: requires string "name" and "url"`);
    }
    const cacheTtlMin =
      typeof item.cacheTtlMin === "number" && item.cacheTtlMin > 0
        ? item.cacheTtlMin
        : undefined;
    return {
      name: item.name.trim(),
      url: item.url.trim(),
      ...(cacheTtlMin ? { cacheTtlMin } : {}),
    };
  });

  return {
    filter: raw.filter?.trim() || undefined,
    ruleUrl: raw.ruleUrl?.trim() || undefined,
    ruleCacheTtlHours:
      typeof raw.ruleCacheTtlHours === "number" && raw.ruleCacheTtlHours > 0
        ? raw.ruleCacheTtlHours
        : undefined,
    subscriptions,
  };
}

export async function saveConfig(config: Config, path = "./config.json"): Promise<void> {
  const payload: Config = {
    ...(config.filter ? { filter: config.filter } : {}),
    ...(config.ruleUrl ? { ruleUrl: config.ruleUrl } : {}),
    ...(config.ruleCacheTtlHours ? { ruleCacheTtlHours: config.ruleCacheTtlHours } : {}),
    subscriptions: config.subscriptions,
  };
  await Bun.write(path, `${JSON.stringify(payload, null, 2)}\n`);
}
