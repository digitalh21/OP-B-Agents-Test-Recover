"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileUp,
  Users,
  FlaskConical,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Send,
  Star,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, Input, Label, NativeSelect, SectionCard } from "@/components/ui/field";
import { Sheet } from "@/components/ui/dialog";
import { SecureLink } from "@/components/shared/secure-link";
import { FindProfileButton } from "@/components/shared/user-profile-modal";
import { useInteraction } from "@/components/shared/security-guard";
import { cn, dateTime } from "@/lib/utils";
import { RESEARCH_STATUSES, type ResearchStatus } from "@/lib/research-types";
import { LEAD_EXPORT_COLUMNS, downloadCsv, exportFilename, toLeadCsv } from "@/lib/lead-export";

/**
 * "Research and Assign to SYS" — the staging workspace.
 *
 * Leads are researched, verified and enriched here against the same 18-field
 * shape as the live `leads` table, then promoted with "Send to SYS". Promotion
 * writes straight into Supabase, mints a unique lead_code, forces
 * call_status/lead_status to 'New' and drops the staging row — after which the
 * lead is immediately queryable by the Leadsheet and the Lead Pipeline. The
 * workspace re-fetches in place, so nothing here needs a page reload.
 *
 * Banking Guard is respected: external links go through <SecureLink> (no URL in
 * the status bar) and every "Find Lead" open is reported to the interaction
 * tracker so it counts against the click quota like the rest of the CRM.
 */

type Agent = { id: string; name: string; role: string; email: string };

type Row = {
  id: number;
  lead_code: string | null;
  city_keyword: string | null;
  gmap_link: string | null;
  title: string;
  rating: string | null;
  reviews: number | null;
  niche_or_category: string | null;
  opens_at: string | null;
  mobile_no: string | null;
  website_status: string | null;
  website: string | null;
  status_service: string | null;
  call_status: string | null;
  lead_status: string | null;
  lead_close_amount: string | null;
  assigned_agent_id: string | null;
  assigned_agent_name: string | null;
  research_status: ResearchStatus;
  research_notes: string | null;
  source: string;
  updated_at: string | null;
};

type Payload = {
  rows: Row[];
  total: number;
  counts: Record<string, number>;
  niches: string[];
  agents: Agent[];
};

/** The 11 business fields a researcher may inspect and edit. */
type FieldKey =
  | "title"
  | "city_keyword"
  | "gmap_link"
  | "rating"
  | "reviews"
  | "niche_or_category"
  | "opens_at"
  | "mobile_no"
  | "website_status"
  | "website"
  | "status_service";

type FieldDef = {
  key: FieldKey;
  label: string;
  required?: boolean;
  span?: boolean;
  url?: boolean;
  numeric?: boolean;
};

const FIELD_DEFS: FieldDef[] = [
  { key: "title", label: "Business Name", required: true, span: true },
  { key: "city_keyword", label: "City keyword" },
  { key: "niche_or_category", label: "Niche / Category" },
  { key: "mobile_no", label: "Mobile no." },
  { key: "opens_at", label: "Opens at" },
  { key: "website_status", label: "Website status" },
  { key: "website", label: "Website URL", url: true },
  { key: "gmap_link", label: "Google Maps link", url: true },
  { key: "status_service", label: "Service status" },
  { key: "rating", label: "Rating", numeric: true },
  { key: "reviews", label: "Reviews", numeric: true },
];

function statusTone(s: string): "success" | "warn" | "danger" | "muted" {
  switch (s) {
    case "READY":
    case "SENT":
      return "success";
    case "VERIFIED":
      return "warn";
    case "REJECTED":
      return "danger";
    default:
      return "muted";
  }
}

/**
 * Stable selection key for a staging row.
 *
 * Module scope on purpose: it is pure, so it cannot be captured stale by a
 * useCallback and there is no declaration-order hazard. Postgres integers can
 * arrive as strings or numbers depending on the column type, and mixing the two
 * silently breaks `selected.includes(...)` — the checkbox then looks dead because
 * the controlled `checked` value never matches. The row index is the last resort
 * so two rows can never share a key (a duplicate React key makes one of them
 * unclickable).
 */
function rowKey(r: { id?: number | string | null; lead_code?: string | null }, index?: number): string {
  if (r.id !== undefined && r.id !== null && String(r.id) !== "") return `id:${String(r.id)}`;
  if (r.lead_code) return `code:${r.lead_code}`;
  return `idx:${index ?? 0}`;
}

const EMPTY_FORM: Record<string, string> = {
  title: "",
  city_keyword: "",
  gmap_link: "",
  rating: "",
  reviews: "",
  niche_or_category: "",
  opens_at: "",
  mobile_no: "",
  website_status: "",
  website: "",
  status_service: "",
  lead_close_amount: "",
  assigned_agent_id: "",
  research_status: "RESEARCHING",
  research_notes: "",
};

function rowToForm(r: Row): Record<string, string> {
  return {
    title: r.title ?? "",
    city_keyword: r.city_keyword ?? "",
    gmap_link: r.gmap_link ?? "",
    rating: r.rating ?? "",
    reviews: r.reviews === null ? "" : String(r.reviews),
    niche_or_category: r.niche_or_category ?? "",
    opens_at: r.opens_at ?? "",
    mobile_no: r.mobile_no ?? "",
    website_status: r.website_status ?? "",
    website: r.website ?? "",
    status_service: r.status_service ?? "",
    lead_close_amount: r.lead_close_amount ?? "",
    assigned_agent_id: r.assigned_agent_id ?? "",
    research_status: r.research_status ?? "RESEARCHING",
    research_notes: r.research_notes ?? "",
  };
}

export function ResearchWorkspace({ viewer }: { viewer: { id: string; role: string } }) {
  const { trackAction } = useInteraction();
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [nicheFilter, setNicheFilter] = useState("");
  /**
   * Selected staging rows, keyed by a STABLE STRING id.
   *
   * Postgres integers can arrive over the wire as strings (bigint) or numbers
   * depending on the column type, and mixing the two silently breaks
   * `selected.includes(r.id)` — the checkbox then appears to do nothing because
   * the controlled `checked` value never matches. Keying everything through
   * `rowKey()` makes selection type-proof.
   */
  const [selected, setSelected] = useState<string[]>([]);

  // modal state
  const [editing, setEditing] = useState<Row | "new" | null>(null);
  const [form, setForm] = useState<Record<string, string>>(EMPTY_FORM);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (statusFilter !== "ALL") params.set("status", statusFilter);
    if (nicheFilter) params.set("niche", nicheFilter);
    try {
      const res = await fetch(`/api/research-leads?${params.toString()}`, { cache: "no-store" });
      const json = (await res.json()) as Payload & { error?: string };
      if (!res.ok) throw new Error(json.error ?? `Load failed (${res.status})`);
      setData(json);
      // Drop selections that are no longer on screen (e.g. after a promotion).
      // Drop selections that are no longer on screen, comparing on the same
      // stable string key so a numeric/string id change cannot orphan them.
      const live = new Set(json.rows.map((r, i) => rowKey(r, i)));
      setSelected((prev) => prev.filter((k) => live.has(k)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load the research queue");
    } finally {
      setLoading(false);
    }
  }, [q, statusFilter, nicheFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = data?.rows ?? [];
  const rowsAll = rows;
  const agents = data?.agents ?? [];
  const inQueue = data?.total ?? 0;
  const readyCount = useMemo(
    () => rows.filter((r) => r.research_status === "READY" || r.research_status === "VERIFIED").length,
    [rows],
  );

  function openModal(target: Row | "new") {
    // Counts against the click quota exactly like opening a lead elsewhere.
    trackAction(target === "new" ? "research:new" : `research:find-lead:${target.id}`, {
      title: target === "new" ? undefined : target.title,
    });
    setForm(target === "new" ? { ...EMPTY_FORM } : rowToForm(target));
    setEditing(target);
  }

  async function saveModal() {
    if (!form.title.trim()) return toast.error("Business Name is required");
    setBusy("save");
    const isEdit = editing !== "new" && editing !== null;
    try {
      const res = await fetch("/api/research-leads", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isEdit ? { id: (editing as Row).id, ...form } : { ...form, source: "FIND_LEAD" }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? `Save failed (${res.status})`);
      toast.success(isEdit ? "Research lead updated" : "Lead added to the research queue");
      setEditing(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(null);
    }
  }

  async function onPickFile(file: File) {
    if (file.size > 8 * 1024 * 1024) return toast.error("CSV too large (max 8MB)");
    setBusy("csv");
    try {
      const csv = await file.text();
      const res = await fetch("/api/research-leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv }),
      });
      const json = (await res.json()) as {
        error?: string;
        count?: number;
        rejected?: Array<{ index: number; error: string }>;
        csvErrors?: Array<{ line: number; error: string }>;
        unmapped?: string[];
      };
      if (!res.ok) throw new Error(json.error ?? `Upload failed (${res.status})`);
      const problems = [...(json.csvErrors ?? []), ...(json.rejected ?? []).map((r) => ({ line: r.index + 2, error: r.error }))];
      toast.success(`Uploaded ${json.count ?? 0} lead(s) to the research queue`);
      if (json.unmapped?.length) toast.info(`Ignored unknown columns: ${json.unmapped.join(", ")}`);
      if (problems.length) toast.warning(`${problems.length} row(s) skipped — e.g. line ${problems[0]!.line}: ${problems[0]!.error}`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function sendToSys(ids: number[], label: string) {
    if (ids.length === 0) return toast.error("Select at least one researched lead");
    setBusy("send");
    try {
      const res = await fetch("/api/research-leads/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const json = (await res.json()) as {
        error?: string;
        promoted?: Array<{ leadId: number; leadCode: string; title: string }>;
        skipped?: Array<{ title: string; reason: string }>;
        remainingInQueue?: number;
      };
      if (!res.ok) throw new Error(json.error ?? `Send failed (${res.status})`);
      const n = json.promoted?.length ?? 0;
      toast.success(`${label}: ${n} lead${n === 1 ? "" : "s"} sent to SYS`, {
        description: json.promoted?.length
          ? `${json.promoted.map((p) => p.leadCode).slice(0, 4).join(", ")}${(json.promoted?.length ?? 0) > 4 ? " …" : ""} — now live in the Leadsheet and Lead Pipeline with call/lead status "New".`
          : undefined,
      });
      if (json.skipped?.length) {
        toast.warning(`${json.skipped.length} skipped — ${json.skipped[0]!.title}: ${json.skipped[0]!.reason}`);
      }
      setSelected([]);
      // In-place refresh: the queue and the counters update without a reload.
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Send to SYS failed");
    } finally {
      setBusy(null);
    }
  }

  /** Builds and downloads a CSV of the canonical 18 lead columns. */
  function exportCsv(scope: "all" | "selected") {
    // "Export Selected" falls back to every visible row when nothing is ticked,
    // so the button is never a dead end.
    const picked = scope === "selected" ? rowsAll.filter((r, i) => selected.includes(rowKey(r, i))) : [];
    const rows = scope === "all" ? rowsAll : picked.length > 0 ? picked : rowsAll;
    if (rows.length === 0) {
      toast.error("Nothing to export");
      return;
    }
    if (scope === "selected" && picked.length === 0) {
      toast.info("Nothing selected — exporting all visible leads instead");
    }
    downloadCsv(
      exportFilename("research-leads", scope),
      toLeadCsv(rows as unknown as Array<Record<string, unknown>>, LEAD_EXPORT_COLUMNS),
    );
    toast.success(`Exported ${rows.length} lead(s) to CSV`);
  }

  /** Resolves the selected string keys back to the numeric ids the API expects. */
  function selectedIds(): number[] {
    const keys = new Set(selected);
    return rowsAll.filter((r, i) => keys.has(rowKey(r, i))).map((r) => Number(r.id)).filter((n) => Number.isFinite(n));
  }

  /** Assigns the whole selection in ONE round-trip; null sends them to the Pool. */
  async function bulkAssign(agentId: string | null) {
    if (selected.length === 0) return toast.error("Select at least one lead");
    setBusy("assign");
    try {
      const res = await fetch("/api/research-leads", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(agentId ? { ids: selectedIds(), assigned_agent_id: agentId } : { ids: selectedIds(), pool: true }),
      });
      const json = (await res.json()) as { error?: string; updated?: number };
      if (!res.ok) throw new Error(json.error ?? `Assign failed (${res.status})`);
      toast.success(agentId ? `${json.updated} lead(s) assigned` : `${json.updated} lead(s) moved to the open Pool`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Assign failed");
    } finally {
      setBusy(null);
    }
  }

  async function bulkDelete() {
    if (selected.length === 0) return toast.error("Select at least one lead");
    setBusy("bulkdel");
    try {
      const qs = selectedIds().map((id) => `id=${id}`).join("&");
      const res = await fetch(`/api/research-leads?${qs}`, { method: "DELETE" });
      const json = (await res.json()) as { error?: string; deleted?: number };
      if (!res.ok) throw new Error(json.error ?? `Delete failed (${res.status})`);
      toast.success(`${json.deleted} lead(s) removed from the research queue`);
      setSelected([]);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: number) {
    setBusy(`del-${id}`);
    try {
      const res = await fetch(`/api/research-leads?id=${id}`, { method: "DELETE" });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Delete failed");
      toast.success("Removed from the research queue");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(null);
    }
  }

  function toggleSelect(key: string) {
    if (!key) return;
    setSelected((prev) => (prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]));
  }

  const allSelected = rows.length > 0 && rows.every((r, i) => selected.includes(rowKey(r, i)));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-extrabold tracking-tight sm:text-xl">
            <FlaskConical className="h-5 w-5 text-blue-700" /> Research and Assign to SYS
          </h1>
          <p className="text-xs text-muted-foreground">
            Stage, verify and enrich leads before they go live. Sending to SYS writes straight into the production
            leads table with call &amp; lead status set to <strong>New</strong>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onPickFile(f);
            }}
          />
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => fileRef.current?.click()}>
            {busy === "csv" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
            Upload Leads (CSV / Bulk)
          </Button>
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => openModal("new")}>
            <Plus className="h-4 w-4" /> Add lead
          </Button>
          <Button size="sm" variant="outline" disabled={rowsAll.length === 0} onClick={() => exportCsv("all")}>
            <Download className="h-4 w-4" /> Export / Download CSV
          </Button>
          <Button size="sm" variant="ghost" disabled={loading} onClick={() => void load()}>
            <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
          </Button>
        </div>
      </div>

      {/* ---- queue summary + bulk actions ---- */}
      <SectionCard title="Research queue" icon={<FlaskConical className="h-3.5 w-3.5" />}>
        <div className="flex flex-wrap items-center gap-2">
          {RESEARCH_STATUSES.map((s) => (
            <Badge key={s} variant={statusTone(s)}>
              {s} {data?.counts?.[s] ?? 0}
            </Badge>
          ))}
          <span className="ml-auto flex items-center gap-2 text-[11px] text-muted-foreground">
            {inQueue} in queue · {readyCount} verified/ready
            <Badge variant={selected.length ? "default" : "muted"}>
              {selected.length} Lead{selected.length === 1 ? "" : "s"} Selected
            </Badge>
          </span>
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search business, code, city or mobile…"
              className="pl-8"
            />
          </div>
          <NativeSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="sm:w-44">
            <option value="ALL">All statuses</option>
            {RESEARCH_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect value={nicheFilter} onChange={(e) => setNicheFilter(e.target.value)} className="sm:w-44">
            <option value="">All niches</option>
            {(data?.niches ?? []).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </NativeSelect>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={busy !== null || selected.length === 0}
              onClick={() => void sendToSys(selectedIds(), "Send selected")}
            >
              {busy === "send" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              Send Selected ({selected.length})
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null || inQueue === 0}
              onClick={() => void sendToSys(rowsAll.map((r) => Number(r.id)), "Send all researched")}
            >
              Send All Researched to SYS
            </Button>
          </div>
        </div>
      </SectionCard>

      {/* ---- bulk action bar: appears as soon as one row is selected ---- */}
      {/* NOT sticky on purpose: the app header is `sticky top-0 z-30`, so a sticky
          bar at z-20 slid underneath it on scroll and its buttons became
          unclickable. In normal flow the bulk actions are always reachable. */}
      {selected.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-blue-300 bg-blue-50 px-3 py-2 shadow-sm">
          <Badge variant="default">{selected.length} Lead{selected.length === 1 ? "" : "s"} Selected</Badge>
          <Button size="xs" disabled={busy !== null} onClick={() => void sendToSys(selectedIds(), "Send selected")}>
            {busy === "send" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
            Send Selected to SYS
          </Button>
          <div className="flex items-center gap-1">
            <NativeSelect
              aria-label="Assign selected to agent"
              className="h-7 w-auto min-w-[9rem] text-[11px]"
              value=""
              disabled={busy !== null}
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                if (v === "__pool__") void bulkAssign(null);
                else void bulkAssign(v);
              }}
            >
              <option value="">Assign Selected to…</option>
              <option value="__pool__">Pool (Unassigned / Open Pool)</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.role})
                </option>
              ))}
            </NativeSelect>
          </div>
          <Button size="xs" variant="outline" disabled={busy !== null} onClick={() => void bulkAssign(null)}>
            <Users className="h-3 w-3" /> Assign Selected to Pool
          </Button>
          <Button size="xs" variant="outline" disabled={busy !== null} onClick={() => exportCsv("selected")}>
            <Download className="h-3 w-3" /> Export Selected
          </Button>
          <Button size="xs" variant="ghost" className="text-rose-600" disabled={busy !== null} onClick={() => void bulkDelete()}>
            {busy === "bulkdel" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
            Delete Selected
          </Button>
          <Button size="xs" variant="ghost" className="ml-auto" disabled={busy !== null} onClick={() => setSelected([])}>
            Clear selection
          </Button>
        </div>
      ) : null}

      {/* ---- staging grid ---- */}
      {loading && !data ? (
        <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading research queue…
        </p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<FlaskConical className="h-6 w-6 text-slate-400" />}
          title="No leads in the research queue"
          hint="Upload a CSV or add a lead manually, research it, then Send to SYS to publish it to the Leadsheet and Lead Pipeline."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-white">
          <table className="w-full min-w-[1080px] text-left text-xs">
            <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-1 py-2">
                  {/* Padded label gives a ~32px hit area around a 16px box. */}
                  <label
                    className="flex cursor-pointer items-center justify-center rounded p-1.5 hover:bg-slate-200/70"
                    title={allSelected ? "Deselect all visible leads" : "Select all visible leads"}
                  >
                    <input
                      type="checkbox"
                      id="research-select-all"
                      aria-label="Select all visible leads"
                      className="h-4 w-4 cursor-pointer accent-blue-700"
                      checked={allSelected}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        e.stopPropagation();
                        setSelected(allSelected ? [] : rows.map((r, i) => rowKey(r, i)));
                      }}
                    />
                  </label>
                </th>
                <th className="px-2 py-2">Code</th>
                <th className="px-2 py-2">Business</th>
                <th className="px-2 py-2">City</th>
                <th className="px-2 py-2">Niche</th>
                <th className="px-2 py-2">Rating</th>
                <th className="px-2 py-2">Mobile</th>
                <th className="px-2 py-2">Website</th>
                <th className="px-2 py-2">Assign to</th>
                <th className="px-2 py-2">Status</th>
                <th className="px-2 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r, ri) => (
                <tr
                  key={rowKey(r, ri)}
                  onClick={() => toggleSelect(rowKey(r, ri))}
                  title="Click anywhere on the row to select it"
                  className={cn(
                    "cursor-pointer align-middle hover:bg-slate-50/70",
                    selected.includes(rowKey(r, ri)) && "bg-blue-50/70",
                  )}
                >
                  <td className="px-1 py-2" onClick={(e) => e.stopPropagation()}>
                    <label
                      className="flex cursor-pointer items-center justify-center rounded p-1.5 hover:bg-slate-100"
                      title={`Select ${r.title}`}
                    >
                      <input
                        type="checkbox"
                        id={`research-select-${rowKey(r, ri)}`}
                        name="research-select"
                        aria-label={`Select ${r.title}`}
                        className="h-4 w-4 cursor-pointer accent-blue-700"
                        checked={selected.includes(rowKey(r, ri))}
                        onChange={(e) => {
                          // Never let a row-level handler swallow the toggle.
                          e.stopPropagation();
                          toggleSelect(rowKey(r, ri));
                        }}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </label>
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 font-mono text-[11px] text-muted-foreground">
                    {r.lead_code ?? <span className="text-slate-400">auto on send</span>}
                  </td>
                  <td className="max-w-[16rem] px-2 py-2">
                    <p className="truncate font-semibold">{r.title}</p>
                    {r.gmap_link ? (
                      <SecureLink
                        href={r.gmap_link}
                        className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 hover:underline"
                      >
                        <MapPin className="h-3 w-3" /> Maps
                      </SecureLink>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2">{r.city_keyword ?? "—"}</td>
                  <td className="whitespace-nowrap px-2 py-2">{r.niche_or_category ?? "—"}</td>
                  <td className="whitespace-nowrap px-2 py-2">
                    <span className="inline-flex items-center gap-1">
                      <Star className="h-3 w-3 text-amber-500" />
                      {r.rating ?? "0"}
                      <span className="text-muted-foreground">({r.reviews ?? 0})</span>
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 font-mono text-[11px]">{r.mobile_no ?? "—"}</td>
                  <td className="whitespace-nowrap px-2 py-2">
                    {r.website ? (
                      <SecureLink href={r.website} className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline">
                        <ExternalLink className="h-3 w-3" /> {r.website_status ?? "Site"}
                      </SecureLink>
                    ) : (
                      <span className="text-muted-foreground">{r.website_status ?? "—"}</span>
                    )}
                  </td>
                  <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-1">
                    {r.assigned_agent_id ? <FindProfileButton userId={r.assigned_agent_id} label="" /> : null}
                    <NativeSelect
                      aria-label={`Assign ${r.title}`}
                      value={r.assigned_agent_id ?? ""}
                      disabled={busy !== null}
                      className="min-w-[9rem] text-[11px]"
                      onChange={(e) => void assign(r.id, e.target.value)}
                    >
                      <option value="">Pool (Unassigned / Open Pool)</option>
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.role})
                        </option>
                      ))}
                    </NativeSelect>
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-2 py-2" onClick={(e) => e.stopPropagation()}>
                    <NativeSelect
                      aria-label={`Research status for ${r.title}`}
                      value={r.research_status}
                      disabled={busy !== null}
                      className="min-w-[8.5rem] text-[11px]"
                      onChange={(e) => void setStatus(r.id, e.target.value)}
                    >
                      {RESEARCH_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </NativeSelect>
                  </td>
                  <td className="whitespace-nowrap px-2 py-2" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-1.5">
                      <Button size="xs" variant="outline" onClick={() => openModal(r)}>
                        <Search className="h-3 w-3" /> Find Lead
                      </Button>
                      <Button size="xs" disabled={busy !== null} onClick={() => void sendToSys([r.id], "Send to SYS")}>
                        {busy === "send" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                        Send to SYS
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label={`Discard ${r.title}`}
                        disabled={busy !== null}
                        onClick={() => void remove(r.id)}
                      >
                        {busy === `del-${r.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3 text-rose-600" />}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ---- Find Lead / Add lead modal ---- */}
      <Sheet
        open={editing !== null}
        onOpenChange={(v) => !v && setEditing(null)}
        title={editing === "new" ? "Add a lead to research" : "Find Lead — research & verify"}
        description={
          editing === "new" || editing === null
            ? "Every field maps 1:1 onto the live 18-column leads table."
            : `${editing.title}${editing.lead_code ? ` · ${editing.lead_code}` : ""} · staged ${dateTime(editing.updated_at)}`
        }
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <p className="hidden text-[10px] text-muted-foreground sm:block">
              Links open through SecureLink — the URL is never shown in the status bar.
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button size="sm" disabled={busy === "save"} onClick={() => void saveModal()}>
                {busy === "save" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                {editing === "new" ? "Add to queue" : "Save research"}
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-3 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {FIELD_DEFS.map((f) => (
              <div key={f.key} className={cn("space-y-1", f.span && "sm:col-span-2")}>
                <Label>
                  {f.label}
                  {f.required ? <span className="text-rose-600"> *</span> : null}
                </Label>
                <Input
                  value={form[f.key] ?? ""}
                  inputMode={f.numeric ? "decimal" : undefined}
                  onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                  placeholder={f.key === "title" ? "e.g. Agrawal Real Estate Consultants" : ""}
                />
                {f.url && form[f.key] ? (
                  <SecureLink
                    href={form[f.key]!}
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 hover:underline"
                  >
                    <ExternalLink className="h-3 w-3" /> Open (URL concealed)
                  </SecureLink>
                ) : null}
              </div>
            ))}

            <div className="space-y-1">
              <Label>Lead close amount (₹)</Label>
              <Input
                inputMode="decimal"
                value={form.lead_close_amount ?? ""}
                onChange={(e) => setForm({ ...form, lead_close_amount: e.target.value.replace(/[^\d.]/g, "") })}
                placeholder="0"
              />
            </div>

            <div className="space-y-1">
              <Label>Pre-select assigned agent</Label>
              <NativeSelect
                value={form.assigned_agent_id ?? ""}
                onChange={(e) => setForm({ ...form, assigned_agent_id: e.target.value })}
              >
                <option value="">Pool (Unassigned / Open Pool)</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.role})
                  </option>
                ))}
              </NativeSelect>
            </div>

            <div className="space-y-1">
              <Label>Research status</Label>
              <NativeSelect
                value={form.research_status ?? "RESEARCHING"}
                onChange={(e) => setForm({ ...form, research_status: e.target.value })}
              >
                {RESEARCH_STATUSES.filter((s) => s !== "SENT").map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </NativeSelect>
            </div>

            <div className="space-y-1 sm:col-span-2">
              <Label>Research notes</Label>
              <Input
                value={form.research_notes ?? ""}
                onChange={(e) => setForm({ ...form, research_notes: e.target.value })}
                placeholder="Verified by phone · owner interested in a website"
              />
            </div>
          </div>

          <p className="rounded-lg bg-slate-50 px-2.5 py-2 text-[10px] leading-snug text-muted-foreground">
            Researching as {viewer.role}. On <strong>Send to SYS</strong> this row is inserted into the live leads table
            with a unique <code className="font-mono">lead_code</code> and both <code className="font-mono">call_status</code>{" "}
            and <code className="font-mono">lead_status</code> set to <strong>New</strong>, then removed from this queue.
          </p>
        </div>
      </Sheet>
    </div>
  );

  /* ---- inline row mutations (declared after render via closures above) ---- */
  async function assign(id: number, agentId: string) {
    setBusy(`row-${id}`);
    try {
      const res = await fetch("/api/research-leads", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, assigned_agent_id: agentId || null }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Assign failed");
      toast.success(agentId ? "Agent pre-selected" : "Assignment cleared");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Assign failed");
    } finally {
      setBusy(null);
    }
  }

  async function setStatus(id: number, status: string) {
    setBusy(`row-${id}`);
    try {
      const res = await fetch("/api/research-leads", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, research_status: status }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Update failed");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(null);
    }
  }
}
