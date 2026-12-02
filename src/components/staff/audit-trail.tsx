"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, RefreshCcw, ScrollText, Search, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, DesktopTable, Input, Label, MobileList, NativeSelect, Stat } from "@/components/ui/field";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import { OpenLeadButton } from "@/components/shared/lead-peek";
import { dateTime, num, timeAgo } from "@/lib/utils";

type Log = {
  id: number;
  action: string;
  detail: string | null;
  meta: unknown;
  createdAt: string;
  leadId: number | null;
  businessName: string | null;
  actorId: number | null;
  actorName: string | null;
  actorRole: string | null;
};

export function AuditTrail() {
  const [rows, setRows] = useState<Log[]>([]);
  const [actions, setActions] = useState<Array<{ action: string; count: number }>>([]);
  const [summary, setSummary] = useState({ today: 0, total: 0 });
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [action, setAction] = useState("ALL");
  const [leadId, setLeadId] = useState("");
  /* ---- Choose User filter + date range ---- */
  /** Multi-select "Choose User" — any of the selected actors match. */
  const [actorIds, setActorIds] = useState<string[]>([]);
  const [userOpen, setUserOpen] = useState(false);
  const [userQuery, setUserQuery] = useState("");
  const [people, setPeople] = useState<Array<{ id: string; name: string; email: string; role: string; customUserId: string | null }>>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  /* ---- multi-select + bulk delete ---- */
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  /* ---- Clear Audit History tab ---- */
  const [view, setView] = useState<"log" | "clear">("log");
  const [cFrom, setCFrom] = useState("");
  const [cTo, setCTo] = useState("");
  const [cActions, setCActions] = useState<string[]>([]);
  const [cActor, setCActor] = useState("");
  const [cSources, setCSources] = useState<string[]>(["audit_logs"]);
  const [cCount, setCCount] = useState<{ total: number; counts: Record<string, number> } | null>(null);
  const [cPhrase, setCPhrase] = useState("");
  const [cBusy, setCBusy] = useState(false);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ page: String(page), pageSize: "50" });
    if (action !== "ALL") params.set("action", action);
    if (actorIds.length) params.set("actorIds", actorIds.join(","));
    if (from) params.set("from", new Date(from).toISOString());
    if (to) params.set("to", new Date(to).toISOString());
    if (leadId) params.set("leadId", leadId);
    const res = await fetch(`/api/audit-logs?${params.toString()}`);
    if (res.ok) {
      const json = (await res.json()) as {
        rows: Log[];
        actions: Array<{ action: string; count: number }>;
        summary: { today: number; total: number };
        totalPages: number;
      };
      setRows(json.rows);
      setActions(json.actions);
      setSummary(json.summary);
      setTotalPages(json.totalPages);
    }
  }, [page, action, leadId, actorIds, from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  /* "Choose User" is populated from live user/profile data (name, email, Custom ID). */
  useEffect(() => {
    let alive = true;
    fetch("/api/agents", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { rows?: Array<{ id: string; name: string; email: string; role: string; customUserId: string | null }> } | null) => {
        if (alive && j?.rows) setPeople(j.rows);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  /** Deletes audit HISTORY rows only — never touches leads, profiles or balances. */
  async function deleteLogs(payload: Record<string, unknown>, label: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/audit-logs", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { error?: string; deleted?: number };
      if (!res.ok) throw new Error(json.error ?? `Delete failed (${res.status})`);
      toast.success(`${label}: ${json.deleted ?? 0} history row(s) removed`);
      setSelected([]);
      await load();
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function previewClear() {
    setCBusy(true);
    try {
      const res = await fetch("/api/audit-logs", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preview: true,
          from: cFrom ? new Date(cFrom).toISOString() : undefined,
          to: cTo ? new Date(cTo).toISOString() : undefined,
          actions: cActions,
          actorId: cActor || undefined,
          actorIds: actorIds.length ? actorIds : undefined,
          sources: cSources,
        }),
      });
      const json = (await res.json()) as { error?: string; total?: number; counts?: Record<string, number> };
      if (!res.ok) throw new Error(json.error ?? `Preview failed (${res.status})`);
      setCCount({ total: json.total ?? 0, counts: json.counts ?? {} });
      if ((json.total ?? 0) === 0) toast.info("No audit history matches those criteria");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Preview failed");
    } finally {
      setCBusy(false);
    }
  }

  return (
    <div className="space-y-3 p-3 sm:p-4 lg:p-6">
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Events (24h)" value={num(summary.today)} tone="info" />
        <Stat label="Total events" value={num(summary.total)} />
        <Stat label="Action types" value={num(actions.length)} hint="status, uploads, edits" tone="success" />
      </div>

      <div className="space-y-2 rounded-xl border bg-white p-2 sm:p-3">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-3 h-5 w-5 text-muted-foreground sm:left-2.5 sm:top-2.5 sm:h-4 sm:w-4" />
            <Input
              value={leadId}
              onChange={(e) => setLeadId(e.target.value)}
              placeholder="Filter by lead ID"
              className="pl-11 sm:pl-8"
              inputMode="numeric"
            />
          </div>
          <Button variant="outline" size="icon" className="h-11 w-11 shrink-0 sm:h-10 sm:w-10" onClick={() => void load()} aria-label="Refresh">
            <RefreshCcw className="h-4 w-4" />
          </Button>
        </div>
        <NativeSelect value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="ALL">All actions</option>
          {actions.map((a) => (
            <option key={a.action} value={a.action}>
              {a.action} ({num(a.count)})
            </option>
          ))}
        </NativeSelect>

        {/* ---- Choose User: multi-select with search, chips and Clear ---- */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setUserOpen((v) => !v)}
            className="flex h-10 w-full min-w-[11rem] items-center gap-1.5 rounded-lg border bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:h-9"
            aria-expanded={userOpen}
          >
            <Users className="h-3.5 w-3.5 text-slate-400" />
            {actorIds.length === 0 ? "Choose User" : `${actorIds.length} user${actorIds.length === 1 ? "" : "s"} selected`}
            <ChevronDown className={`ml-auto h-3.5 w-3.5 transition-transform ${userOpen ? "rotate-180" : ""}`} />
          </button>

          {actorIds.length > 0 ? (
            <div className="mt-1 flex flex-wrap gap-1">
              {actorIds.map((id) => {
                const u = people.find((p) => p.id === id);
                return (
                  <span key={id} className="inline-flex items-center gap-1 rounded-full border bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                    {u ? `${u.name}${u.customUserId ? ` · ${u.customUserId}` : ""}` : id.slice(0, 8)}
                    <button
                      type="button"
                      aria-label="Remove filter"
                      className="text-blue-500 hover:text-blue-800"
                      onClick={() => {
                        setActorIds((prev) => prev.filter((x) => x !== id));
                        setPage(1);
                      }}
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                );
              })}
            </div>
          ) : null}

          {userOpen ? (
            <div className="absolute left-0 top-full z-30 mt-1 w-72 rounded-xl border bg-white p-2 shadow-lg">
              <Input
                autoFocus
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
                placeholder="Search name, email or Custom ID…"
                className="mb-2 h-8 text-[11px]"
              />
              <div className="max-h-56 space-y-0.5 overflow-y-auto thin-scroll">
                {people
                  .filter((u) => {
                    const q = userQuery.trim().toLowerCase();
                    if (!q) return true;
                    return `${u.name} ${u.email} ${u.role} ${u.customUserId ?? ""}`.toLowerCase().includes(q);
                  })
                  .map((u) => (
                    <label key={u.id} className="flex cursor-pointer items-start gap-2 rounded-lg px-1.5 py-1 hover:bg-slate-50">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-blue-700"
                        checked={actorIds.includes(u.id)}
                        onChange={() => {
                          setActorIds((prev) => (prev.includes(u.id) ? prev.filter((x) => x !== u.id) : [...prev, u.id]));
                          setPage(1);
                        }}
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-[11px] font-semibold">
                          {u.name} <span className="font-normal text-muted-foreground">· {u.role}</span>
                        </span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {u.customUserId ? `${u.customUserId} — ` : ""}
                          {u.email}
                        </span>
                      </span>
                    </label>
                  ))}
                {people.length === 0 ? <p className="px-1.5 py-2 text-[11px] text-muted-foreground">No users found.</p> : null}
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 border-t pt-2">
                <span className="text-[10px] text-muted-foreground">{actorIds.length} selected</span>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setActorIds([]);
                    setPage(1);
                  }}
                >
                  Clear Selection
                </Button>
                <Button size="xs" variant="outline" onClick={() => setUserOpen(false)}>
                  Done
                </Button>
              </div>
            </div>
          ) : null}
        </div>
        <Input type="date" aria-label="From date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className="w-auto" />
        <Input type="date" aria-label="To date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className="w-auto" />
      </div>

      {/* ---- Audit Log / Clear Audit History tabs ---- */}
      <div className="flex gap-1 border-b bg-white px-2 pt-2">
        {([
          { key: "log", label: "Audit Log" },
          { key: "clear", label: "Clear Audit History" },
        ] as const).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setView(t.key)}
            className={`rounded-t-lg px-3 py-2 text-xs font-semibold transition ${
              view === t.key ? "bg-blue-50 text-blue-700" : "text-slate-500 hover:bg-slate-50"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {view === "log" && selected.length > 0 ? (
        <div className="sticky top-2 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-rose-300 bg-rose-50/95 px-3 py-2 shadow-sm">
          <Badge variant="danger">{selected.length} log row(s) selected</Badge>
          <span className="text-[10px] text-rose-800">
            Deletes audit HISTORY only — leads, profiles, balances, locks and statuses are never touched.
          </span>
          <Button
            size="xs"
            variant="destructive"
            className="ml-auto"
            disabled={busy}
            onClick={() => void deleteLogs({ ids: selected, sources: ["audit_logs"] }, "Delete Selected Logs")}
          >
            <Trash2 className="h-3 w-3" /> Delete Selected Logs
          </Button>
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => setSelected([])}>
            Clear selection
          </Button>
        </div>
      ) : null}

      {view === "clear" ? (
        <div className="space-y-3 rounded-xl border bg-white p-3">
          <p className="text-[11px] leading-snug text-muted-foreground">
            Purge audit <strong>history rows only</strong>. No lead, profile, balance, lock or status is read or written by
            this action. A tombstone row recording the criteria, the per-table counts and your name is written to{" "}
            <code className="font-mono">admin_audit_logs</code> before anything is deleted. Admin only.
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <Label>From Date</Label>
              <Input type="date" value={cFrom} onChange={(e) => { setCFrom(e.target.value); setCCount(null); }} />
            </div>
            <div className="space-y-1">
              <Label>To Date</Label>
              <Input type="date" value={cTo} onChange={(e) => { setCTo(e.target.value); setCCount(null); }} />
            </div>
            <div className="space-y-1">
              <Label>User</Label>
              <NativeSelect value={cActor} onChange={(e) => { setCActor(e.target.value); setCCount(null); }}>
                <option value="">All Users</option>
                {people.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} · {u.role}
                    {u.customUserId ? ` · ${u.customUserId}` : ""}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label>Log tables</Label>
              <div className="flex flex-wrap gap-2 pt-1">
                {["audit_logs", "admin_audit_logs", "profile_activity_logs"].map((src) => (
                  <label key={src} className="flex items-center gap-1 text-[10px] font-semibold">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 accent-rose-600"
                      checked={cSources.includes(src)}
                      onChange={() => {
                        setCSources((prev) => (prev.includes(src) ? prev.filter((x) => x !== src) : [...prev, src]));
                        setCCount(null);
                      }}
                    />
                    {src}
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <Label>Action types</Label>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => { setCActions([]); setCCount(null); }}
                className={`rounded-lg border px-2 py-1 text-[10px] font-semibold ${cActions.length === 0 ? "border-rose-300 bg-rose-50 text-rose-700" : "border-slate-200 text-slate-500"}`}
              >
                All Actions
              </button>
              {actions.map((a) => (
                <button
                  key={a.action}
                  type="button"
                  onClick={() => {
                    setCActions((prev) => (prev.includes(a.action) ? prev.filter((x) => x !== a.action) : [...prev, a.action]));
                    setCCount(null);
                  }}
                  className={`rounded-lg border px-2 py-1 text-[10px] font-semibold ${cActions.includes(a.action) ? "border-rose-300 bg-rose-50 text-rose-700" : "border-slate-200 text-slate-500 hover:bg-slate-50"}`}
                >
                  {a.action} ({num(a.count)})
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t pt-2">
            <Button size="sm" variant="outline" disabled={cBusy} onClick={() => void previewClear()}>
              Preview matching count
            </Button>
            {cCount ? (
              <Badge variant={cCount.total ? "danger" : "muted"}>
                {cCount.total} row(s) — {Object.entries(cCount.counts).map(([k, v]) => `${k}: ${v}`).join(", ") || "none"}
              </Badge>
            ) : null}
            <Input
              value={cPhrase}
              onChange={(e) => setCPhrase(e.target.value)}
              placeholder="Type DELETE to confirm"
              className="w-44 font-mono"
              disabled={cBusy}
            />
            <Button
              size="sm"
              variant="destructive"
              disabled={cBusy || cPhrase.trim() !== "DELETE" || !cCount || cCount.total === 0}
              onClick={async () => {
                const okDelete = await deleteLogs(
                  {
                    from: cFrom ? new Date(cFrom).toISOString() : undefined,
                    to: cTo ? new Date(cTo).toISOString() : undefined,
                    actions: cActions,
                    actorId: cActor || undefined,
                    sources: cSources,
                  },
                  "Delete Matching Audit History",
                );
                if (okDelete) { setCPhrase(""); setCCount(null); }
              }}
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete Matching Audit History
            </Button>
          </div>
        </div>
      ) : null}

      <DesktopTable>
        <table className="w-full min-w-[800px] text-left text-xs">
          <thead className="border-b bg-slate-50 text-[10px] uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="p-2">
                <input
                  type="checkbox"
                  aria-label="Select all rows on this page"
                  className="h-3.5 w-3.5 accent-rose-600"
                  checked={rows.length > 0 && rows.every((r) => selected.includes(r.id))}
                  onChange={(e) => setSelected(e.target.checked ? rows.map((r) => r.id) : [])}
                />
              </th>
              <th className="p-2">When</th>
              <th className="p-2">Actor</th>
              <th className="p-2">Action</th>
              <th className="p-2">Lead</th>
              <th className="p-2">Detail</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((l) => (
              <tr
                key={l.id}
                className={`border-b last:border-0 align-top hover:bg-slate-50/60 ${selected.includes(l.id) ? "bg-rose-50/50" : ""}`}
              >
                <td className="p-2" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    aria-label={`Select audit log ${l.id}`}
                    className="h-3.5 w-3.5 cursor-pointer accent-rose-600"
                    checked={selected.includes(l.id)}
                    onChange={() =>
                      setSelected((prev) => (prev.includes(l.id) ? prev.filter((x) => x !== l.id) : [...prev, l.id]))
                    }
                  />
                </td>
                <td className="whitespace-nowrap p-2 text-[10px] text-muted-foreground">
                  {timeAgo(l.createdAt)}
                  <span className="block">{dateTime(l.createdAt)}</span>
                </td>
                <td className="p-2">
                  {l.actorName ?? "System"}
                  <span className="block text-[10px] text-muted-foreground">
                    #{l.actorId ?? "—"} {l.actorRole ?? ""}
                  </span>
                </td>
                <td className="p-2 font-semibold">{l.action}</td>
                <td className="p-2 text-muted-foreground">
                  {l.leadId ? `#${l.leadId}` : "—"}
                  <span className="block text-[10px]">{l.businessName ?? ""}</span>
                </td>
                <td className="p-2">
                  {l.detail ?? "—"}
                  {l.leadId ? (
                    <span className="mt-1 block">
                      <OpenLeadButton leadId={l.leadId} leadCode={l.businessName} isStaff={true} label="Open Lead" />
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </DesktopTable>

      <MobileList>
        {rows.map((l) => (
          <div key={l.id} className="rounded-xl border bg-white p-3 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <Badge variant="muted" className="shrink-0">
                {l.action}
              </Badge>
              <span className="shrink-0 text-right text-[10px] text-muted-foreground">
                {timeAgo(l.createdAt)}
                <span className="block">{dateTime(l.createdAt)}</span>
              </span>
            </div>
            {l.detail ? <p className="mt-1.5 text-xs">{l.detail}</p> : null}
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[10px] text-muted-foreground">
              <span className="font-semibold text-slate-600">
                {l.actorName ?? "System"} · {l.actorRole ?? "—"}
              </span>
              {l.leadId ? (
                <span className="block">
                  lead #{l.leadId} {l.businessName ? `· ${l.businessName}` : ""}
                </span>
              ) : null}
                {l.leadId ? (
                  <span className="mt-1.5 block">
                    <OpenLeadButton leadId={l.leadId} leadCode={l.businessName} isStaff={true} />
                  </span>
                ) : null}
              </div>
            </div>
          ))}
        {rows.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">No audit events found.</p> : null}
      </MobileList>

      <div className="flex items-center justify-between gap-2 rounded-xl border bg-white p-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
          <ChevronLeft className="h-4 w-4" /> Prev
        </Button>
        <span className="flex-1 text-center text-xs text-muted-foreground">
          Page {page}/{num(totalPages)}
        </span>
        <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
          Next <ChevronRight className="h-4 w-4" />
        </Button>
      </div>

      <p className="flex items-center justify-center gap-1 pb-2 text-[10px] text-muted-foreground">
        <ScrollText className="h-3 w-3" /> Immutable audit trail — every status change, upload and edit is recorded with user + lead id.
      </p>
    </div>
  );
}
