import { atomicWriteFile } from "./cache";
import { getDataFilePath } from "./paths";

export interface Subscription {
  name: string;
  url: string;
  cacheTtlMin?: number;
}

export interface RuleConfig {
  name: string;
  url: string;
  cacheTtlHours?: number;
}

export interface Config {
  password?: string;
  filter?: string;
  activeRuleUrl?: string;
  rules: RuleConfig[];
  customRules?: string[];
  subscriptions: Subscription[];
}

interface LegacyConfig extends Partial<Config> {
  ruleUrl?: string;
  ruleCacheTtlHours?: number;
}

export async function loadConfig(path = getDataFilePath("config.json")): Promise<Config> {
  const file = Bun.file(path);
  if (!(await file.exists())) {
    return { rules: [], subscriptions: [] };
  }

  const raw = (await file.json()) as LegacyConfig;
  if (!Array.isArray(raw.subscriptions)) {
    throw new Error(`Invalid config: "subscriptions" must be an array`);
  }
  if (raw.filter !== undefined && typeof raw.filter !== "string") {
    throw new Error(`Invalid config: "filter" must be a string`);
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

  let rules: RuleConfig[] = [];
  if (Array.isArray(raw.rules)) {
    rules = raw.rules.map((item, idx) => {
      if (!item || typeof item.name !== "string" || typeof item.url !== "string") {
        throw new Error(`Invalid rule at index ${idx}: requires string "name" and "url"`);
      }
      const cacheTtlHours =
        typeof item.cacheTtlHours === "number" && item.cacheTtlHours > 0
          ? item.cacheTtlHours
          : undefined;
      return {
        name: item.name.trim(),
        url: item.url.trim(),
        ...(cacheTtlHours ? { cacheTtlHours } : {}),
      };
    });
  } else if (typeof raw.ruleUrl === "string" && raw.ruleUrl.trim()) {
    const legacyTtl =
      typeof raw.ruleCacheTtlHours === "number" && raw.ruleCacheTtlHours > 0
        ? raw.ruleCacheTtlHours
        : undefined;
    rules = [
      {
        name: "默认规则",
        url: raw.ruleUrl.trim(),
        ...(legacyTtl ? { cacheTtlHours: legacyTtl } : {}),
      },
    ];
  }

  const activeRuleUrl =
    typeof raw.activeRuleUrl === "string" && raw.activeRuleUrl.trim()
      ? raw.activeRuleUrl.trim()
      : rules[0]?.url;

  const customRules = Array.isArray(raw.customRules)
    ? raw.customRules
        .filter((line): line is string => typeof line === "string")
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
    : undefined;

  return {
    password: raw.password?.trim() || undefined,
    filter: raw.filter?.trim() || undefined,
    activeRuleUrl,
    rules,
    ...(customRules && customRules.length > 0 ? { customRules } : {}),
    subscriptions,
  };
}

export async function saveConfig(config: Config, path = getDataFilePath("config.json")): Promise<void> {
  const payload: Config = {
    ...(config.password ? { password: config.password } : {}),
    ...(config.filter ? { filter: config.filter } : {}),
    ...(config.activeRuleUrl ? { activeRuleUrl: config.activeRuleUrl } : {}),
    rules: config.rules,
    ...(config.customRules && config.customRules.length > 0
      ? { customRules: config.customRules }
      : {}),
    subscriptions: config.subscriptions,
  };
  await atomicWriteFile(path, `${JSON.stringify(payload, null, 2)}\n`);
}

const configQueues = new Map<string, Promise<unknown>>();

export function updateConfig<T>(
  mutator: (
    config: Config,
  ) => { save?: boolean; result: T } | Promise<{ save?: boolean; result: T }>,
  path = getDataFilePath("config.json"),
): Promise<T> {
  const prev = configQueues.get(path) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      const config = await loadConfig(path);
      const { save = true, result } = await mutator(config);
      if (save) {
        await saveConfig(config, path);
      }
      return result;
    });
  configQueues.set(path, next);
  void next.finally(() => {
    if (configQueues.get(path) === next) {
      configQueues.delete(path);
    }
  });
  return next;
}
