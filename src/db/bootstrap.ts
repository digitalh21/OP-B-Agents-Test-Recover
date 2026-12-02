import { sql } from "drizzle-orm";
import { db } from "@/db";
import { BOOTSTRAP_SQL } from "@/db/bootstrap-sql";

let applied: Promise<void> | null = null;

/**
 * Ensures every table and index exists.
 *
 * Runs once per process and is idempotent, so a brand-new Postgres or Supabase
 * project self-provisions on the first request instead of returning 500s.
 */
export async function ensureTables() {
  if (!applied) {
    applied = (async () => {
      // One-time migration: the legacy pipeline workflow table used to be
      // called "leads". Free that name for the strict 18-column lead sheet.
      const legacy = await db.execute(sql`
        select
          exists (select 1 from information_schema.columns
                  where table_schema = current_schema() and table_name = 'leads' and column_name = 'business_name') as legacy_leads,
          exists (select 1 from information_schema.tables
                  where table_schema = current_schema() and table_name = 'pipeline_leads') as has_pipeline
      `);
      const flags = legacy.rows[0] as { legacy_leads?: boolean; has_pipeline?: boolean } | undefined;
      if (flags?.legacy_leads && !flags?.has_pipeline) {
        await db.execute(sql.raw('ALTER TABLE "leads" RENAME TO "pipeline_leads"'));
      }

      const statements = BOOTSTRAP_SQL.split(";")
        .map((chunk) =>
          chunk
            .split("\n")
            .filter((line) => !line.trim().startsWith("--"))
            .join("\n")
            .trim(),
        )
        .filter(Boolean);

      // Execute in batches: 131 sequential round-trips to a remote (Supabase)
      // pooler cost ~22s on a cold process — the #1 login-speed killer.
      // Statements in a batch still run in order on the server, so table ->
      // index dependencies are preserved. If a batch fails, fall back to
      // one-by-one so the exact failing statement surfaces (and is reported).
      const BATCH_SIZE = 40;
      for (let i = 0; i < statements.length; i += BATCH_SIZE) {
        const batch = statements.slice(i, i + BATCH_SIZE);
        try {
          await db.execute(sql.raw(batch.join(";\n") + ";"));
        } catch {
          for (const statement of batch) {
            await db.execute(sql.raw(statement));
          }
        }
      }

      // Requested-schema extras that cannot live in BOOTSTRAP_SQL (its naive
      // ";" splitter would break $$ bodies): ticket_messages FK + alias sync.
      // Each is sent as ONE raw query, so internal semicolons are preserved.
      await db.execute(
        sql.raw(`
          DO $do$
          BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ticket_messages_ticket_fk') THEN
              ALTER TABLE "ticket_messages"
                ADD CONSTRAINT "ticket_messages_ticket_fk"
                FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE CASCADE;
            END IF;
          END $do$
        `),
      );
      await db.execute(
        sql.raw(`
          CREATE OR REPLACE FUNCTION sync_ticket_message_aliases() RETURNS trigger AS $fn$
          BEGIN
            IF NEW.sender_id IS NULL AND NEW.from_user_id IS NOT NULL THEN
              NEW.sender_id := NEW.from_user_id::text;
            ELSIF NEW.from_user_id IS NULL AND NEW.sender_id IS NOT NULL THEN
              BEGIN
                NEW.from_user_id := NEW.sender_id::uuid;
              EXCEPTION WHEN invalid_text_representation THEN
                NEW.from_user_id := NULL;
              END;
            END IF;
            IF NEW.message IS NULL THEN NEW.message := NEW.body; END IF;
            IF NEW.body IS NULL THEN NEW.body := NEW.message; END IF;
            RETURN NEW;
          END;
          $fn$ LANGUAGE plpgsql;
          DROP TRIGGER IF EXISTS ticket_messages_alias_sync ON "ticket_messages";
          CREATE TRIGGER ticket_messages_alias_sync
            BEFORE INSERT OR UPDATE ON "ticket_messages"
            FOR EACH ROW EXECUTE FUNCTION sync_ticket_message_aliases();
        `),
      );
    })().catch((error) => {
      applied = null;
      throw error;
    });
  }
  return applied;
}
