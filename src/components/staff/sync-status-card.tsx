"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Database, KeyRound, Loader2, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, SectionCard } from "@/components/ui/field";
import { cn } from "@/lib/utils";

/**
 * "Supabase & Environment Sync Status" — the first card in the Admin Control Panel.
 *
 * Shows when the last sync ran (IST), the live state of each dependency, and a
 * Sync Now button that POSTs /api/admin/sync-now: it re-validates every
 * environment variable, runs the idempotent schema/table sync against live
 * Supabase, probes the database, the Supabase Auth/REST gateway and Backblaze B2,
 * then stamps system_settings.last_synced_at.
 */

type SyncResult = {
  syncedAt: string;
  durationMs: number;
  schemaSync: { ok: boolean; ms: number; error: string | null };
  supabase: {
    db: { ok: boolean; ms: number | null; host: string | null; server: string | null; tables: number; poolMax: number; error: string | null };
    auth: { ok: boolean; ms: number | null; status: number | null; projectUrl: string | null; ref: string | null; error: string | null };
  };
  env: { ok: boolean; runtime: string; problems: string[]; databaseHost: string | null };
  b2: { ok: boolean; ms: number | null; bucket: string | null; region: string; error: string | null };
  problems: string[];
  healthy: boolean;
};

/** 02 Dec 2026, 03:00 PM IST */
export function formatIst(iso: string | null | undefined): string {
  if (!iso) return "Never synced";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Never synced";
  try {
    return new Intl.DateTimeFormat("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Kolkata",
      timeZoneName: "short",
    })
      .format(d)
      .replace(/\bIST\b/, "IST");
  } catch {
    return d.toISOString();
  }
}

function StatusBadge({ label, ok, detail }: { label: string; ok: boolean | null; detail?: string | null }) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border bg-white px-2.5 py-2">
      {ok === null ? (
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-slate-400" />
      ) : ok ? (
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
      ) : (
        <XCircle className="h-4 w-4 shrink-0 text-rose-600" />
      )}
      <div className="min-w-0">
        <p className="truncate text-[11px] font-bold">{label}</p>
        <p className="truncate text-[10px] text-muted-foreground" title={detail ?? undefined}>
          {detail ?? (ok === null ? "checking…" : ok ? "connected" : "failed")}
        </p>
      </div>
      <Badge variant={ok === null ? "muted" : ok ? "success" : "danger"} className="ml-auto shrink-0">
        {ok === null ? "—" : ok ? "OK" : "DOWN"}
      </Badge>
    </div>
  );
}

export function SyncStatusCard({ canEdit }: { canEdit: boolean }) {
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [result, setResult] = useState<SyncResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadStamp = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/sync-now", { cache: "no-store" });
      const json = (await res.json()) as { lastSyncedAt?: string | null };
      if (res.ok) setLastSyncedAt(json.lastSyncedAt ?? null);
    } catch {
      /* the card simply shows "Never synced" */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStamp();
  }, [loadStamp]);

  async function syncNow() {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/sync-now", { method: "POST" });
      const json = (await res.json()) as SyncResult & { error?: string };
      if (!res.ok) throw new Error(json.error ?? `Sync failed (${res.status})`);
      setResult(json);
      setLastSyncedAt(json.syncedAt);
      if (json.healthy) {
        toast.success(`Synced with live Supabase in ${(json.durationMs / 1000).toFixed(1)}s — everything healthy`);
      } else {
        toast.warning(`Sync completed in ${(json.durationMs / 1000).toFixed(1)}s with ${json.problems.length} issue(s)`, {
          description: json.problems.slice(0, 3).join(" · "),
          duration: 9000,
        });
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setBusy(false);
    }
  }

  const db = result?.supabase.db;
  const auth = result?.supabase.auth;
  const b2 = result?.b2;
  const env = result?.env;

  return (
    <SectionCard
      title="Supabase & Environment Sync Status"
      icon={<RefreshCw className="h-3.5 w-3.5" />}
      action={
        <div className="flex items-center gap-2">
          <span className={cn("text-[11px] font-semibold", lastSyncedAt ? "text-slate-700" : "text-muted-foreground")}>
            Last Sync: {loading ? "…" : formatIst(lastSyncedAt)}
          </span>
          <Button size="xs" disabled={busy || !canEdit} onClick={() => void syncNow()}>
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
            Sync Now
          </Button>
        </div>
      }
    >
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <StatusBadge
          label="Supabase DB"
          ok={db ? db.ok : null}
          detail={db ? `${db.host ?? "?"} · ${db.tables} tables · ${db.ms}ms · pool ${db.poolMax}` : "run Sync Now to probe"}
        />
        <StatusBadge
          label="Auth (Supabase gateway)"
          ok={auth ? auth.ok : null}
          detail={auth ? `${auth.projectUrl ?? "no URL"}${auth.ms !== null ? ` · ${auth.ms}ms` : ""}` : "run Sync Now to probe"}
        />
        <StatusBadge
          label="Env Variables"
          ok={env ? env.ok : null}
          detail={env ? `${env.runtime} runtime · ${env.problems.length} problem(s)` : "run Sync Now to validate"}
        />
        <StatusBadge
          label="Backblaze B2"
          ok={b2 ? b2.ok : null}
          detail={b2 ? `${b2.bucket ?? "?"} · ${b2.region}${b2.ms !== null ? ` · ${b2.ms}ms` : ""}` : "run Sync Now to authorize"}
        />
      </div>

      {result ? (
        <div className="mt-2 space-y-1.5">
          <p className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <Database className="h-3.5 w-3.5" />
            Schema sync:{" "}
            <Badge variant={result.schemaSync.ok ? "success" : "danger"}>
              {result.schemaSync.ok ? `idempotent migration OK in ${result.schemaSync.ms}ms` : "failed"}
            </Badge>
            <KeyRound className="h-3.5 w-3.5" />
            Total duration <strong className="tabular-nums text-slate-700">{(result.durationMs / 1000).toFixed(1)}s</strong>
            <ShieldCheck className="h-3.5 w-3.5" />
            {result.healthy ? "No configuration problems" : `${result.problems.length} problem(s)`}
          </p>
          {result.schemaSync.error ? (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[10px] text-rose-800">{result.schemaSync.error}</p>
          ) : null}
          {result.problems.length > 0 ? (
            <ul className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2">
              {result.problems.slice(0, 8).map((p) => (
                <li key={p} className="flex gap-1.5 text-[10px] leading-snug text-amber-900">
                  <span aria-hidden="true">•</span>
                  <span className="min-w-0 break-words">{p}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : (
        <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
          Press <strong>Sync Now</strong> to re-validate every environment variable, run the idempotent schema/table sync
          against live Supabase, probe the database, the Auth gateway and Backblaze B2, and stamp the sync time. The sync
          is non-destructive — it never drops a column or overwrites a setting you chose.
        </p>
      )}
    </SectionCard>
  );
}
