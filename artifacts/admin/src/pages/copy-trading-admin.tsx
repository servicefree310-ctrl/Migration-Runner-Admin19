import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Crown, Users, DollarSign, TrendingUp, ShieldCheck, ShieldOff,
  Power, PowerOff, Loader2, RefreshCw, BadgeCheck, Search,
  BarChart2, Trophy, Activity, Settings, Percent,
  AlertTriangle, ArrowRight, Edit2, Wallet, History,
  TrendingDown, Filter, ChevronUp, ChevronDown,
} from "lucide-react";
import { get, patch, post } from "@/lib/api";
import { PageHeader } from "@/components/premium/PageHeader";
import { PremiumStatCard } from "@/components/premium/PremiumStatCard";
import { SectionCard } from "@/components/premium/SectionCard";
import { PaginationBar, PageSizeOption } from "@/components/premium/PaginationBar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
  DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";

// --- Types ---
type Trader = {
  id: number; userId: number; displayName: string; bio: string;
  isVerified: boolean; isActive: boolean;
  followersCount: number; aumUsd: string;
  pnl30dPct: string; pnl90dPct?: string; pnlAllTimePct: string;
  winRatePct: string; totalTrades: number;
  performanceFeeBps: number; maxDrawdownPct: string;
  riskScore: number; tags: string[]; createdAt: string;
};

type User = { id: number; email: string; name: string };
type TraderRow = { trader: Trader; user: User | null };

type CopyRelation = {
  id: number; followerId: number; traderId: number;
  allocationUsd: string; copyRatio: string; maxRiskPerTradePct: string;
  totalPnlUsd: string; totalCopiedTrades: number;
  status: 'active' | 'stopped'; startedAt: string; stoppedAt?: string;
};

type RelationRow = {
  relation: CopyRelation;
  follower: User | null;
  traderName: string;
};

type Stats = {
  totalTraders: number; activeTraders: number; verifiedTraders: number;
  totalFollowers: number; totalAum: string; totalPnlUsd: string;
  avgWinRate: string; avgPnl30d: string;
  activeRelations: number; stoppedRelations: number;
  totalRelations: number; totalCopiedPnl: string;
  topPerformers: TraderRow[];
};

type SettingsData = {
  minAllocationUsd: number;
  maxAllocationUsd: number;
  maxCopyRatio: number;
  maxRiskPerTradePct: number;
  maxPerformanceFeeBps: number;
};

// --- Utilities ---
function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debouncedValue;
}

const tabTriggerClass = "rounded-none border-b-2 border-transparent data-[state=active]:border-amber-400 data-[state=active]:text-amber-400 data-[state=active]:bg-transparent data-[state=active]:shadow-none py-3 px-1 text-muted-foreground hover:text-foreground transition-colors";

// --- Main Page Component ---
export default function CopyTradingAdminPage() {
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState("overview");

  const statsQ = useQuery<Stats>({
    queryKey: ["/admin/copy/stats"],
    queryFn: () => get<Stats>("/admin/copy/stats"),
    refetchInterval: 30_000,
  });

  return (
    <div className="space-y-6 pb-20">
      <PageHeader
        eyebrow="Copy Trading"
        title="Admin Console"
        description="Comprehensive oversight of all platform copy trading activities, performance, and risk."
        actions={
          <Button variant="outline" size="sm" onClick={() => qc.invalidateQueries()}>
            <RefreshCw className="h-4 w-4 mr-2" />
            Refresh Data
          </Button>
        }
      />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="w-full justify-start border-b border-border/40 rounded-none bg-transparent p-0 gap-6">
          <TabsTrigger value="overview" className={tabTriggerClass}>Overview</TabsTrigger>
          <TabsTrigger value="traders" className={tabTriggerClass}>Traders</TabsTrigger>
          <TabsTrigger value="relations" className={tabTriggerClass}>Relations</TabsTrigger>
          <TabsTrigger value="history" className={tabTriggerClass}>Trade History</TabsTrigger>
          <TabsTrigger value="settings" className={tabTriggerClass}>Settings</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-0 outline-none">
          <OverviewTab statsQ={statsQ} />
        </TabsContent>
        <TabsContent value="traders" className="mt-0 outline-none">
          <TradersTab />
        </TabsContent>
        <TabsContent value="relations" className="mt-0 outline-none">
          <RelationsTab />
        </TabsContent>
        <TabsContent value="history" className="mt-0 outline-none">
          <HistoryTab />
        </TabsContent>
        <TabsContent value="settings" className="mt-0 outline-none">
          <SettingsTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// --- Tab Components ---

function OverviewTab({ statsQ }: { statsQ: any }) {
  const stats = statsQ.data as Stats | undefined;

  const recentQ = useQuery({
    queryKey: ["/admin/copy/relations", "recent"],
    queryFn: () => get<{ items: RelationRow[] }>("/admin/copy/relations?limit=5&sort=created_desc").catch(() => null),
  });

  const topPerformers = (stats?.topPerformers || []).filter(t => t?.trader != null);
  const maxPnl = Math.max(1, ...topPerformers.map(t => Math.abs(Number(t.trader.pnl30dPct || 0))));

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <PremiumStatCard title="Total Traders" value={stats ? stats.totalTraders : "—"} icon={Crown} loading={statsQ.isLoading} />
        <PremiumStatCard title="Active Traders" value={stats ? stats.activeTraders : "—"} icon={Activity} accent loading={statsQ.isLoading} />
        <PremiumStatCard title="Total Followers" value={stats ? stats.totalFollowers : "—"} icon={Users} loading={statsQ.isLoading} />
        <PremiumStatCard title="Total AUM" value={stats ? `${Number(stats.totalAum).toLocaleString("en-US", { maximumFractionDigits: 0 })} USDT` : "—"} icon={DollarSign} loading={statsQ.isLoading} />
        
        <PremiumStatCard title="Avg 30d PnL" value={stats ? `${Number(stats.avgPnl30d).toFixed(2)}%` : "—"} icon={TrendingUp} loading={statsQ.isLoading} />
        <PremiumStatCard title="Verified Traders" value={stats ? stats.verifiedTraders : "—"} icon={ShieldCheck} loading={statsQ.isLoading} />
        <PremiumStatCard title="Active Relations" value={stats ? stats.activeRelations : "—"} icon={BarChart2} loading={statsQ.isLoading} />
        <PremiumStatCard title="Total Copied PnL" value={stats ? `${Number(stats.totalCopiedPnl).toLocaleString("en-US", { maximumFractionDigits: 0 })} USDT` : "—"} icon={Wallet} loading={statsQ.isLoading} />
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <SectionCard title="Top 5 Performers (30d PnL)" icon={Trophy}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border/50 text-xs text-muted-foreground text-left">
                  <th className="pb-2 font-medium">Trader</th>
                  <th className="pb-2 font-medium text-right">AUM (USDT)</th>
                  <th className="pb-2 font-medium text-right">30d PnL</th>
                </tr>
              </thead>
              <tbody>
                {!stats && statsQ.isLoading ? (
                   <tr><td colSpan={3} className="py-8 text-center text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></td></tr>
                ) : topPerformers.length === 0 ? (
                   <tr><td colSpan={3} className="py-8 text-center text-muted-foreground">No performance data yet.</td></tr>
                ) : topPerformers.map(r => {
                  const pnl = Number(r.trader.pnl30dPct || 0);
                  const width = Math.min(100, Math.max(0, (Math.abs(pnl) / maxPnl) * 100));
                  return (
                    <tr key={r.trader.id} className="border-b border-border/30 last:border-0">
                      <td className="py-3">
                        <div className="flex items-center gap-2">
                          <div className="font-medium text-foreground">{r.trader.displayName}</div>
                          {r.trader.isVerified && <BadgeCheck className="h-3 w-3 text-blue-400" />}
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5">{r.trader.followersCount} followers</div>
                      </td>
                      <td className="py-3 text-right tabular-nums text-xs">
                        {Number(r.trader.aumUsd).toLocaleString("en-US", { maximumFractionDigits: 0 })}
                      </td>
                      <td className="py-3">
                        <div className="flex items-center justify-end gap-2">
                          <span className={`w-12 text-right tabular-nums text-xs font-medium ${pnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                            {pnl >= 0 ? "+" : ""}{pnl.toFixed(2)}%
                          </span>
                          <div className="h-1.5 w-16 md:w-24 bg-muted/40 rounded overflow-hidden">
                            <div 
                              className={`h-full rounded ${pnl >= 0 ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.4)]" : "bg-rose-400 shadow-[0_0_6px_rgba(251,113,133,0.4)]"}`} 
                              style={{ width: `${width}%` }} 
                            />
                          </div>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </SectionCard>

        <SectionCard title="Recent Activity" icon={Activity}>
           {recentQ.isLoading ? (
             <div className="py-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
           ) : !recentQ.data?.items?.length ? (
             <div className="py-8 text-center text-muted-foreground text-sm">No recent activity.</div>
           ) : (
             <div className="space-y-3">
               {recentQ.data.items.map(r => (
                 <div key={r.relation.id} className="flex items-center justify-between text-sm p-3 rounded-lg border border-border/40 bg-muted/10">
                    <div className="flex items-center gap-3">
                       <div className={`h-8 w-8 rounded-full flex items-center justify-center shrink-0 ${r.relation.status === 'active' ? 'bg-emerald-500/10 text-emerald-400' : 'bg-rose-500/10 text-rose-400'}`}>
                          {r.relation.status === 'active' ? <Activity className="h-4 w-4" /> : <PowerOff className="h-4 w-4" />}
                       </div>
                       <div className="min-w-0">
                          <div className="font-medium truncate">{r.follower?.name || "Unknown User"}</div>
                          <div className="text-xs text-muted-foreground truncate">
                            {r.relation.status === 'active' ? 'started copying' : 'stopped copying'} <span className="text-foreground">{r.traderName}</span>
                          </div>
                       </div>
                    </div>
                    <div className="text-right shrink-0">
                       <div className="font-medium tabular-nums text-xs">{Number(r.relation.allocationUsd).toLocaleString("en-US")} USDT</div>
                       <div className="text-[10px] text-muted-foreground mt-0.5">{new Date(r.relation.startedAt ?? r.relation.createdAt).toLocaleDateString()}</div>
                    </div>
                 </div>
               ))}
             </div>
           )}
        </SectionCard>
      </div>
    </div>
  );
}

function TradersTab() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 400);
  const [filterStatus, setFilterStatus] = useState("all");
  const [filterVerified, setFilterVerified] = useState("all");
  const [sortBy, setSortBy] = useState("aum");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(50);

  const [followersTraderId, setFollowersTraderId] = useState<number | null>(null);
  const [editTrader, setEditTrader] = useState<Trader | null>(null);

  const { data, isLoading } = useQuery<{ items: TraderRow[], hasMore: boolean, total?: number }>({
    queryKey: ["/admin/copy/traders", page, pageSize, sortBy, debouncedSearch, filterStatus, filterVerified],
    queryFn: () => get<{ items: TraderRow[], hasMore: boolean, total?: number }>(
      `/admin/copy/traders?page=${page}&limit=${pageSize}&sort=${sortBy}&search=${encodeURIComponent(debouncedSearch)}&status=${filterStatus}&verified=${filterVerified}`
    ),
  });

  const updateMut = useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<Trader> }) => patch(`/admin/copy/traders/${id}`, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["/admin/copy/traders"] });
      qc.invalidateQueries({ queryKey: ["/admin/copy/stats"] });
      toast.success("Trader updated");
    },
    onError: (e: any) => toast.error(e.message || "Update failed"),
  });

  const renderRiskScore = (score: number) => {
    if (score >= 70) return <Badge variant="outline" className="bg-rose-500/15 text-rose-400 border-rose-500/30">High ({score})</Badge>;
    if (score >= 40) return <Badge variant="outline" className="bg-amber-500/15 text-amber-400 border-amber-500/30">Med ({score})</Badge>;
    return <Badge variant="outline" className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">Low ({score})</Badge>;
  };

  const items = data?.items || [];
  const total = data?.total ?? (page * pageSize + (data?.hasMore ? 1 : 0));

  return (
    <div className="space-y-4 animate-in fade-in slide-in-from-bottom-2 duration-500">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input placeholder="Search traders by name or email…" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9 h-9 text-sm" />
        </div>
        <Select value={filterStatus} onValueChange={(v) => { setFilterStatus(v); setPage(1); }}>
          <SelectTrigger className="w-[130px] h-9 text-sm"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="paused">Paused</SelectItem>
          </SelectContent>
        </Select>
        <Select value={filterVerified} onValueChange={(v) => { setFilterVerified(v); setPage(1); }}>
          <SelectTrigger className="w-[140px] h-9 text-sm"><SelectValue placeholder="Verification" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Verification</SelectItem>
            <SelectItem value="true">Verified</SelectItem>
            <SelectItem value="false">Unverified</SelectItem>
          </SelectContent>
        </Select>
        <Select value={sortBy} onValueChange={(v) => { setSortBy(v); setPage(1); }}>
          <SelectTrigger className="w-[160px] h-9 text-sm"><SelectValue placeholder="Sort by" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="aum">AUM (Highest)</SelectItem>
            <SelectItem value="pnl30d">30d PnL (Highest)</SelectItem>
            <SelectItem value="pnl90d">90d PnL (Highest)</SelectItem>
            <SelectItem value="winRate">Win Rate (Highest)</SelectItem>
            <SelectItem value="followers">Followers (Highest)</SelectItem>
            <SelectItem value="drawdown">Drawdown (Lowest)</SelectItem>
            <SelectItem value="created">Newest</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="rounded-xl border border-border overflow-hidden bg-card/50">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/30 border-b border-border text-xs text-muted-foreground whitespace-nowrap">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Trader</th>
                <th className="text-left px-4 py-3 font-medium">User</th>
                <th className="text-right px-4 py-3 font-medium">Followers</th>
                <th className="text-right px-4 py-3 font-medium">AUM (USDT)</th>
                <th className="text-right px-4 py-3 font-medium">30d PnL</th>
                <th className="text-right px-4 py-3 font-medium">90d PnL</th>
                <th className="text-right px-4 py-3 font-medium">Win Rate</th>
                <th className="text-right px-4 py-3 font-medium">Drawdown</th>
                <th className="text-right px-4 py-3 font-medium">Fee</th>
                <th className="text-center px-4 py-3 font-medium">Risk</th>
                <th className="text-center px-4 py-3 font-medium">Status</th>
                <th className="text-right px-4 py-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="border-b border-border/50"><td colSpan={12} className="px-4 py-4"><div className="h-4 bg-muted/40 rounded animate-pulse w-full" /></td></tr>
                ))
              ) : items.length === 0 ? (
                <tr><td colSpan={12} className="px-4 py-12 text-center text-muted-foreground">No traders found.</td></tr>
              ) : (
                items.map((row) => {
                  const t = row.trader;
                  const pnl30 = Number(t.pnl30dPct || 0);
                  const pnl90 = Number(t.pnl90dPct || 0);
                  return (
                    <tr key={t.id} className="border-b border-border/40 hover:bg-muted/20 transition-colors">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="font-medium text-foreground">{t.displayName}</div>
                          {t.isVerified && <BadgeCheck className="h-3.5 w-3.5 text-blue-400" aria-label="Verified" />}
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="text-xs truncate max-w-[120px]">{row.user?.name || "—"}</div>
                        <div className="text-[10px] text-muted-foreground truncate max-w-[120px]">{row.user?.email || "—"}</div>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{t.followersCount}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-mono text-xs">{Number(t.aumUsd).toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        <span className={pnl30 >= 0 ? "text-emerald-400" : "text-rose-400"}>{pnl30 >= 0 ? "+" : ""}{pnl30.toFixed(2)}%</span>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        <span className={pnl90 >= 0 ? "text-emerald-400" : "text-rose-400"}>{pnl90 >= 0 ? "+" : ""}{pnl90.toFixed(2)}%</span>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-xs">{Number(t.winRatePct || 0).toFixed(0)}%</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-xs text-rose-400">{Number(t.maxDrawdownPct || 0).toFixed(1)}%</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-xs">{(t.performanceFeeBps / 100).toFixed(1)}%</td>
                      <td className="px-4 py-2.5 text-center">{renderRiskScore(t.riskScore || 0)}</td>
                      <td className="px-4 py-2.5 text-center">
                        <Badge variant="outline" className={`text-[10px] uppercase tracking-wider ${t.isActive ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" : "bg-muted text-muted-foreground border-border"}`}>
                          {t.isActive ? "Active" : "Paused"}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-1 justify-end">
                          <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground hover:text-foreground" title="Followers" onClick={() => setFollowersTraderId(t.id)}>
                            <Users className="h-3.5 w-3.5" />
                          </Button>
                          <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground hover:text-foreground" title="Edit Settings" onClick={() => setEditTrader(t)}>
                            <Settings className="h-3.5 w-3.5" />
                          </Button>
                          <Button 
                            size="icon" variant="ghost" 
                            className={`h-7 w-7 ${t.isVerified ? "text-blue-400 hover:text-blue-300" : "text-muted-foreground hover:text-blue-400"}`}
                            title={t.isVerified ? "Unverify" : "Verify"}
                            onClick={() => updateMut.mutate({ id: t.id, data: { isVerified: !t.isVerified }})}
                          >
                            {t.isVerified ? <ShieldOff className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                          </Button>
                          <Button 
                            size="icon" variant="ghost" 
                            className={`h-7 w-7 ${t.isActive ? "text-emerald-400 hover:text-emerald-300" : "text-muted-foreground hover:text-emerald-400"}`}
                            title={t.isActive ? "Pause" : "Activate"}
                            onClick={() => updateMut.mutate({ id: t.id, data: { isActive: !t.isActive }})}
                          >
                            {t.isActive ? <PowerOff className="h-3.5 w-3.5" /> : <Power className="h-3.5 w-3.5" />}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar page={page} pageSize={pageSize} total={total} onPage={setPage} onPageSize={setPageSize} label="traders" />
      </div>

      <FollowersDialog traderId={followersTraderId} open={!!followersTraderId} onOpenChange={(o) => !o && setFollowersTraderId(null)} />
      <EditTraderDialog trader={editTrader} open={!!editTrader} onOpenChange={(o) => !o && setEditTrader(null)} onSuccess={() => qc.invalidateQueries({queryKey: ["/admin/copy/traders"]})} />
    </div>
  );
}

function RelationsTab() {
  const qc = useQueryClient();
  const [status, setStatus] = useState("all");
  const [traderId, setTraderId] = useState("");
  const debouncedTraderId = useDebounce(traderId, 400);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(50);

  const [forceStopId, setForceStopId] = useState<number | null>(null);

  const { data, isLoading } = useQuery<{ items: RelationRow[], hasMore: boolean, total?: number }>({
    queryKey: ["/admin/copy/relations", page, pageSize, status, debouncedTraderId],
    queryFn: () => get<{ items: RelationRow[], hasMore: boolean, total?: number }>(
      `/admin/copy/relations?page=${page}&limit=${pageSize}&status=${status}&traderId=${encodeURIComponent(debouncedTraderId)}`
    ),
  });

  const stopMut = useMutation({
    mutationFn: (id: number) => post(`/admin/copy/relations/${id}/force-stop`),
    onSuccess: () => {
      toast.success("Relation stopped");
      qc.invalidateQueries({ queryKey: ["/admin/copy/relations"] });
      qc.invalidateQueries({ queryKey: ["/admin/copy/stats"] });
      setForceStopId(null);
    },
    onError: (err: any) => toast.error(err.message || "Failed to stop relation")
  });

  const items = data?.items || [];
  const total = data?.total ?? (page * pageSize + (data?.hasMore ? 1 : 0));

  return (
    <div className="space-y-4 animate-in fade-in slide-in-from-bottom-2 duration-500">
      <div className="flex flex-wrap items-center gap-3">
        <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
          <SelectTrigger className="w-[140px] h-9 text-sm"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="stopped">Stopped</SelectItem>
          </SelectContent>
        </Select>
        <div className="relative w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input placeholder="Filter by Trader ID..." value={traderId} onChange={(e) => setTraderId(e.target.value)} className="pl-9 h-9 text-sm" />
        </div>
      </div>

      <div className="rounded-xl border border-border overflow-hidden bg-card/50">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/30 border-b border-border text-xs text-muted-foreground whitespace-nowrap">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Follower</th>
                <th className="text-left px-4 py-3 font-medium">Trader</th>
                <th className="text-right px-4 py-3 font-medium">Allocation</th>
                <th className="text-right px-4 py-3 font-medium">Ratio</th>
                <th className="text-right px-4 py-3 font-medium">Max Risk</th>
                <th className="text-right px-4 py-3 font-medium">Total PnL</th>
                <th className="text-right px-4 py-3 font-medium">Trades</th>
                <th className="text-center px-4 py-3 font-medium">Status</th>
                <th className="text-left px-4 py-3 font-medium">Started</th>
                <th className="text-right px-4 py-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="border-b border-border/50"><td colSpan={10} className="px-4 py-4"><div className="h-4 bg-muted/40 rounded animate-pulse w-full" /></td></tr>
                ))
              ) : items.length === 0 ? (
                <tr><td colSpan={10} className="px-4 py-12 text-center text-muted-foreground">No copy relations found.</td></tr>
              ) : (
                items.map((row) => {
                  const r = row.relation;
                  const pnl = Number(r.totalPnlUsd || 0);
                  return (
                    <tr key={r.id} className="border-b border-border/40 hover:bg-muted/20 transition-colors">
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-xs">{row.follower?.name || "—"}</div>
                        <div className="text-[10px] text-muted-foreground">{row.follower?.email || "—"}</div>
                      </td>
                      <td className="px-4 py-2.5 font-medium text-xs">{row.traderName}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-xs">{Number(r.allocationUsd).toLocaleString("en-US")} USDT</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-xs">{r.copyRatio}x</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-xs">{r.maxRiskPerTradePct}%</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-xs">
                        <span className={pnl >= 0 ? "text-emerald-400" : "text-rose-400"}>{pnl >= 0 ? "+" : ""}{pnl.toFixed(2)}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-xs">{r.totalCopiedTrades}</td>
                      <td className="px-4 py-2.5 text-center">
                        <Badge variant="outline" className={`text-[10px] uppercase tracking-wider ${r.status === 'active' ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" : "bg-muted text-muted-foreground border-border"}`}>
                          {r.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-muted-foreground whitespace-nowrap">{new Date(r.startedAt).toLocaleDateString()}</td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center justify-end">
                          {r.status === 'active' && (
                            <Button size="sm" variant="ghost" className="h-7 text-[11px] text-rose-400 hover:text-rose-300 hover:bg-rose-500/10" onClick={() => setForceStopId(r.id)}>
                              Force Stop
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar page={page} pageSize={pageSize} total={total} onPage={setPage} onPageSize={setPageSize} label="relations" />
      </div>

      <Dialog open={!!forceStopId} onOpenChange={(o) => !o && setForceStopId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Force Stop Copy Relation</DialogTitle>
            <DialogDescription>
              This will immediately disconnect the follower. New trades by the trader will not be copied. Existing open positions must be managed manually by the follower.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4">
            <Button variant="outline" onClick={() => setForceStopId(null)}>Cancel</Button>
            <Button variant="destructive" onClick={() => forceStopId && stopMut.mutate(forceStopId)} disabled={stopMut.isPending}>
              {stopMut.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              Confirm Stop
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── History Tab ────────────────────────────────────────────────────────────

type HistoryRow = {
  history: {
    id: number; traderId: number; pair: string; side: string; tradeType: string;
    leverage: string; entryPrice: string; exitPrice: string; qty: string;
    pnlUsd: string; pnlPct: string; feeUsd: string; outcome: string;
    openedAt: string; closedAt: string;
  };
  traderName: string | null;
};

type HistorySummary = {
  totalTrades: number; wins: number; losses: number;
  totalPnl: string; totalFees: string; avgPnlPct: string;
};

function HistoryTab() {
  const [traderId, setTraderId]   = useState("");
  const [pair,     setPair]       = useState("");
  const [side,     setSide]       = useState("all");
  const [outcome,  setOutcome]    = useState("all");
  const [tradeType,setTradeType]  = useState("all");
  const [dateFrom, setDateFrom]   = useState("");
  const [dateTo,   setDateTo]     = useState("");
  const [page,     setPage]       = useState(1);
  const [pageSize, setPageSize]   = useState<PageSizeOption>(50);

  const dTrader   = useDebounce(traderId, 400);
  const dPair     = useDebounce(pair, 400);

  const params = new URLSearchParams({
    page: String(page), limit: String(pageSize),
    ...(dTrader    ? { traderId: dTrader }   : {}),
    ...(dPair      ? { pair: dPair }         : {}),
    ...(side !== "all"      ? { side }       : {}),
    ...(outcome !== "all"   ? { outcome }    : {}),
    ...(tradeType !== "all" ? { tradeType }  : {}),
    ...(dateFrom   ? { dateFrom }            : {}),
    ...(dateTo     ? { dateTo }              : {}),
  });

  const { data, isLoading } = useQuery<{
    items: HistoryRow[]; hasMore: boolean; page: number;
    summary: HistorySummary;
  }>({
    queryKey: ["/admin/copy/history", params.toString()],
    queryFn: () => get(`/admin/copy/history?${params}`),
    keepPreviousData: true,
  } as any);

  // Chart data — last 365 days per trader
  const chartQ = useQuery<{ items: { day: string; traderName: string; pnl: string; trades: number }[] }>({
    queryKey: ["/admin/copy/history/chart", dTrader],
    queryFn: () => get(`/admin/copy/history/chart?days=365${dTrader ? `&traderId=${dTrader}` : ""}`),
  });

  const items   = data?.items ?? [];
  const summary = data?.summary;
  const total   = page * pageSize + (data?.hasMore ? 1 : 0);

  // Build cumulative PnL series per trader for a sparkline-style table
  const chartRows = chartQ.data?.items ?? [];
  const traderNames = [...new Set(chartRows.map(r => r.traderName ?? "Unknown"))];

  const cumByTrader: Record<string, number> = {};
  const dailyByTrader: Record<string, { day: string; cum: number }[]> = {};
  for (const r of chartRows) {
    const name = r.traderName ?? "Unknown";
    if (!cumByTrader[name]) { cumByTrader[name] = 0; dailyByTrader[name] = []; }
    cumByTrader[name] += Number(r.pnl);
    dailyByTrader[name].push({ day: r.day, cum: cumByTrader[name] });
  }

  const resetFilters = () => {
    setTraderId(""); setPair(""); setSide("all");
    setOutcome("all"); setTradeType("all");
    setDateFrom(""); setDateTo(""); setPage(1);
  };

  return (
    <div className="space-y-5 animate-in fade-in slide-in-from-bottom-2 duration-500">

      {/* Summary cards */}
      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: "Total Trades", value: summary.totalTrades.toLocaleString(), color: "" },
            { label: "Wins",  value: summary.wins.toLocaleString(),   color: "text-emerald-400" },
            { label: "Losses",value: summary.losses.toLocaleString(), color: "text-rose-400" },
            { label: "Win Rate",
              value: summary.totalTrades
                ? `${((summary.wins / summary.totalTrades) * 100).toFixed(1)}%`
                : "—",
              color: "" },
            { label: "Total PnL (USDT)",
              value: `${Number(summary.totalPnl) >= 0 ? "+" : ""}${Number(summary.totalPnl).toLocaleString("en-US", { maximumFractionDigits: 2 })}`,
              color: Number(summary.totalPnl) >= 0 ? "text-emerald-400" : "text-rose-400" },
            { label: "Avg PnL %",
              value: `${Number(summary.avgPnlPct) >= 0 ? "+" : ""}${Number(summary.avgPnlPct).toFixed(2)}%`,
              color: Number(summary.avgPnlPct) >= 0 ? "text-emerald-400" : "text-rose-400" },
          ].map((s) => (
            <div key={s.label} className="rounded-xl border border-border bg-card/50 px-4 py-3">
              <div className="text-[10px] text-muted-foreground uppercase tracking-wider mb-1">{s.label}</div>
              <div className={`text-base font-semibold tabular-nums ${s.color}`}>{s.value}</div>
            </div>
          ))}
        </div>
      )}

      {/* Cumulative PnL by trader (last 365 days) */}
      {traderNames.length > 0 && (
        <SectionCard title="Cumulative PnL by Trader — Last 365 Days" icon={TrendingUp}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border/50 text-xs text-muted-foreground">
                  <th className="text-left pb-2 font-medium">Trader</th>
                  <th className="text-right pb-2 font-medium">Cumulative PnL (USDT)</th>
                  <th className="text-right pb-2 font-medium">Total Trades</th>
                </tr>
              </thead>
              <tbody>
                {traderNames.map(name => {
                  const cum   = cumByTrader[name] ?? 0;
                  const days  = dailyByTrader[name] ?? [];
                  const trades = chartRows.filter(r => r.traderName === name).reduce((a, r) => a + r.trades, 0);
                  const maxAbs = Math.max(1, ...Object.values(cumByTrader).map(Math.abs));
                  const barW   = Math.min(100, (Math.abs(cum) / maxAbs) * 100);
                  return (
                    <tr key={name} className="border-b border-border/30 last:border-0">
                      <td className="py-3 font-medium text-foreground">{name}</td>
                      <td className="py-3 text-right">
                        <div className="flex items-center justify-end gap-3">
                          <div className="h-1.5 w-28 bg-muted/40 rounded overflow-hidden">
                            <div className={`h-full rounded ${cum >= 0 ? "bg-emerald-400" : "bg-rose-400"}`} style={{ width: `${barW}%` }} />
                          </div>
                          <span className={`tabular-nums text-xs font-medium w-24 text-right ${cum >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                            {cum >= 0 ? "+" : ""}{cum.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 text-right tabular-nums text-xs text-muted-foreground">{trades.toLocaleString()}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-[160px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input placeholder="Trader ID…" value={traderId} onChange={e => { setTraderId(e.target.value); setPage(1); }} className="pl-9 h-9 text-sm" />
        </div>
        <div className="relative w-[140px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input placeholder="Pair (e.g. BTC)…" value={pair} onChange={e => { setPair(e.target.value); setPage(1); }} className="pl-9 h-9 text-sm" />
        </div>
        <Select value={side} onValueChange={v => { setSide(v); setPage(1); }}>
          <SelectTrigger className="w-[110px] h-9 text-sm"><SelectValue placeholder="Side" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Sides</SelectItem>
            <SelectItem value="buy">Buy</SelectItem>
            <SelectItem value="sell">Sell</SelectItem>
          </SelectContent>
        </Select>
        <Select value={outcome} onValueChange={v => { setOutcome(v); setPage(1); }}>
          <SelectTrigger className="w-[120px] h-9 text-sm"><SelectValue placeholder="Outcome" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Outcomes</SelectItem>
            <SelectItem value="win">Win</SelectItem>
            <SelectItem value="loss">Loss</SelectItem>
          </SelectContent>
        </Select>
        <Select value={tradeType} onValueChange={v => { setTradeType(v); setPage(1); }}>
          <SelectTrigger className="w-[120px] h-9 text-sm"><SelectValue placeholder="Type" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Types</SelectItem>
            <SelectItem value="spot">Spot</SelectItem>
            <SelectItem value="futures">Futures</SelectItem>
          </SelectContent>
        </Select>
        <Input type="date" value={dateFrom} onChange={e => { setDateFrom(e.target.value); setPage(1); }} className="h-9 text-sm w-[150px]" />
        <span className="text-muted-foreground text-xs">to</span>
        <Input type="date" value={dateTo} onChange={e => { setDateTo(e.target.value); setPage(1); }} className="h-9 text-sm w-[150px]" />
        <Button variant="ghost" size="sm" className="h-9 text-xs text-muted-foreground" onClick={resetFilters}>
          Clear Filters
        </Button>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-border overflow-hidden bg-card/50">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/30 border-b border-border text-xs text-muted-foreground whitespace-nowrap">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Closed</th>
                <th className="text-left px-4 py-3 font-medium">Trader</th>
                <th className="text-left px-4 py-3 font-medium">Pair</th>
                <th className="text-center px-4 py-3 font-medium">Side</th>
                <th className="text-center px-4 py-3 font-medium">Type</th>
                <th className="text-right px-4 py-3 font-medium">Leverage</th>
                <th className="text-right px-4 py-3 font-medium">Entry</th>
                <th className="text-right px-4 py-3 font-medium">Exit</th>
                <th className="text-right px-4 py-3 font-medium">Qty</th>
                <th className="text-right px-4 py-3 font-medium">PnL (USDT)</th>
                <th className="text-right px-4 py-3 font-medium">PnL %</th>
                <th className="text-right px-4 py-3 font-medium">Fee</th>
                <th className="text-center px-4 py-3 font-medium">Result</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                Array.from({ length: 8 }).map((_, i) => (
                  <tr key={i} className="border-b border-border/50">
                    <td colSpan={13} className="px-4 py-3">
                      <div className="h-4 bg-muted/40 rounded animate-pulse w-full" />
                    </td>
                  </tr>
                ))
              ) : items.length === 0 ? (
                <tr><td colSpan={13} className="px-4 py-12 text-center text-muted-foreground">No trade history found for these filters.</td></tr>
              ) : items.map((row) => {
                const h    = row.history;
                const pnl  = Number(h.pnlUsd);
                const pct  = Number(h.pnlPct);
                const isWin = h.outcome === "win";
                const entryN = Number(h.entryPrice);
                const exitN  = Number(h.exitPrice);
                const fmt = (n: number) =>
                  n >= 1000  ? n.toLocaleString("en-US", { maximumFractionDigits: 2 })
                  : n >= 1   ? n.toFixed(4)
                  : n.toFixed(8);
                return (
                  <tr key={h.id} className="border-b border-border/40 hover:bg-muted/20 transition-colors">
                    <td className="px-4 py-2 text-xs text-muted-foreground whitespace-nowrap">
                      {new Date(h.closedAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}
                    </td>
                    <td className="px-4 py-2 text-xs font-medium max-w-[100px] truncate">{row.traderName ?? "—"}</td>
                    <td className="px-4 py-2 font-mono text-xs font-medium">{h.pair}</td>
                    <td className="px-4 py-2 text-center">
                      <Badge variant="outline" className={`text-[10px] uppercase tracking-wider ${h.side === "buy" ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" : "bg-rose-500/10 text-rose-400 border-rose-500/20"}`}>
                        {h.side}
                      </Badge>
                    </td>
                    <td className="px-4 py-2 text-center">
                      <Badge variant="outline" className={`text-[10px] uppercase tracking-wider ${h.tradeType === "futures" ? "bg-amber-500/10 text-amber-400 border-amber-500/20" : "bg-blue-500/10 text-blue-400 border-blue-500/20"}`}>
                        {h.tradeType}
                      </Badge>
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-xs">{Number(h.leverage)}x</td>
                    <td className="px-4 py-2 text-right tabular-nums text-xs font-mono">{fmt(entryN)}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-xs font-mono">{fmt(exitN)}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-xs">{Number(h.qty).toFixed(4)}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-xs">
                      <span className={pnl >= 0 ? "text-emerald-400" : "text-rose-400"}>
                        {pnl >= 0 ? "+" : ""}{pnl.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-xs">
                      <span className={pct >= 0 ? "text-emerald-400" : "text-rose-400"}>
                        {pct >= 0 ? "+" : ""}{pct.toFixed(2)}%
                      </span>
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-xs text-muted-foreground">
                      {Number(h.feeUsd).toFixed(2)}
                    </td>
                    <td className="px-4 py-2 text-center">
                      <Badge variant="outline" className={`text-[10px] uppercase tracking-wider ${isWin ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" : "bg-rose-500/10 text-rose-400 border-rose-500/20"}`}>
                        {isWin ? "WIN" : "LOSS"}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <PaginationBar page={page} pageSize={pageSize} total={total} onPage={setPage} onPageSize={setPageSize} label="trades" />
      </div>
    </div>
  );
}

function SettingsTab() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["/admin/copy/settings"],
    queryFn: () => get<SettingsData>("/admin/copy/settings").catch(() => null),
  });

  const [form, setForm] = useState<SettingsData | null>(null);

  useEffect(() => {
    if (data) setForm(data);
    else if (!isLoading) setForm({
      minAllocationUsd: 100,
      maxAllocationUsd: 1000000,
      maxCopyRatio: 5,
      maxRiskPerTradePct: 50,
      maxPerformanceFeeBps: 5000,
    });
  }, [data, isLoading]);

  const mut = useMutation({
    mutationFn: (newSettings: SettingsData) => patch("/admin/copy/settings", newSettings),
    onSuccess: () => {
      toast.success("Platform settings updated successfully");
      qc.invalidateQueries({ queryKey: ["/admin/copy/settings"] });
    },
    onError: (err: any) => toast.error(err.message || "Failed to update settings"),
  });

  if (isLoading || !form) {
    return <div className="py-16 flex justify-center"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>;
  }

  const update = (field: keyof SettingsData, val: string) => setForm(prev => prev ? { ...prev, [field]: Number(val) } : prev);

  return (
    <div className="max-w-2xl animate-in fade-in slide-in-from-bottom-2 duration-500">
      <SectionCard title="Global Platform Limits" description="These limits are enforced at the API level for all copy trading activities." icon={Settings}>
        <div className="space-y-6 pt-2">
          <div className="grid grid-cols-2 gap-6">
             <div className="space-y-2">
               <label className="text-xs font-medium text-foreground">Min Allocation (USDT)</label>
               <Input type="number" value={form.minAllocationUsd} onChange={e => update("minAllocationUsd", e.target.value)} />
             </div>
             <div className="space-y-2">
               <label className="text-xs font-medium text-foreground">Max Allocation (USDT)</label>
               <Input type="number" value={form.maxAllocationUsd} onChange={e => update("maxAllocationUsd", e.target.value)} />
             </div>
          </div>
          <div className="grid grid-cols-2 gap-6">
             <div className="space-y-2">
               <label className="text-xs font-medium text-foreground">Max Copy Ratio</label>
               <Input type="number" value={form.maxCopyRatio} onChange={e => update("maxCopyRatio", e.target.value)} />
               <p className="text-[10px] text-muted-foreground">Multiplier for trade sizes</p>
             </div>
             <div className="space-y-2">
               <label className="text-xs font-medium text-foreground">Max Risk Per Trade (%)</label>
               <Input type="number" value={form.maxRiskPerTradePct} onChange={e => update("maxRiskPerTradePct", e.target.value)} />
             </div>
          </div>
          <div className="grid grid-cols-2 gap-6">
             <div className="space-y-2">
               <label className="text-xs font-medium text-foreground">Max Performance Fee (bps)</label>
               <Input type="number" value={form.maxPerformanceFeeBps} onChange={e => update("maxPerformanceFeeBps", e.target.value)} />
               <p className="text-[10px] text-muted-foreground">100 bps = 1%. Max is typically 5000 (50%).</p>
             </div>
          </div>
          <div className="pt-6 border-t border-border/50 flex justify-end">
             <Button onClick={() => mut.mutate(form)} disabled={mut.isPending} className="bg-amber-500 hover:bg-amber-600 text-black">
               {mut.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
               Save Settings
             </Button>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}

// --- Dialogs ---

function FollowersDialog({ traderId, open, onOpenChange }: { traderId: number | null, open: boolean, onOpenChange: (o: boolean) => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ["/admin/copy/traders", traderId, "followers"],
    queryFn: () => get<{ items: { relation: CopyRelation, user: User }[] }>(`/admin/copy/traders/${traderId}/followers`),
    enabled: open && !!traderId
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[80vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Followers</DialogTitle>
          <DialogDescription>All active and past followers for this trader.</DialogDescription>
        </DialogHeader>
        <div className="flex-1 overflow-y-auto min-h-[200px]">
          {isLoading ? (
             <div className="py-12 flex justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          ) : !data?.items?.length ? (
             <div className="py-12 text-center text-muted-foreground text-sm">No followers found.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-muted/30 border-b border-border text-xs text-muted-foreground">
                 <tr>
                   <th className="text-left px-4 py-2 font-medium">User</th>
                   <th className="text-right px-4 py-2 font-medium">Allocation</th>
                   <th className="text-right px-4 py-2 font-medium">PnL</th>
                   <th className="text-center px-4 py-2 font-medium">Status</th>
                 </tr>
              </thead>
              <tbody>
                {data.items.map((r, i) => (
                   <tr key={i} className="border-b border-border/40 hover:bg-muted/20">
                      <td className="px-4 py-2.5">
                         <div className="font-medium text-xs">{r.user?.name || "Unknown"}</div>
                         <div className="text-[10px] text-muted-foreground">{r.user?.email}</div>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-xs">{Number(r.relation.allocationUsd).toLocaleString("en-US")} USDT</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-xs">
                         <span className={Number(r.relation.totalPnlUsd) >= 0 ? "text-emerald-400" : "text-rose-400"}>
                           {Number(r.relation.totalPnlUsd) >= 0 ? "+" : ""}{Number(r.relation.totalPnlUsd).toFixed(2)}
                         </span>
                      </td>
                      <td className="px-4 py-2.5 text-center">
                         <Badge variant="outline" className={`text-[10px] uppercase tracking-wider ${r.relation.status === 'active' ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" : "bg-muted text-muted-foreground border-border"}`}>
                           {r.relation.status}
                         </Badge>
                      </td>
                   </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditTraderDialog({ trader, open, onOpenChange, onSuccess }: { trader: Trader | null, open: boolean, onOpenChange: (o: boolean) => void, onSuccess: () => void }) {
  const [fee, setFee] = useState("0");
  const [risk, setRisk] = useState("0");

  useEffect(() => {
    if (open && trader) {
      setFee(String((trader.performanceFeeBps || 0) / 100));
      setRisk(String(trader.riskScore || 0));
    }
  }, [open, trader]);

  const mut = useMutation({
    mutationFn: (data: { performanceFeeBps: number; riskScore: number }) => patch(`/admin/copy/traders/${trader?.id}`, data),
    onSuccess: () => {
      onSuccess();
      onOpenChange(false);
    },
    onError: (err: any) => toast.error(err.message || "Failed to update trader")
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
         <DialogHeader>
           <DialogTitle>Edit Trader Settings</DialogTitle>
           <DialogDescription>Update the performance fee and risk score for {trader?.displayName}.</DialogDescription>
         </DialogHeader>
         <div className="space-y-4 py-4">
           <div className="space-y-2">
             <label className="text-xs font-medium">Performance Fee (%)</label>
             <Input type="number" value={fee} onChange={e => setFee(e.target.value)} />
           </div>
           <div className="space-y-2">
             <label className="text-xs font-medium">Risk Score (0-100)</label>
             <Input type="number" value={risk} onChange={e => setRisk(e.target.value)} />
             <p className="text-[10px] text-muted-foreground">0-39: Low, 40-69: Medium, 70-100: High</p>
           </div>
         </div>
         <DialogFooter>
           <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
           <Button onClick={() => mut.mutate({ performanceFeeBps: Math.round(Number(fee) * 100), riskScore: Number(risk) })} disabled={mut.isPending}>
             {mut.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Save
           </Button>
         </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
