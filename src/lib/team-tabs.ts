/**
 * Team & Payouts hub tab identifiers.
 *
 * Deliberately NOT a "use client" module: the /agents server component needs to
 * validate ?tab= before rendering, and Next.js forbids calling a function that
 * lives in a client module from the server. Both the page and the client hub
 * import from here, so there is one definition.
 */
export type TeamTab = "agents" | "commission" | "slabs";

const VALID: readonly TeamTab[] = ["agents", "commission", "slabs"];

export function isTeamTab(value: unknown): value is TeamTab {
  return typeof value === "string" && (VALID as readonly string[]).includes(value);
}

/** Normalizes an arbitrary ?tab= value, defaulting to the directory tab. */
export function toTeamTab(value: unknown): TeamTab {
  return isTeamTab(value) ? value : "agents";
}
