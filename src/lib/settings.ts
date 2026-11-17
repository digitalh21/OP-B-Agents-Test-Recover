import { sql } from "drizzle-orm";
import { db } from "@/db";
import { ensureTables } from "@/db/bootstrap";

export const SETTING_KEYS = {
  showHistoryToAgent: "show_history_to_agent",
  /** Click Quota restriction system master switch (off = unlimited clicks). */
  clickQuotaEnabled: "click_quota_enabled",
  /**
   * System-wide daily click quota (requested schema: daily_click_quota INT DEFAULT 50).
   * Fallback for agents without a per-user users.daily_click_quota. 0 = unlimited.
   */
  dailyClickQuota: "daily_click_quota",
  /** <SecureLink> router-based navigation (no URL preview on hover). */
  secureLinkEnabled: "secure_link_enabled",
  /** PhonePe-style banking security guard (right-click / devtools / selection). */
  securityGuardEnabled: "security_guard_enabled",
  /** Live click counter + session timer + quota indicator in the header. */
  liveActivityEnabled: "live_activity_enabled",
  /** Non-skippable maintenance / holiday / greeting popup. */
  popupEnabled: "popup_enabled",
  popupType: "popup_type",
  popupTitle: "popup_title",
  popupMessage: "popup_message",
  /** Lead status picker in the agent lead modal: 'buttons' (chip group) or 'dropdown'. */
  leadStatusDisplayMode: "lead_status_display_mode",
} as const;

/**
 * Requested-schema aliases: the wide system_settings spec names map onto the
 * canonical keys above, and companion tooling reads the maintenance_* keys.
 * Writing a canonical key also writes its aliases (in setSetting) so external
 * tools querying the wide shape (view: system_settings_singleton) stay in sync.
 */
export const SETTING_ALIASES: Record<string, string[]> = {
  [SETTING_KEYS.secureLinkEnabled]: ["hover_url_concealment_enabled"],
  [SETTING_KEYS.securityGuardEnabled]: ["banking_security_enabled"],
  [SETTING_KEYS.liveActivityEnabled]: ["live_activity_tracking_enabled"],
  [SETTING_KEYS.popupEnabled]: ["maintenance_popup_enabled"],
  [SETTING_KEYS.popupTitle]: ["maintenance_title"],
  [SETTING_KEYS.popupMessage]: ["maintenance_message"],
};

type Defaults = Record<string, string>;

const DEFAULTS: Defaults = {
  [SETTING_KEYS.showHistoryToAgent]: "true",
  [SETTING_KEYS.clickQuotaEnabled]: "true",
  [SETTING_KEYS.dailyClickQuota]: "50",
  [SETTING_KEYS.secureLinkEnabled]: "true",
  [SETTING_KEYS.securityGuardEnabled]: "true",
  [SETTING_KEYS.liveActivityEnabled]: "true",
  [SETTING_KEYS.popupEnabled]: "false",
  [SETTING_KEYS.popupType]: "maintenance",
  [SETTING_KEYS.popupTitle]: "System Maintenance",
  [SETTING_KEYS.popupMessage]: "Our CRM is undergoing scheduled maintenance.",
  [SETTING_KEYS.leadStatusDisplayMode]: "dropdown",
};

let cache: { values: Defaults; at: number } | null = null;
const TTL_MS = 5_000;

export function invalidateSettings() {
  cache = null;
}

export async function getSettings(): Promise<Defaults> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.values;
  const values: Defaults = { ...DEFAULTS };
  try {
    const rows = await db.execute<{ key: string; value: string }>(
      sql`select key, value from system_settings`,
    );
    for (const row of rows.rows) values[row.key] = row.value;
  } catch {
    // table not provisioned yet
  }
  cache = { values, at: Date.now() };
  return values;
}

export async function getSetting(key: string): Promise<string> {
  const all = await getSettings();
  return all[key] ?? DEFAULTS[key] ?? "";
}

export async function getBoolSetting(key: string): Promise<boolean> {
  return (await getSetting(key)) === "true";
}

/** Agents may see past-agent audit history only when this is enabled. */
export async function agentHistoryVisible(): Promise<boolean> {
  return getBoolSetting(SETTING_KEYS.showHistoryToAgent);
}

/** Admin switch: when false, the Click Quota is not enforced (unlimited). */
export async function clickQuotaEnabled(): Promise<boolean> {
  return getBoolSetting(SETTING_KEYS.clickQuotaEnabled);
}

/**
 * System-wide daily click quota fallback (requested schema default: 50).
 * Returns null (= unlimited) when the stored value is 0/invalid-by-design-off,
 * and 50 when unset/unparseable so a fresh install matches the spec.
 */
export async function getDailyClickQuotaDefault(): Promise<number | null> {
  const raw = Number.parseInt((await getSetting(SETTING_KEYS.dailyClickQuota)) || "50", 10);
  if (Number.isNaN(raw) || raw === 0) return null;
  return Math.max(1, Math.min(100000, raw));
}

export type LeadStatusDisplayMode = "buttons" | "dropdown";

export async function getLeadStatusDisplayMode(): Promise<LeadStatusDisplayMode> {
  return (await getSetting(SETTING_KEYS.leadStatusDisplayMode)) === "buttons" ? "buttons" : "dropdown";
}

export type PopupType = "maintenance" | "holiday" | "greeting";

export type PublicFlags = {
  clickQuota: boolean;
  /** system-wide daily click quota fallback (null = unlimited) */
  dailyClickQuota: number | null;
  secureLinks: boolean;
  securityGuard: boolean;
  liveActivity: boolean;
  leadStatusDisplayMode: LeadStatusDisplayMode;
  popup: { enabled: boolean; type: PopupType; title: string; message: string };
};

/** Non-sensitive flags every signed-in browser needs (client feature toggles). */
export async function getPublicFlags(): Promise<PublicFlags> {
  const s = await getSettings();
  const on = (k: string) => s[k] === "true";
  const type = (["maintenance", "holiday", "greeting"].includes(s[SETTING_KEYS.popupType] ?? "")
    ? s[SETTING_KEYS.popupType]
    : "maintenance") as PopupType;
  const quotaRaw = Number.parseInt(s[SETTING_KEYS.dailyClickQuota] ?? "50", 10);
  return {
    clickQuota: on(SETTING_KEYS.clickQuotaEnabled),
    dailyClickQuota: Number.isNaN(quotaRaw) || quotaRaw === 0 ? null : Math.max(1, Math.min(100000, quotaRaw)),
    secureLinks: on(SETTING_KEYS.secureLinkEnabled),
    securityGuard: on(SETTING_KEYS.securityGuardEnabled),
    liveActivity: on(SETTING_KEYS.liveActivityEnabled),
    leadStatusDisplayMode: s[SETTING_KEYS.leadStatusDisplayMode] === "buttons" ? "buttons" : "dropdown",
    popup: {
      enabled: on(SETTING_KEYS.popupEnabled),
      type,
      title: s[SETTING_KEYS.popupTitle] ?? "",
      message: s[SETTING_KEYS.popupMessage] ?? "",
    },
  };
}

export async function setSetting(key: string, value: string, updatedBy: string) {
  await ensureTables();
  // Canonical key + requested-schema aliases (maintenance_*, etc.) stay in sync.
  const keys = [key, ...(SETTING_ALIASES[key] ?? [])];
  for (const k of keys) {
    await db.execute(sql`
      insert into system_settings (key, value, updated_by, updated_at)
      values (${k}, ${value}, ${updatedBy}, now())
      on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()
    `);
  }
  invalidateSettings();
}
