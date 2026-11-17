import { sql } from "drizzle-orm";
import { db } from "@/db";
import { authorize, b2Configured } from "@/lib/b2";
import { describeDatabaseUrl } from "@/lib/db-url";

export const dynamic = "force-dynamic";

/** Sanitized database target for driver/host reporting (never throws). */
function dbTarget() {
  const target = describeDatabaseUrl(process.env.DATABASE_URL);
  return { host: target.host, isSupabase: target.isSupabase, database: target.database };
}

const set = (k: string) => typeof process.env[k] === "string" && process.env[k]!.trim().length > 0;

export async function GET() {
  const target = dbTarget();
  let dbStatus = "down";
  let latencyMs: number | null = null;
  try {
    const t0 = Date.now();
    await db.execute(sql`select 1`);
    latencyMs = Date.now() - t0;
    dbStatus = "up";
  } catch {
    dbStatus = "down";
  }

  const b2Auth = b2Configured() ? await authorize() : null;
  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const supabaseHost = (() => {
    try {
      return new URL(supabaseUrl).hostname;
    } catch {
      return null;
    }
  })();
  const supabaseRef = supabaseHost?.replace(/\.supabase\.co$/, "") ?? null;
  // Effective (sanitized) DB host — direct db.<ref> hosts are routed via the pooler.
  const dbMatchesSupabase = Boolean(supabaseRef && target.host.includes(supabaseRef)) || target.host.includes("pooler.supabase.com");

  return Response.json({
    ok: dbStatus === "up" && b2Configured(),
    service: "auto-growth-systems",
    brand: "Auto Growth Systems",
    database: {
      status: dbStatus,
      latencyMs,
      host: target.host,
      database: target.database,
      /** true only when DATABASE_URL points at a Supabase host */
      driver: target.isSupabase ? "supabase-postgres" : "postgres",
      isSupabase: target.isSupabase,
    },
    supabase: {
      urlHost: supabaseHost,
      projectRef: supabaseRef,
      matchesDatabase: dbMatchesSupabase,
      anonKeySet: set("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
      serviceRoleKeySet: set("SUPABASE_SERVICE_ROLE_KEY"),
      poolerRegion: (process.env.SUPABASE_POOLER_REGION ?? "").trim() || null,
      /** raw value may be mis-pasted (e.g. project ref) — app normalizes invalid values to aws-0 */
      poolerPrefixRaw: (process.env.SUPABASE_POOLER_PREFIX ?? "").trim() || null,
      effectivePoolerHost: target.host.includes("pooler.supabase.com") ? target.host : null,
    },
    auth: {
      authSecretSet: set("AUTH_SECRET"),
      authSecretStrong: (process.env.AUTH_SECRET ?? "").length >= 16,
    },
    env: {
      DATABASE_URL: set("DATABASE_URL"),
      AUTH_SECRET: set("AUTH_SECRET"),
      NEXT_PUBLIC_SUPABASE_URL: set("NEXT_PUBLIC_SUPABASE_URL"),
      NEXT_PUBLIC_SUPABASE_ANON_KEY: set("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
      SUPABASE_SERVICE_ROLE_KEY: set("SUPABASE_SERVICE_ROLE_KEY"),
      B2_KEY_ID: set("B2_KEY_ID"),
      B2_APP_KEY: set("B2_APP_KEY"),
      B2_BUCKET: set("B2_BUCKET"),
      B2_PUBLIC_URL: set("B2_PUBLIC_URL"),
      B2_REGION: set("B2_REGION"),
      B2_S3_REGION: set("B2_S3_REGION"),
    },
    storage: {
      driver: b2Configured() ? "backblaze-b2" : "postgres-fallback",
      bucket: process.env.B2_BUCKET ?? null,
      region: b2Auth?.s3Host.replace("s3.", "").replace(".backblazeb2.com", "") ?? null,
      s3Host: b2Auth?.s3Host ?? null,
      downloadUrl: b2Auth?.downloadUrl ?? null,
      authorizeOk: Boolean(b2Auth),
      configured: b2Configured(),
      publicUrlConfigured: set("B2_PUBLIC_URL"),
      imgur: "removed",
    },
  });
}
