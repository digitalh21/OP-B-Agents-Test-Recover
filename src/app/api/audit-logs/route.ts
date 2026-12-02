import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { adminAuditLogs, auditLogs, leads, profileActivityLogs, users } from "@/db/schema";
import { fail, handleError, ok, parseIntOr } from "@/lib/api";
import { logAdminAudit } from "@/lib/activity-log";
import { ensureTables } from "@/db/bootstrap";
import { asUserId, requireStaff } from "@/lib/auth";
import { ensureSeed } from "@/lib/seed";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await ensureSeed();
    await requireStaff();
    const url = new URL(request.url);
    const page = parseIntOr(url.searchParams.get("page"), 1);
    const pageSize = Math.min(parseIntOr(url.searchParams.get("pageSize"), 50), 200);
    const leadId = parseIntOr(url.searchParams.get("leadId"), 0);
    const actorId = asUserId(url.searchParams.get("actorId"));
    // Multi-select "Choose User": any of the selected actors match.
    const actorIds = url.searchParams
      .getAll("actorIds")
      .flatMap((v) => v.split(","))
      .map((v) => asUserId(v.trim()))
      .filter((v): v is string => Boolean(v));
    const action = url.searchParams.get("action") ?? "";
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";

    const filters = [];
    if (leadId) filters.push(eq(auditLogs.leadId, leadId));
    if (actorId) filters.push(eq(auditLogs.actorId, actorId));
    if (actorIds.length) filters.push(inArray(auditLogs.actorId, actorIds));
    if (action && action !== "ALL") filters.push(eq(auditLogs.action, action));
    // Inclusive date range for the Clear Audit History preview and filtering.
    const fromDate = from ? new Date(from) : null;
    const toDate = to ? new Date(to) : null;
    if (fromDate && !Number.isNaN(fromDate.getTime())) filters.push(sql`${auditLogs.createdAt} >= ${fromDate}`);
    if (toDate && !Number.isNaN(toDate.getTime())) filters.push(sql`${auditLogs.createdAt} <= ${toDate}`);

    const where = filters.length ? and(...filters) : undefined;

    const [rows, totalRow, actions, summary] = await Promise.all([
      db
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          detail: auditLogs.detail,
          meta: auditLogs.meta,
          createdAt: auditLogs.createdAt,
          leadId: auditLogs.leadId,
          businessName: leads.businessName,
          actorId: auditLogs.actorId,
          actorName: users.name,
          actorRole: auditLogs.actorRole,
        })
        .from(auditLogs)
        .leftJoin(users, eq(users.id, auditLogs.actorId))
        .leftJoin(leads, eq(leads.id, auditLogs.leadId))
        .where(where)
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db.select({ value: count() }).from(auditLogs).where(where),
      db
        .select({ action: auditLogs.action, value: count() })
        .from(auditLogs)
        .groupBy(auditLogs.action)
        .orderBy(sql`count(*) desc`)
        .limit(25),
      db
        .select({
          today: sql<number>`count(*) filter (where ${auditLogs.createdAt} > now() - interval '24 hours')::int`,
          total: sql<number>`count(*)::int`,
        })
        .from(auditLogs),
    ]);

    return ok({
      rows,
      page,
      pageSize,
      total: Number(totalRow[0]?.value ?? 0),
      totalPages: Math.max(1, Math.ceil(Number(totalRow[0]?.value ?? 0) / pageSize)),
      actions: actions.map((a) => ({ action: a.action, count: Number(a.value) })),
      summary: { today: Number(summary[0]?.today ?? 0), total: Number(summary[0]?.total ?? 0) },
    });
  } catch (error) {
    return handleError(error);
  }
}

/**
 * DELETE — remove audit HISTORY rows only.
 *
 * Body: { ids?: number[]; from?: string; to?: string; actions?: string[];
 *         actorId?: string; sources?: Array<"audit_logs"|"admin_audit_logs"|"profile_activity_logs">;
 *         preview?: boolean }
 *
 * This touches log tables and NOTHING else: no lead, profile, balance, lock or
 * status is read or written, so purging history can never undo real data.
 *
 * A tombstone row describing the purge (criteria, per-table counts, actor, IP) is
 * written to admin_audit_logs FIRST. The tombstone lives in the same table an
 * Admin can purge, so this records intent and scope rather than being absolutely
 * tamper-proof — true immutability needs a storage-level write-once policy, which
 * is a Supabase/Postgres grant decision, not an application one.
 */
export async function DELETE(request: Request) {
  try {
    await ensureTables();
    const admin = await requireStaff();
    if (admin.role !== "ADMIN") return fail("Only an Administrator can delete audit history", 403);

    const body = (await request.json().catch(() => ({}))) as {
      ids?: unknown;
      from?: string;
      to?: string;
      actions?: unknown;
      actorId?: string;
      actorIds?: unknown;
      sources?: unknown;
      preview?: boolean;
    };

    const ALL_SOURCES = ["audit_logs", "admin_audit_logs", "profile_activity_logs"] as const;
    const requested = Array.isArray(body.sources) ? body.sources.filter((x): x is (typeof ALL_SOURCES)[number] => (ALL_SOURCES as readonly string[]).includes(String(x))) : [];
    const sources = requested.length ? requested : (["audit_logs"] as Array<(typeof ALL_SOURCES)[number]>);

    const ids = Array.isArray(body.ids) ? body.ids.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0) : [];
    const actions = Array.isArray(body.actions)
      ? body.actions.map((a) => String(a).trim()).filter((a) => a && a !== "ALL")
      : [];
    const actorId = asUserId(body.actorId);
    const actorIds = Array.isArray(body.actorIds)
      ? body.actorIds.map((v) => asUserId(String(v))).filter((v): v is string => Boolean(v))
      : [];
    const fromDate = body.from ? new Date(body.from) : null;
    const toDate = body.to ? new Date(body.to) : null;
    if (body.from && (!fromDate || Number.isNaN(fromDate.getTime()))) return fail("From Date is not valid", 422);
    if (body.to && (!toDate || Number.isNaN(toDate.getTime()))) return fail("To Date is not valid", 422);
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) return fail("From Date must not be after To Date", 422);
    if (ids.length === 0 && !fromDate && !toDate && actions.length === 0 && !actorId && actorIds.length === 0) {
      return fail("Choose rows, a date range, action types or a user — refusing to purge the entire history with no criteria", 422);
    }

    // Per-table WHERE clause built from the same criteria.
    const whereFor = (t: { id: PgColumn; action: PgColumn; createdAt: PgColumn; actor: PgColumn }) => {
      const conds = [];
      if (ids.length) conds.push(inArray(t.id, ids));
      if (actions.length) conds.push(inArray(t.action, actions));
      if (actorId) conds.push(eq(t.actor, actorId));
      if (actorIds.length) conds.push(inArray(t.actor, actorIds));
      if (fromDate) conds.push(sql`${t.createdAt} >= ${fromDate}`);
      if (toDate) conds.push(sql`${t.createdAt} <= ${toDate}`);
      return conds.length ? and(...conds) : undefined;
    };

    const targets = [
      { name: "audit_logs" as const, table: auditLogs, cols: { id: auditLogs.id, action: auditLogs.action, createdAt: auditLogs.createdAt, actor: auditLogs.actorId } },
      { name: "admin_audit_logs" as const, table: adminAuditLogs, cols: { id: adminAuditLogs.id, action: adminAuditLogs.action, createdAt: adminAuditLogs.createdAt, actor: adminAuditLogs.adminId } },
      { name: "profile_activity_logs" as const, table: profileActivityLogs, cols: { id: profileActivityLogs.id, action: profileActivityLogs.action, createdAt: profileActivityLogs.createdAt, actor: profileActivityLogs.actorId } },
    ].filter((t) => sources.includes(t.name));

    // Preview counts first — the UI shows these before anything is removed.
    const counts: Record<string, number> = {};
    for (const t of targets) {
      const [row] = await db.select({ n: count() }).from(t.table).where(whereFor(t.cols));
      counts[t.name] = Number(row?.n ?? 0);
    }
    const total = Object.values(counts).reduce((a, b) => a + b, 0);

    if (body.preview) return ok({ preview: true, counts, total, sources });
    if (total === 0) return ok({ deleted: 0, counts, total, sources, note: "Nothing matched those criteria" });

    // Tombstone BEFORE deleting, so the purge itself is on the record.
    await logAdminAudit({
      admin: { id: admin.id, name: admin.name, role: admin.role },
      action: "AUDIT_HISTORY_PURGED",
      targetType: "audit_history",
      targetId: sources.join(","),
      detail: `Purged ${total} audit history row(s) from ${sources.join(", ")}`,
      meta: {
        counts,
        total,
        criteria: {
          ids: ids.slice(0, 200),
          actions,
          actorId: actorId ?? null,
          actorIds,
          from: fromDate ? fromDate.toISOString() : null,
          to: toDate ? toDate.toISOString() : null,
        },
      },
      request,
    });

    for (const t of targets) {
      await db.delete(t.table).where(whereFor(t.cols));
    }

    return ok({ deleted: total, counts, total, sources, tombstone: "AUDIT_HISTORY_PURGED" });
  } catch (error) {
    return handleError(error);
  }
}
