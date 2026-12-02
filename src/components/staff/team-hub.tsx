"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { Award, SlidersHorizontal, Users } from "lucide-react";
import { AgentsAdmin } from "@/components/staff/agents-admin";
import { CommissionPanel } from "@/components/staff/commission-panel";
import { AgentSlabsPanel } from "@/components/staff/agent-slabs-panel";
import { cn } from "@/lib/utils";
import { isTeamTab, type TeamTab } from "@/lib/team-tabs";

export { isTeamTab };
export type { TeamTab };

/**
 * Team & Payouts Management — one sidebar entry, three tabs.
 *
 * Replaces the separate "Agents & HR", "Commission & Bonus" and "Agent Slabs &
 * Quotas" nav items. The tab bar deliberately copies the Lead Pipeline switch
 * (same container padding, same rounded-t-lg pill, same blue-50/blue-700 active
 * state) so the two screens feel identical.
 *
 * Tabs are URL-driven (?tab=agents|commission|slabs) via router.replace, so the
 * active tab survives a refresh and is shareable, while switching never triggers
 * a document reload. Each panel keeps its own data fetching against live
 * Supabase and refreshes in place after a write.
 */

const TABS: Array<{ key: TeamTab; label: string; icon: typeof Users; hint: string }> = [
  { key: "agents", label: "Agents & HR", icon: Users, hint: "Directory, status controls, roles and quick actions" },
  { key: "commission", label: "Commission & Bonus", icon: Award, hint: "Commission structures, bonus allocations and payout history" },
  { key: "slabs", label: "Agent Slabs & Quotas", icon: SlidersHorizontal, hint: "Performance slabs, daily click quotas and lead limits" },
];

export function TeamHub({ initialTab = "agents", viewerRole }: { initialTab?: TeamTab; viewerRole?: string }) {
  const router = useRouter();
  const [tab, setTab] = useState<TeamTab>(isTeamTab(initialTab) ? initialTab : "agents");
  /** Bumped to force a remount, so a returning tab re-reads live Supabase. */
  const [nonce, setNonce] = useState(0);
  void setNonce;

  const select = useCallback(
    (next: TeamTab) => {
      setTab(next);
      // Reflect in the URL without a navigation/reload.
      router.replace(next === "agents" ? "/agents" : `/agents?tab=${next}`, { scroll: false });
    },
    [router],
  );

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  return (
    <div>
      {/* ---- tab bar: identical treatment to the Lead Pipeline switch ---- */}
      <div className="flex gap-1 overflow-x-auto border-b bg-white px-3 pt-2 sm:px-4 lg:px-6 thin-scroll">
        {TABS.map((t) => {
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => select(t.key)}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-t-lg px-3 py-2 text-xs font-semibold transition",
                active ? "bg-blue-50 text-blue-700" : "text-slate-500 hover:bg-slate-50",
              )}
            >
              <t.icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      <div className="px-3 pb-1 pt-2 sm:px-4 lg:px-6">
        <p className="text-[11px] text-muted-foreground">{TABS.find((t) => t.key === tab)?.hint}</p>
      </div>

      {/* Panels stay mounted-stateless: remounting on change forces a fresh read
          from Supabase so cross-tab edits are always visible. */}
      <div key={`${tab}-${nonce}`} className="p-3 sm:p-4 lg:p-6">
        {tab === "agents" ? <AgentsAdmin viewerRole={viewerRole} /> : null}
        {tab === "commission" ? <CommissionPanel /> : null}
        {tab === "slabs" ? <AgentSlabsPanel /> : null}
      </div>
    </div>
  );
}
