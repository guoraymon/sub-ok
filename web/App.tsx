import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface Subscription {
  name: string;
  url: string;
  cacheTtlMin: number;
  updatedAt: string | null;
  nodeCount: number;
  error: string | null;
}

interface SubscriptionsResponse {
  subscriptions: Subscription[];
  filter: string;
  lastUpdatedAt: string | null;
  allNodeNames: string[];
  subToken: string;
  rules?: RulesResponse;
}

interface RuleItem {
  name: string;
  url: string;
  cacheTtlHours: number;
  updatedAt: string | null;
  groupCount: number;
  ruleCount: number;
  groupNames?: string[];
}

interface RulesResponse {
  activeRuleUrl: string;
  customRules: string[];
  rules: RuleItem[];
}

const SUPPORTED_RULE_TYPES = new Set([
  "DOMAIN",
  "DOMAIN-SUFFIX",
  "DOMAIN-KEYWORD",
  "GEOIP",
  "IP-CIDR",
  "IP-CIDR6",
  "SRC-IP-CIDR",
  "SRC-PORT",
  "DST-PORT",
  "PROCESS-NAME",
  "PROCESS-PATH",
  "MATCH",
]);

const NO_RESOLVE_RULE_TYPES = new Set([
  "IP-CIDR",
  "IP-CIDR6",
  "SRC-IP-CIDR",
  "GEOIP",
  "IP-ASN",
]);

const BUILTIN_RULE_TARGETS = ["DIRECT", "REJECT", "REJECT-DROP", "PASS"];

const FILTER_PRESETS: { label: string; pattern: string }[] = [
  { label: "常用地区", pattern: "香港|日本|新加坡|美国|台湾|HK|JP|SG|US|TW" },
  { label: "排除信息节点", pattern: "^(?!.*(到期|剩余|流量|官网|套餐|重置|群组)).*$" },
  {
    label: "排除高倍率",
    pattern: "^(?!.*((?:[2-9]|[1-9]\\d+)(?:\\.\\d+)?[xX]|×(?:[2-9]|[1-9]\\d+)(?:\\.\\d+)?|(?:[2-9]|[1-9]\\d+)(?:\\.\\d+)?倍)).*$",
  },
];

type FilterViewTab = "all" | "matched" | "excluded";

interface DeleteConfirmState {
  kind: "subscription" | "rule";
  index: number;
  name: string;
}

function maskToken(token: string): string {
  if (token.length <= 10) return "••••••••";
  return `${token.slice(0, 4)}••••••••${token.slice(-4)}`;
}

function maskSubscriptionUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const tail = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    if (!tail || tail === "/") return `${parsed.origin}/`;
    if (tail.length <= 12) return `${parsed.origin}/••••••`;
    return `${parsed.origin}${tail.slice(0, 6)}••••••${tail.slice(-4)}`;
  } catch {
    if (rawUrl.length <= 16) return "••••••••";
    return `${rawUrl.slice(0, 10)}••••••${rawUrl.slice(-4)}`;
  }
}

function formatTime(iso: string | null): string {
  if (!iso) return "尚未更新";
  return new Date(iso).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [subToken, setSubToken] = useState("");

  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [refreshingIndex, setRefreshingIndex] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [showSubToken, setShowSubToken] = useState(false);
  const [revealedSubUrls, setRevealedSubUrls] = useState<Record<number, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  const [filter, setFilter] = useState("");
  const [savedFilter, setSavedFilter] = useState("");
  const [allNodeNames, setAllNodeNames] = useState<string[]>([]);
  const [savingFilter, setSavingFilter] = useState(false);
  const [filterSavedHint, setFilterSavedHint] = useState(false);
  const [filterViewTab, setFilterViewTab] = useState<FilterViewTab>("all");

  const [rules, setRules] = useState<RuleItem[]>([]);
  const [activeRuleUrl, setActiveRuleUrl] = useState("");
  const [customRulesText, setCustomRulesText] = useState("");
  const [savedCustomRulesText, setSavedCustomRulesText] = useState("");
  const [savingCustomRules, setSavingCustomRules] = useState(false);
  const [customRulesSavedHint, setCustomRulesSavedHint] = useState(false);
  const [refreshingRuleIndex, setRefreshingRuleIndex] = useState<number | null>(null);
  const customRulesRef = useRef<HTMLTextAreaElement | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [cacheTtlMin, setCacheTtlMin] = useState("10");
  const [saving, setSaving] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const [ruleDialogOpen, setRuleDialogOpen] = useState(false);
  const [editingRuleIndex, setEditingRuleIndex] = useState<number | null>(null);
  const [ruleName, setRuleName] = useState("");
  const [ruleUrlInput, setRuleUrlInput] = useState("");
  const [ruleTtlHours, setRuleTtlHours] = useState("24");
  const [savingRule, setSavingRule] = useState(false);
  const [ruleDialogError, setRuleDialogError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<DeleteConfirmState | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const subUrl = subToken
    ? `${window.location.origin}/sub?token=${encodeURIComponent(subToken)}`
    : `${window.location.origin}/sub`;

  const displaySubUrl =
    subToken && !showSubToken
      ? `${window.location.origin}/sub?token=${maskToken(subToken)}`
      : subUrl;

  const clashInstallUrl = `clash://install-config?url=${encodeURIComponent(subUrl)}&name=${encodeURIComponent("sub-ok")}`;

  const apiFetch = useCallback(async (input: string, init?: RequestInit): Promise<Response> => {
    const res = await fetch(input, init);
    if (res.status === 401) {
      setAuthRequired(true);
      setAuthenticated(false);
      setLoginError("登录已失效，请重新登录");
    }
    return res;
  }, []);

  const applyResponse = (data: SubscriptionsResponse, syncFilter = false) => {
    setSubscriptions(data.subscriptions);
    setSavedFilter(data.filter);
    if (syncFilter) {
      setFilter(data.filter);
    }
    setLastUpdatedAt(data.lastUpdatedAt);
    setAllNodeNames(data.allNodeNames);
    setSubToken(data.subToken ?? "");
    if (data.rules) {
      applyRulesResponse(data.rules, false);
    }
  };

  const applyRulesResponse = (data: RulesResponse, syncCustomRules = true) => {
    setRules(data.rules);
    setActiveRuleUrl(data.activeRuleUrl);
    const joined = data.customRules.join("\n");
    setSavedCustomRulesText(joined);
    if (syncCustomRules) {
      setCustomRulesText(joined);
    }
  };

  const fetchAll = useCallback(async () => {
    try {
      setError(null);
      const [subRes, rulesRes] = await Promise.all([
        apiFetch("/api/subscriptions"),
        apiFetch("/api/rules"),
      ]);
      if (subRes.status === 401 || rulesRes.status === 401) return;
      if (!subRes.ok) throw new Error(`HTTP ${subRes.status}`);
      if (!rulesRes.ok) throw new Error(`HTTP ${rulesRes.status}`);
      applyResponse((await subRes.json()) as SubscriptionsResponse, true);
      applyRulesResponse((await rulesRes.json()) as RulesResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载配置失败");
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/auth/status");
        if (!res.ok) {
          throw new Error(`获取鉴权状态失败 (HTTP ${res.status})`);
        }
        const data = (await res.json()) as { required: boolean; authenticated: boolean };
        setAuthRequired(data.required);
        setAuthenticated(data.authenticated);
        if (data.authenticated) {
          await fetchAll();
        } else {
          setLoading(false);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "获取鉴权状态失败");
        setLoading(false);
      } finally {
        setAuthChecked(true);
      }
    })();
  }, [fetchAll]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: loginPassword }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? "密码错误");
      }
      setAuthenticated(true);
      setLoginPassword("");
      setLoading(true);
      await fetchAll();
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "登录失败");
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setAuthenticated(false);
  };

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(subUrl);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = subUrl;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(textarea);
        if (!ok) throw new Error("复制失败，请手动复制订阅地址");
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "复制失败，请手动复制订阅地址");
    }
  };

  const handleRefreshAll = async () => {
    setRefreshingAll(true);
    setError(null);
    try {
      const res = await apiFetch("/api/refresh", { method: "POST" });
      if (res.status === 401) return;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      applyResponse((await res.json()) as SubscriptionsResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "刷新订阅失败");
    } finally {
      setRefreshingAll(false);
    }
  };

  const handleRefreshOne = async (idx: number) => {
    setRefreshingIndex(idx);
    setError(null);
    try {
      const res = await apiFetch(`/api/subscriptions/${idx}/refresh`, { method: "POST" });
      if (res.status === 401) return;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      applyResponse((await res.json()) as SubscriptionsResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "刷新订阅失败");
    } finally {
      setRefreshingIndex(null);
    }
  };

  const handleSaveFilter = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingFilter(true);
    setError(null);
    try {
      const res = await apiFetch("/api/filter", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filter: filter.trim() }),
      });
      if (res.status === 401) return;
      const data = (await res.json()) as {
        filter?: string;
        rules?: RulesResponse;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      const nextFilter = data.filter ?? "";
      setFilter(nextFilter);
      setSavedFilter(nextFilter);
      if (data.rules) {
        applyRulesResponse(data.rules, false);
      }
      setFilterSavedHint(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存过滤规则失败");
    } finally {
      setSavingFilter(false);
    }
  };

  useEffect(() => {
    if (!filterSavedHint) return;
    const timer = setTimeout(() => setFilterSavedHint(false), 2000);
    return () => clearTimeout(timer);
  }, [filterSavedHint]);

  useEffect(() => {
    if (!customRulesSavedHint) return;
    const timer = setTimeout(() => setCustomRulesSavedHint(false), 2000);
    return () => clearTimeout(timer);
  }, [customRulesSavedHint]);

  const handleSelectActiveRule = async (targetUrl: string) => {
    setError(null);
    try {
      const res = await apiFetch("/api/rules/active", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ activeRuleUrl: targetUrl }),
      });
      if (res.status === 401) return;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      applyRulesResponse((await res.json()) as RulesResponse, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换分流规则失败");
    }
  };

  const handleRefreshRule = async (idx: number) => {
    setRefreshingRuleIndex(idx);
    setError(null);
    try {
      const res = await apiFetch(`/api/rules/${idx}/refresh`, { method: "POST" });
      if (res.status === 401) return;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      applyRulesResponse((await res.json()) as RulesResponse, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新分流规则失败");
    } finally {
      setRefreshingRuleIndex(null);
    }
  };

  const openAddRuleDialog = () => {
    setEditingRuleIndex(null);
    setRuleName("");
    setRuleUrlInput("");
    setRuleTtlHours("24");
    setRuleDialogError(null);
    setRuleDialogOpen(true);
  };

  const openEditRuleDialog = (idx: number, rule: RuleItem) => {
    setEditingRuleIndex(idx);
    setRuleName(rule.name);
    setRuleUrlInput(rule.url);
    setRuleTtlHours(String(rule.cacheTtlHours));
    setRuleDialogError(null);
    setRuleDialogOpen(true);
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleName.trim() || !ruleUrlInput.trim()) return;

    const trimmedUrl = ruleUrlInput.trim();
    const prevUrl = editingRuleIndex !== null ? rules[editingRuleIndex]?.url : null;
    const shouldAutoRefresh = editingRuleIndex === null || prevUrl !== trimmedUrl;

    setSavingRule(true);
    setRuleDialogError(null);
    try {
      const endpoint =
        editingRuleIndex === null ? "/api/rules" : `/api/rules/${editingRuleIndex}`;
      const method = editingRuleIndex === null ? "POST" : "PUT";
      const res = await apiFetch(endpoint, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: ruleName.trim(),
          url: trimmedUrl,
          cacheTtlHours: Number(ruleTtlHours),
        }),
      });
      if (res.status === 401) return;
      const data = (await res.json()) as RulesResponse & { error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      applyRulesResponse(data, false);
      setRuleDialogOpen(false);
      if (shouldAutoRefresh) {
        const targetIdx = editingRuleIndex ?? data.rules.length - 1;
        if (targetIdx >= 0 && targetIdx < data.rules.length) {
          void handleRefreshRule(targetIdx);
        }
      }
    } catch (err) {
      setRuleDialogError(err instanceof Error ? err.message : "保存分流规则失败");
    } finally {
      setSavingRule(false);
    }
  };

  const requestDeleteRule = (idx: number, rule: RuleItem) => {
    setDeleteError(null);
    setDeleteTarget({ kind: "rule", index: idx, name: rule.name });
  };

  const handleSaveCustomRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCustomRules(true);
    setError(null);
    try {
      const lines = customRulesText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      const res = await apiFetch("/api/rules/custom", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ customRules: lines }),
      });
      if (res.status === 401) return;
      const data = (await res.json()) as RulesResponse & { error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      applyRulesResponse(data, true);
      setCustomRulesSavedHint(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存自定义规则失败");
    } finally {
      setSavingCustomRules(false);
    }
  };

  const openAddDialog = () => {
    setEditingIndex(null);
    setName("");
    setUrl("");
    setCacheTtlMin("10");
    setDialogError(null);
    setDialogOpen(true);
  };

  const openEditDialog = (idx: number, sub: Subscription) => {
    setEditingIndex(idx);
    setName(sub.name);
    setUrl(sub.url);
    setCacheTtlMin(String(sub.cacheTtlMin));
    setDialogError(null);
    setDialogOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !url.trim()) return;

    const trimmedUrl = url.trim();
    const prevUrl = editingIndex !== null ? subscriptions[editingIndex]?.url : null;
    const shouldAutoRefresh = editingIndex === null || prevUrl !== trimmedUrl;

    setSaving(true);
    setDialogError(null);
    try {
      const endpoint =
        editingIndex === null ? "/api/subscriptions" : `/api/subscriptions/${editingIndex}`;
      const method = editingIndex === null ? "POST" : "PUT";
      const res = await apiFetch(endpoint, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          url: trimmedUrl,
          cacheTtlMin: Number(cacheTtlMin),
        }),
      });
      if (res.status === 401) return;
      const data = (await res.json()) as SubscriptionsResponse & { error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      applyResponse(data);
      setDialogOpen(false);
      if (shouldAutoRefresh) {
        const targetIdx = editingIndex ?? data.subscriptions.length - 1;
        if (targetIdx >= 0 && targetIdx < data.subscriptions.length) {
          void handleRefreshOne(targetIdx);
        }
      }
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const requestDeleteSubscription = (idx: number, sub: Subscription) => {
    setDeleteError(null);
    setDeleteTarget({ kind: "subscription", index: idx, name: sub.name });
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      if (deleteTarget.kind === "subscription") {
        const res = await apiFetch(`/api/subscriptions/${deleteTarget.index}`, {
          method: "DELETE",
        });
        if (res.status === 401) return;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        applyResponse((await res.json()) as SubscriptionsResponse);
        setRevealedSubUrls({});
      } else {
        const res = await apiFetch(`/api/rules/${deleteTarget.index}`, { method: "DELETE" });
        if (res.status === 401) return;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        applyRulesResponse((await res.json()) as RulesResponse, false);
      }
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setDeleting(false);
    }
  };

  const toggleSubUrlReveal = (idx: number) => {
    setRevealedSubUrls((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const filterDirty = filter.trim() !== savedFilter;

  const normalizeCustomRules = (raw: string) =>
    raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join("\n");
  const customRulesDirty =
    normalizeCustomRules(customRulesText) !== normalizeCustomRules(savedCustomRulesText);

  const savedOutputNodes = (() => {
    const pattern = savedFilter.trim();
    if (!pattern) return allNodeNames;
    try {
      const regex = new RegExp(pattern);
      return allNodeNames.filter((nodeName) => regex.test(nodeName));
    } catch {
      return allNodeNames;
    }
  })();

  const activeRule = rules.find((r) => r.url === activeRuleUrl) ?? null;
  const hasGroupNamesField = Boolean(activeRule && Array.isArray(activeRule.groupNames));
  const activeGroupNames = activeRule?.groupNames ?? [];
  const quickInsertTargets = [
    ...activeGroupNames,
    "DIRECT",
    "REJECT",
  ];

  const handleInsertRuleTarget = (target: string) => {
    const el = customRulesRef.current;
    if (!el) {
      setCustomRulesText((prev) => (prev ? `${prev}${target}` : target));
      if (customRulesSavedHint) setCustomRulesSavedHint(false);
      return;
    }
    const start = el.selectionStart ?? customRulesText.length;
    const end = el.selectionEnd ?? customRulesText.length;
    const before = customRulesText.slice(0, start);
    const after = customRulesText.slice(end);
    const needsComma =
      before.length > 0 && !before.endsWith(",") && !before.endsWith("\n") && !before.endsWith(" ");
    const insertion = `${needsComma ? "," : ""}${target}`;
    const next = `${before}${insertion}${after}`;
    setCustomRulesText(next);
    if (customRulesSavedHint) setCustomRulesSavedHint(false);
    requestAnimationFrame(() => {
      el.focus();
      const cursor = start + insertion.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  const customRuleWarnings = (() => {
    const canCheckTargets =
      !activeRule || (Boolean(activeRule.updatedAt) && hasGroupNamesField);
    const validTargets = new Set<string>([
      ...BUILTIN_RULE_TARGETS,
      ...activeGroupNames,
      ...savedOutputNodes,
    ]);
    const warnings: { lineNo: number; message: string }[] = [];
    const lines = customRulesText.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.trim();
      if (!line || line.startsWith("#")) continue;
      const parts = line.split(",").map((p) => p.trim());
      const type = parts[0] ?? "";
      if (!SUPPORTED_RULE_TYPES.has(type)) {
        warnings.push({
          lineNo: i + 1,
          message: `不支持的规则类型「${type || "空"}」（生成 YAML 时将被跳过）`,
        });
        continue;
      }
      const hasNoResolve = parts.at(-1) === "no-resolve";
      if (hasNoResolve && !NO_RESOLVE_RULE_TYPES.has(type)) {
        warnings.push({
          lineNo: i + 1,
          message: `规则类型「${type}」不支持 no-resolve（仅 IP / GEOIP 规则可用，生成 YAML 时将被跳过）`,
        });
        continue;
      }
      if (type === "MATCH") {
        if (parts.length !== 2 || !parts[1]) {
          warnings.push({
            lineNo: i + 1,
            message: "MATCH 规则格式应为 MATCH,策略组",
          });
          continue;
        }
      } else {
        const expectedLen = hasNoResolve ? 4 : 3;
        if (parts.length !== expectedLen || !parts[1] || !parts[2]) {
          warnings.push({
            lineNo: i + 1,
            message: `参数格式有误，标准格式为 ${type},匹配值,策略组`,
          });
          continue;
        }
      }
      const target = hasNoResolve ? parts.at(-2) : parts.at(-1);
      if (canCheckTargets && target && !validTargets.has(target)) {
        warnings.push({
          lineNo: i + 1,
          message: `目标策略组或节点「${target}」在当前生效配置中不存在（生成 YAML 时将被丢弃）`,
        });
      }
    }
    return warnings;
  })();

  const filterPreview = (() => {
    const pattern = filter.trim();
    if (!pattern) {
      return { matched: allNodeNames, excluded: [] as string[], invalid: false };
    }
    try {
      const regex = new RegExp(pattern);
      const matched: string[] = [];
      const excluded: string[] = [];
      for (const nodeName of allNodeNames) {
        if (regex.test(nodeName)) matched.push(nodeName);
        else excluded.push(nodeName);
      }
      return { matched, excluded, invalid: false };
    } catch {
      return { matched: [] as string[], excluded: allNodeNames, invalid: true };
    }
  })();

  if (!authChecked) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <p className="text-sm text-muted-foreground">加载中...</p>
      </main>
    );
  }

  if (authRequired && !authenticated) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Lock className="h-4 w-4" />
              sub-ok 访问验证
            </CardTitle>
            <CardDescription>请输入访问密码以进入管理面板</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleLogin} className="space-y-4">
              <Input
                type="password"
                placeholder="输入访问密码"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                autoFocus
                required
              />
              {loginError && <p className="text-xs text-destructive">{loginError}</p>}
              <Button type="submit" className="w-full" disabled={loggingIn}>
                {loggingIn ? "验证中..." : "登录"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">sub-ok 管理面板</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            轻量级多机场订阅聚合与 Clash 分流管理
          </p>
        </div>

        {authRequired && (
          <Button variant="outline" size="sm" onClick={handleLogout}>
            <LogOut className="h-4 w-4" />
            退出登录
          </Button>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="fixed top-4 right-4 z-50 flex max-w-md items-start gap-3 rounded-md border border-destructive/40 bg-background px-4 py-3 text-sm text-destructive shadow-lg"
        >
          <span className="flex-1 break-words">{error}</span>
          <button
            type="button"
            aria-label="关闭错误提示"
            onClick={() => setError(null)}
            className="shrink-0 text-destructive/70 hover:text-destructive"
          >
            ✕
          </button>
        </div>
      )}

      <Card className="border-primary/20 bg-muted/20">
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-md border bg-background px-3.5 py-2.5">
                <div className="text-xs text-muted-foreground">最终输出节点</div>
                <div className="mt-1 text-sm font-semibold">
                  {loading ? (
                    "..."
                  ) : (
                    <>
                      保留 {savedOutputNodes.length}
                      <span className="ml-1 font-normal text-muted-foreground">
                        / 总计 {allNodeNames.length}
                      </span>
                    </>
                  )}
                </div>
              </div>
              <div className="rounded-md border bg-background px-3.5 py-2.5">
                <div className="text-xs text-muted-foreground">当前生效分流规则</div>
                <div className="mt-1 truncate text-sm font-semibold">
                  {loading ? (
                    "..."
                  ) : activeRule ? (
                    activeRule.name
                  ) : (
                    <span className="font-normal text-muted-foreground">未启用远程规则</span>
                  )}
                </div>
              </div>
              <div className="rounded-md border bg-background px-3.5 py-2.5">
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Clock className="h-3 w-3" />
                  最近更新时间
                </div>
                <div className="mt-1 text-sm font-medium">{formatTime(lastUpdatedAt)}</div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-background px-3 py-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="shrink-0 text-xs font-medium text-muted-foreground">聚合地址</span>
              <code className="truncate font-mono text-xs text-foreground">{displaySubUrl}</code>
              {subToken && (
                <button
                  type="button"
                  onClick={() => setShowSubToken((v) => !v)}
                  className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                  aria-label={showSubToken ? "隐藏订阅 Token" : "显示完整订阅地址"}
                  title={showSubToken ? "隐藏订阅 Token" : "显示完整订阅地址"}
                >
                  {showSubToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={handleCopy}>
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? "已复制" : "复制订阅地址"}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  window.location.href = clashInstallUrl;
                }}
              >
                <Download className="h-4 w-4" />
                一键导入 Clash
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => window.open(subUrl, "_blank", "noopener,noreferrer")}
              >
                <ExternalLink className="h-4 w-4" />
                预览 YAML
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>订阅列表</CardTitle>
              <CardDescription className="mt-1">
                管理上游机场订阅源，节点名称会自动添加订阅名作为前缀防冲突
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleRefreshAll}
                disabled={refreshingAll || refreshingIndex !== null || subscriptions.length === 0}
              >
                <RefreshCw className={`h-4 w-4 ${refreshingAll ? "animate-spin" : ""}`} />
                {refreshingAll ? "刷新中..." : "全部刷新"}
              </Button>
              <Button size="sm" onClick={openAddDialog}>
                <Plus className="h-4 w-4" />
                新增订阅
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">加载中...</p>
          ) : subscriptions.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              暂无订阅，点击右上角「新增订阅」添加。
            </p>
          ) : (
            <Table className="min-w-[640px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-32">名称</TableHead>
                  <TableHead>订阅地址（默认脱敏）</TableHead>
                  <TableHead className="w-36">节点 / 状态</TableHead>
                  <TableHead className="w-40">更新时间</TableHead>
                  <TableHead className="w-28 text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {subscriptions.map((sub, idx) => {
                  const isRefreshing = refreshingAll || refreshingIndex === idx;
                  const isRevealed = Boolean(revealedSubUrls[idx]);
                  return (
                    <TableRow key={`${sub.name}-${idx}`}>
                      <TableCell className="font-medium whitespace-nowrap">{sub.name}</TableCell>
                      <TableCell className="max-w-xs font-mono text-xs text-muted-foreground">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate">
                            {isRevealed ? sub.url : maskSubscriptionUrl(sub.url)}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleSubUrlReveal(idx)}
                            className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                            aria-label={isRevealed ? "隐藏完整订阅地址" : "查看完整订阅地址"}
                            title={isRevealed ? "隐藏完整订阅地址" : "查看完整订阅地址"}
                          >
                            {isRevealed ? (
                              <EyeOff className="h-3.5 w-3.5" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">
                        {sub.error ? (
                          <span className="text-destructive" title={sub.error}>
                            失败：{sub.error}
                            {sub.nodeCount > 0 ? `（保留 ${sub.nodeCount}）` : ""}
                          </span>
                        ) : sub.updatedAt ? (
                          <span className="text-foreground">{sub.nodeCount} 个节点</span>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        <div>{formatTime(sub.updatedAt)}</div>
                        <div className="text-[11px] opacity-75">缓存 {sub.cacheTtlMin} 分钟</div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="更新订阅"
                            title="立即拉取更新"
                            disabled={isRefreshing}
                            onClick={() => handleRefreshOne(idx)}
                          >
                            <RefreshCw
                              className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`}
                            />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="编辑订阅"
                            title="编辑订阅"
                            onClick={() => openEditDialog(idx, sub)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="删除订阅"
                            title="删除订阅"
                            onClick={() => requestDeleteSubscription(idx, sub)}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                节点过滤
                {filterDirty && (
                  <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs font-normal text-amber-700 dark:text-amber-400">
                    未保存（仅预览）
                  </span>
                )}
              </CardTitle>
              <CardDescription className="mt-1">
                输入正则表达式实时预览保留与过滤掉的节点（如{" "}
                <code className="rounded bg-muted px-1 py-0.5 text-xs">日本|香港</code>
                ），留空表示不过滤
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleSaveFilter} className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="min-w-[220px] flex-1 font-mono text-xs"
                placeholder="输入正则表达式，留空表示不过滤"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  if (filterSavedHint) setFilterSavedHint(false);
                }}
              />
              <Button
                type="submit"
                disabled={savingFilter || filterPreview.invalid || !filterDirty}
              >
                {savingFilter ? (
                  "保存中..."
                ) : filterSavedHint && !filterDirty ? (
                  <>
                    <Check className="h-4 w-4" />
                    已保存
                  </>
                ) : (
                  "保存"
                )}
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-muted-foreground">快捷正则：</span>
              {FILTER_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setFilter(preset.pattern);
                    if (filterSavedHint) setFilterSavedHint(false);
                  }}
                  className="rounded border bg-muted/50 px-2 py-0.5 text-xs text-foreground transition-colors hover:bg-muted cursor-pointer"
                  title={preset.pattern}
                >
                  {preset.label}
                </button>
              ))}
              {filter && (
                <button
                  type="button"
                  onClick={() => {
                    setFilter("");
                    if (filterSavedHint) setFilterSavedHint(false);
                  }}
                  className="rounded px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                >
                  清空
                </button>
              )}
            </div>
          </form>

          {filterPreview.invalid ? (
            <p className="text-xs text-destructive">正则表达式语法错误</p>
          ) : allNodeNames.length === 0 ? (
            <p className="text-xs text-muted-foreground">暂无缓存节点，请先刷新订阅。</p>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  保留{" "}
                  <span className="font-medium text-foreground">{filterPreview.matched.length}</span>{" "}
                  / 共 {allNodeNames.length} 个节点
                  {filterPreview.excluded.length > 0
                    ? `（已过滤 ${filterPreview.excluded.length} 个）`
                    : ""}
                </p>

                <div className="inline-flex rounded-md border bg-muted/40 p-0.5 text-xs">
                  {(
                    [
                      { id: "all", label: `全部 (${allNodeNames.length})` },
                      { id: "matched", label: `保留 (${filterPreview.matched.length})` },
                      { id: "excluded", label: `已过滤 (${filterPreview.excluded.length})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilterViewTab(tab.id)}
                      className={`rounded px-2.5 py-1 transition-colors cursor-pointer ${
                        filterViewTab === tab.id
                          ? "bg-background font-medium text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex max-h-56 flex-wrap gap-1.5 overflow-auto rounded-md border p-3">
                {filterViewTab === "matched" && filterPreview.matched.length === 0 && (
                  <span className="text-xs text-muted-foreground">当前条件下无保留节点</span>
                )}
                {filterViewTab === "excluded" && filterPreview.excluded.length === 0 && (
                  <span className="text-xs text-muted-foreground">当前没有被过滤的节点</span>
                )}
                {(filterViewTab === "all" || filterViewTab === "matched") &&
                  filterPreview.matched.map((nodeName) => (
                    <span
                      key={`keep-${nodeName}`}
                      className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-700 dark:text-emerald-400"
                    >
                      {nodeName}
                    </span>
                  ))}
                {(filterViewTab === "all" || filterViewTab === "excluded") &&
                  filterPreview.excluded.map((nodeName) => (
                    <span
                      key={`drop-${nodeName}`}
                      className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground line-through opacity-55"
                    >
                      {nodeName}
                    </span>
                  ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>分流规则（Clash）</CardTitle>
              <CardDescription className="mt-1">
                可配置多套 ACL4SSR 规则并单选启用（再次点击当前启用行可取消启用），每套规则独立缓存
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {activeRuleUrl && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => handleSelectActiveRule("")}
                >
                  取消启用远程规则
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={openAddRuleDialog}>
                <Plus className="h-4 w-4" />
                新增规则
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          {rules.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              暂无分流规则，点击右上角「新增规则」添加。
            </p>
          ) : (
            <Table className="min-w-[680px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-16">启用</TableHead>
                  <TableHead className="w-44">名称</TableHead>
                  <TableHead>规则地址</TableHead>
                  <TableHead className="w-36">策略组 / 规则</TableHead>
                  <TableHead className="w-40">更新时间</TableHead>
                  <TableHead className="w-28 text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rules.map((rule, idx) => {
                  const isActive = rule.url === activeRuleUrl;
                  const isRefreshing = refreshingRuleIndex === idx;
                  return (
                    <TableRow
                      key={`${rule.name}-${idx}`}
                      onClick={() => handleSelectActiveRule(isActive ? "" : rule.url)}
                      className={`cursor-pointer ${isActive ? "bg-primary/5 hover:bg-primary/10" : ""}`}
                    >
                      <TableCell>
                        <input
                          type="radio"
                          name="active-rule"
                          checked={isActive}
                          onChange={() => {}}
                          className="h-4 w-4 cursor-pointer accent-primary"
                          aria-label={isActive ? `取消启用 ${rule.name}` : `启用 ${rule.name}`}
                          title={isActive ? "点击取消启用" : "点击启用该分流规则"}
                        />
                      </TableCell>
                      <TableCell className="font-medium">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{rule.name}</span>
                          {isActive && (
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-normal text-emerald-700 dark:text-emerald-400">
                              生效中
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell
                        className="max-w-xs truncate font-mono text-xs text-muted-foreground"
                        title={rule.url}
                      >
                        {rule.url}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {rule.updatedAt ? `${rule.groupCount} 组 / ${rule.ruleCount} 条` : "-"}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        <div>{formatTime(rule.updatedAt)}</div>
                        <div className="text-[11px] opacity-75">
                          缓存 {rule.cacheTtlHours} 小时
                        </div>
                      </TableCell>
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="更新规则"
                            title="立即更新规则缓存"
                            disabled={isRefreshing}
                            onClick={() => handleRefreshRule(idx)}
                          >
                            <RefreshCw
                              className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`}
                            />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="编辑规则"
                            title="编辑规则"
                            onClick={() => openEditRuleDialog(idx, rule)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="删除规则"
                            title="删除规则"
                            onClick={() => requestDeleteRule(idx, rule)}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}

          <form onSubmit={handleSaveCustomRules} className="space-y-2.5 border-t pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-sm font-medium" htmlFor="custom-rules">
                <span>自定义补充规则（优先于远程分流规则匹配，每行一条，支持 # 注释）</span>
                {customRulesDirty && (
                  <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs font-normal text-amber-700 dark:text-amber-400">
                    未保存更改
                  </span>
                )}
              </label>
              <Button
                type="submit"
                size="sm"
                disabled={savingCustomRules || !customRulesDirty}
              >
                {savingCustomRules ? (
                  "保存中..."
                ) : customRulesSavedHint && !customRulesDirty ? (
                  <>
                    <Check className="h-4 w-4" />
                    已保存
                  </>
                ) : (
                  "保存自定义规则"
                )}
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-muted-foreground">点击插入目标组：</span>
              {quickInsertTargets.map((target) => (
                <button
                  key={target}
                  type="button"
                  onClick={() => handleInsertRuleTarget(target)}
                  className="rounded border bg-muted/50 px-2 py-0.5 font-mono text-xs text-foreground transition-colors hover:bg-muted cursor-pointer"
                  title={`在光标处插入 ${target}`}
                >
                  {target}
                </button>
              ))}
              {activeRule && !activeRule.updatedAt && (
                <span className="text-muted-foreground">（刷新生效规则后可展示远程策略组）</span>
              )}
            </div>

            <textarea
              ref={customRulesRef}
              id="custom-rules"
              rows={5}
              placeholder={
                "# 示例：OpenAI 走节点选择\nDOMAIN-SUFFIX,openai.com,🚀 节点选择\nDOMAIN-SUFFIX,example.com,DIRECT"
              }
              value={customRulesText}
              onChange={(e) => {
                setCustomRulesText(e.target.value);
                if (customRulesSavedHint) setCustomRulesSavedHint(false);
              }}
              className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs shadow-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />

            {customRuleWarnings.length > 0 && (
              <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                {customRuleWarnings.map((w) => (
                  <div key={`${w.lineNo}-${w.message}`} className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      第 {w.lineNo} 行：{w.message}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setDialogError(null);
        }}
      >
        <form onSubmit={handleSave}>
          <DialogHeader>
            <DialogTitle>{editingIndex === null ? "新增订阅" : "编辑订阅"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {dialogError && (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {dialogError}
              </div>
            )}
            <div className="space-y-1.5">
              <label className="text-sm font-medium" htmlFor="sub-name">
                名称
              </label>
              <Input
                id="sub-name"
                placeholder="例如：吹雪云"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium" htmlFor="sub-url">
                订阅地址
              </label>
              <Input
                id="sub-url"
                type="url"
                placeholder="https://..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium" htmlFor="sub-ttl-input">
                缓存时间（分钟）
              </label>
              <Input
                id="sub-ttl-input"
                type="number"
                min="1"
                value={cacheTtlMin}
                onChange={(e) => setCacheTtlMin(e.target.value)}
                required
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "保存中..." : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      <Dialog
        open={ruleDialogOpen}
        onOpenChange={(open) => {
          setRuleDialogOpen(open);
          if (!open) setRuleDialogError(null);
        }}
      >
        <form onSubmit={handleSaveRule}>
          <DialogHeader>
            <DialogTitle>{editingRuleIndex === null ? "新增分流规则" : "编辑分流规则"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {ruleDialogError && (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {ruleDialogError}
              </div>
            )}
            <div className="space-y-1.5">
              <label className="text-sm font-medium" htmlFor="rule-name">
                名称
              </label>
              <Input
                id="rule-name"
                placeholder="例如：ACL4SSR Mini"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium" htmlFor="rule-url">
                规则地址
              </label>
              <Input
                id="rule-url"
                type="url"
                placeholder="https://raw.githubusercontent.com/..."
                value={ruleUrlInput}
                onChange={(e) => setRuleUrlInput(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium" htmlFor="rule-ttl-input">
                缓存时间（小时）
              </label>
              <Input
                id="rule-ttl-input"
                type="number"
                min="1"
                value={ruleTtlHours}
                onChange={(e) => setRuleTtlHours(e.target.value)}
                required
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRuleDialogOpen(false)}>
              取消
            </Button>
            <Button type="submit" disabled={savingRule}>
              {savingRule ? "保存中..." : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {deleteTarget?.kind === "subscription" ? "确认删除订阅" : "确认删除分流规则"}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm text-muted-foreground">
          {deleteError && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {deleteError}
            </div>
          )}
          <p>
            确定要删除
            {deleteTarget?.kind === "subscription" ? "订阅" : "分流规则"}「
            <span className="font-medium text-foreground">{deleteTarget?.name}</span>
            」吗？此操作会同时清理其本地缓存，不可撤销。
          </p>
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={deleting}
            onClick={() => {
              setDeleteTarget(null);
              setDeleteError(null);
            }}
          >
            取消
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={deleting}
            onClick={handleConfirmDelete}
          >
            {deleting ? "删除中..." : "确认删除"}
          </Button>
        </DialogFooter>
      </Dialog>
    </main>
  );
}
