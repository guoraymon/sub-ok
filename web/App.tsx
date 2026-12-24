import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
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
}

interface RuleItem {
  name: string;
  url: string;
  cacheTtlHours: number;
  updatedAt: string | null;
  groupCount: number;
  ruleCount: number;
}

interface RulesResponse {
  activeRuleUrl: string;
  customRules: string[];
  rules: RuleItem[];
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
  const [error, setError] = useState<string | null>(null);

  const [filter, setFilter] = useState("");
  const [savedFilter, setSavedFilter] = useState("");
  const [allNodeNames, setAllNodeNames] = useState<string[]>([]);
  const [savingFilter, setSavingFilter] = useState(false);
  const [filterSavedHint, setFilterSavedHint] = useState(false);

  const [rules, setRules] = useState<RuleItem[]>([]);
  const [activeRuleUrl, setActiveRuleUrl] = useState("");
  const [customRulesText, setCustomRulesText] = useState("");
  const [savedCustomRulesText, setSavedCustomRulesText] = useState("");
  const [savingCustomRules, setSavingCustomRules] = useState(false);
  const [customRulesSavedHint, setCustomRulesSavedHint] = useState(false);
  const [refreshingRuleIndex, setRefreshingRuleIndex] = useState<number | null>(null);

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

  const subUrl = subToken
    ? `${window.location.origin}/sub?token=${encodeURIComponent(subToken)}`
    : `${window.location.origin}/sub`;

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
      const data = (await res.json()) as { filter?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      const nextFilter = data.filter ?? "";
      setFilter(nextFilter);
      setSavedFilter(nextFilter);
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

  const handleDeleteRule = async (idx: number, rule: RuleItem) => {
    if (!window.confirm(`确定删除分流规则「${rule.name}」吗？`)) return;

    setError(null);
    try {
      const res = await apiFetch(`/api/rules/${idx}`, { method: "DELETE" });
      if (res.status === 401) return;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      applyRulesResponse((await res.json()) as RulesResponse, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除分流规则失败");
    }
  };

  const handleSaveCustomRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCustomRules(true);
    setError(null);
    try {
      const lines = customRulesText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#"));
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

  const handleDelete = async (idx: number, sub: Subscription) => {
    if (!window.confirm(`确定删除订阅「${sub.name}」吗？`)) return;

    setError(null);
    try {
      const res = await apiFetch(`/api/subscriptions/${idx}`, { method: "DELETE" });
      if (res.status === 401) return;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      applyResponse((await res.json()) as SubscriptionsResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    }
  };

  const filterDirty = filter.trim() !== savedFilter;

  const normalizeCustomRules = (raw: string) =>
    raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
      .join("\n");
  const customRulesDirty =
    normalizeCustomRules(customRulesText) !== normalizeCustomRules(savedCustomRulesText);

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
    <main className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">sub-ok 管理面板</h1>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
            <Clock className="h-3.5 w-3.5" />
            最近更新：{formatTime(lastUpdatedAt)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleCopy}>
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? "已复制" : "复制订阅地址"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.open(subUrl, "_blank", "noopener,noreferrer")}
          >
            <ExternalLink className="h-4 w-4" />
            预览订阅
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleRefreshAll}
            disabled={refreshingAll || refreshingIndex !== null}
          >
            <RefreshCw className={`h-4 w-4 ${refreshingAll ? "animate-spin" : ""}`} />
            {refreshingAll ? "刷新中..." : "全部刷新"}
          </Button>
          <Button size="sm" onClick={openAddDialog}>
            <Plus className="h-4 w-4" />
            新增订阅
          </Button>
          {authRequired && (
            <Button variant="ghost" size="icon" aria-label="退出登录" onClick={handleLogout}>
              <LogOut className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>订阅列表</CardTitle>
          <CardDescription>
            聚合订阅地址：<code className="rounded bg-muted px-1.5 py-0.5 text-xs">{subUrl}</code>
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">加载中...</p>
          ) : subscriptions.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              暂无订阅，点击右上角「新增订阅」添加。
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-32">名称</TableHead>
                  <TableHead>订阅地址</TableHead>
                  <TableHead className="w-36">节点 / 状态</TableHead>
                  <TableHead className="w-40">更新时间</TableHead>
                  <TableHead className="w-28 text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {subscriptions.map((sub, idx) => {
                  const isRefreshing = refreshingAll || refreshingIndex === idx;
                  return (
                    <TableRow key={`${sub.name}-${idx}`}>
                      <TableCell className="font-medium">{sub.name}</TableCell>
                      <TableCell className="max-w-xs truncate font-mono text-xs text-muted-foreground">
                        {sub.url}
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
                            aria-label="更新"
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
                            aria-label="编辑"
                            onClick={() => openEditDialog(idx, sub)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="删除"
                            onClick={() => handleDelete(idx, sub)}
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
          <form onSubmit={handleSaveFilter} className="flex items-center gap-2">
            <Input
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
          </form>

          {filterPreview.invalid ? (
            <p className="text-xs text-destructive">正则表达式语法错误</p>
          ) : allNodeNames.length === 0 ? (
            <p className="text-xs text-muted-foreground">暂无缓存节点，请先刷新订阅。</p>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                保留{" "}
                <span className="font-medium text-foreground">{filterPreview.matched.length}</span>{" "}
                / 共 {allNodeNames.length} 个节点
                {filterPreview.excluded.length > 0
                  ? `（已过滤 ${filterPreview.excluded.length} 个）`
                  : ""}
              </p>
              <div className="flex max-h-52 flex-wrap gap-1.5 overflow-auto rounded-md border p-3">
                {filterPreview.matched.map((nodeName) => (
                  <span
                    key={`keep-${nodeName}`}
                    className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-700 dark:text-emerald-400"
                  >
                    {nodeName}
                  </span>
                ))}
                {filterPreview.excluded.map((nodeName) => (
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
                可配置多套 ACL4SSR 规则并单选启用，每套规则独立缓存
              </CardDescription>
            </div>
            <Button size="sm" variant="outline" onClick={openAddRuleDialog}>
              <Plus className="h-4 w-4" />
              新增规则
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          {rules.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              暂无分流规则，点击右上角「新增规则」添加。
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-16">启用</TableHead>
                  <TableHead className="w-32">名称</TableHead>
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
                    <TableRow key={`${rule.name}-${idx}`}>
                      <TableCell>
                        <input
                          type="radio"
                          name="active-rule"
                          checked={isActive}
                          onChange={() => handleSelectActiveRule(rule.url)}
                          className="h-4 w-4 cursor-pointer accent-primary"
                          aria-label={`启用 ${rule.name}`}
                        />
                      </TableCell>
                      <TableCell className="font-medium">{rule.name}</TableCell>
                      <TableCell className="max-w-xs truncate font-mono text-xs text-muted-foreground">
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
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="更新规则"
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
                            onClick={() => openEditRuleDialog(idx, rule)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="删除规则"
                            onClick={() => handleDeleteRule(idx, rule)}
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

          <form onSubmit={handleSaveCustomRules} className="space-y-2 border-t pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-sm font-medium" htmlFor="custom-rules">
                <span>自定义补充规则（优先于远程分流规则匹配，每行一条）</span>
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
            <textarea
              id="custom-rules"
              rows={4}
              placeholder={"DOMAIN-SUFFIX,openai.com,🚀 节点选择\nDOMAIN-SUFFIX,example.com,DIRECT"}
              value={customRulesText}
              onChange={(e) => {
                setCustomRulesText(e.target.value);
                if (customRulesSavedHint) setCustomRulesSavedHint(false);
              }}
              className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs shadow-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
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
    </main>
  );
}
