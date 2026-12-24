import { useCallback, useEffect, useState } from "react";
import { Check, Clock, Copy, ExternalLink, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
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
}

interface RulesResponse {
  ruleUrl: string;
  ruleCacheTtlHours: number;
  updatedAt: string | null;
  groupCount: number;
  ruleCount: number;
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
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [refreshingIndex, setRefreshingIndex] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [filter, setFilter] = useState("");
  const [allNodeNames, setAllNodeNames] = useState<string[]>([]);
  const [savingFilter, setSavingFilter] = useState(false);

  const [ruleUrl, setRuleUrl] = useState("");
  const [ruleCacheTtlHours, setRuleCacheTtlHours] = useState("24");
  const [rulesMeta, setRulesMeta] = useState<Omit<RulesResponse, "ruleUrl" | "ruleCacheTtlHours">>({
    updatedAt: null,
    groupCount: 0,
    ruleCount: 0,
  });
  const [savingRule, setSavingRule] = useState(false);
  const [refreshingRule, setRefreshingRule] = useState(false);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [cacheTtlMin, setCacheTtlMin] = useState("10");
  const [saving, setSaving] = useState(false);

  const subUrl = `${window.location.origin}/sub`;

  const applyResponse = (data: SubscriptionsResponse) => {
    setSubscriptions(data.subscriptions);
    setFilter(data.filter);
    setLastUpdatedAt(data.lastUpdatedAt);
    setAllNodeNames(data.allNodeNames);
  };

  const applyRulesResponse = (data: RulesResponse) => {
    setRuleUrl(data.ruleUrl);
    setRuleCacheTtlHours(String(data.ruleCacheTtlHours));
    setRulesMeta({
      updatedAt: data.updatedAt,
      groupCount: data.groupCount,
      ruleCount: data.ruleCount,
    });
  };

  const fetchAll = useCallback(async () => {
    try {
      setError(null);
      const [subRes, rulesRes] = await Promise.all([
        fetch("/api/subscriptions"),
        fetch("/api/rules"),
      ]);
      if (!subRes.ok) throw new Error(`HTTP ${subRes.status}`);
      if (!rulesRes.ok) throw new Error(`HTTP ${rulesRes.status}`);
      applyResponse((await subRes.json()) as SubscriptionsResponse);
      applyRulesResponse((await rulesRes.json()) as RulesResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载配置失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(subUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleRefreshAll = async () => {
    setRefreshingAll(true);
    setError(null);
    try {
      const res = await fetch("/api/refresh", { method: "POST" });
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
      const res = await fetch(`/api/subscriptions/${idx}/refresh`, { method: "POST" });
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
      const res = await fetch("/api/filter", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filter: filter.trim() }),
      });
      const data = (await res.json()) as { filter?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setFilter(data.filter ?? "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存过滤规则失败");
    } finally {
      setSavingFilter(false);
    }
  };

  const handleSaveRuleUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRule(true);
    setError(null);
    try {
      const res = await fetch("/api/rules", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ruleUrl: ruleUrl.trim(),
          ruleCacheTtlHours: Number(ruleCacheTtlHours),
        }),
      });
      const data = (await res.json()) as RulesResponse & { error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      applyRulesResponse(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存分流规则失败");
    } finally {
      setSavingRule(false);
    }
  };

  const handleRefreshRules = async () => {
    setRefreshingRule(true);
    setError(null);
    try {
      const res = await fetch("/api/rules/refresh", { method: "POST" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      applyRulesResponse((await res.json()) as RulesResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新分流规则失败");
    } finally {
      setRefreshingRule(false);
    }
  };

  const openAddDialog = () => {
    setEditingIndex(null);
    setName("");
    setUrl("");
    setCacheTtlMin("10");
    setDialogOpen(true);
  };

  const openEditDialog = (idx: number, sub: Subscription) => {
    setEditingIndex(idx);
    setName(sub.name);
    setUrl(sub.url);
    setCacheTtlMin(String(sub.cacheTtlMin));
    setDialogOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !url.trim()) return;

    setSaving(true);
    setError(null);
    try {
      const endpoint =
        editingIndex === null ? "/api/subscriptions" : `/api/subscriptions/${editingIndex}`;
      const method = editingIndex === null ? "POST" : "PUT";
      const res = await fetch(endpoint, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          url: url.trim(),
          cacheTtlMin: Number(cacheTtlMin),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      applyResponse((await res.json()) as SubscriptionsResponse);
      setDialogOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (idx: number, sub: Subscription) => {
    if (!window.confirm(`确定删除订阅「${sub.name}」吗？`)) return;

    setError(null);
    try {
      const res = await fetch(`/api/subscriptions/${idx}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      applyResponse((await res.json()) as SubscriptionsResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    }
  };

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
          <CardTitle>节点过滤</CardTitle>
          <CardDescription>
            输入正则表达式实时预览保留与过滤掉的节点（如{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-xs">日本|香港</code>
            ），留空表示不过滤
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleSaveFilter} className="flex gap-2">
            <Input
              placeholder="输入正则表达式，留空表示不过滤"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <Button type="submit" disabled={savingFilter || filterPreview.invalid}>
              {savingFilter ? "保存中..." : "保存"}
            </Button>
          </form>

          {filterPreview.invalid ? (
            <p className="text-xs text-destructive">正则表达式语法错误</p>
          ) : allNodeNames.length === 0 ? (
            <p className="text-xs text-muted-foreground">暂无缓存节点，请先刷新订阅。</p>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                保留 <span className="font-medium text-foreground">{filterPreview.matched.length}</span>{" "}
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
                配置 ACL4SSR 规则地址，生成 Clash 策略组与分流规则
              </CardDescription>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefreshRules}
              disabled={refreshingRule || !ruleUrl.trim()}
            >
              <RefreshCw className={`h-4 w-4 ${refreshingRule ? "animate-spin" : ""}`} />
              {refreshingRule ? "更新中..." : "更新规则"}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <form onSubmit={handleSaveRuleUrl} className="flex flex-wrap gap-2">
            <Input
              type="url"
              className="min-w-60 flex-1"
              placeholder="输入 ACL4SSR .ini 规则地址，例如 https://raw.githubusercontent.com/..."
              value={ruleUrl}
              onChange={(e) => setRuleUrl(e.target.value)}
            />
            <div className="flex items-center gap-1.5">
              <Input
                type="number"
                min="1"
                className="w-24"
                aria-label="规则缓存小时数"
                value={ruleCacheTtlHours}
                onChange={(e) => setRuleCacheTtlHours(e.target.value)}
                required
              />
              <span className="whitespace-nowrap text-xs text-muted-foreground">小时</span>
            </div>
            <Button type="submit" disabled={savingRule}>
              {savingRule ? "保存中..." : "保存"}
            </Button>
          </form>
          <p className="text-xs text-muted-foreground">
            规则更新时间：{formatTime(rulesMeta.updatedAt)}
            {rulesMeta.updatedAt
              ? `（${rulesMeta.groupCount} 个策略组，${rulesMeta.ruleCount} 条规则）`
              : ""}
          </p>
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <form onSubmit={handleSave}>
          <DialogHeader>
            <DialogTitle>{editingIndex === null ? "新增订阅" : "编辑订阅"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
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
    </main>
  );
}
