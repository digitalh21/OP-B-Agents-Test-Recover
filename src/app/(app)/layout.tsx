import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { AppShell } from "@/components/app-shell";
import { SecurityGuard } from "@/components/shared/security-guard";
import { FeatureFlagsProvider } from "@/components/shared/feature-flags";
import { MaintenanceGate } from "@/components/shared/maintenance-gate";
import { getPublicFlags } from "@/lib/settings";
import { getImpersonatorId, getSessionUser } from "@/lib/auth";
import { displayUserId, getProfileExtras } from "@/lib/profile-locks";
import { navForRole } from "@/lib/rbac";
import { allLeadsCount, nichesForRole } from "@/lib/queries";
import { ensureSeed } from "@/lib/seed";
import { normalizeRole } from "@/lib/menu-visibility";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  await ensureSeed().catch(() => undefined);
  const user = await getSessionUser();
  if (!user) redirect("/login");

  // Management impersonation: session is the agent, the signed cookie holds
  // the original staff id — surface a "Return to Management Role" bar.
  const impersonatorId = await getImpersonatorId();
  let impersonatorName: string | null = null;
  // Short display ID for the banner ("Switched as Agent One (AGS-1003)"). Only
  // fetched when it is actually rendered, so normal requests pay nothing.
  const customUserId = impersonatorId
    ? displayUserId((await getProfileExtras(user.id).catch(() => null))?.customUserId, user.id)
    : null;
  if (impersonatorId) {
    const [staff] = await db
      .select({ name: users.name, role: users.role })
      .from(users)
      .where(eq(users.id, impersonatorId))
      .limit(1);
    if (staff) impersonatorName = staff.name;
  }

  // Agents only see niches marked "Visible to Agents"; staff always see all of them.
  // All three reads are independent — run them in ONE parallel round-trip
  // instead of sequentially (each is ~150ms to the Supabase pooler).
  const [{ visible: nicheRows }, flags, allTotal] = await Promise.all([
    nichesForRole(user.role),
    getPublicFlags(),
    allLeadsCount().catch(() => 0),
  ]);

  const navItems = navForRole(normalizeRole(user.role) as typeof user.role, { menuVisibility: flags.menuVisibility }).map((n) => ({ href: n.href, label: n.label, icon: n.icon }));

  return (
    /* SecurityGuard WRAPS the app: it provides the interaction context used
       by the live counter, the quota gate and the lead-open telemetry. */
    <FeatureFlagsProvider initial={flags}>
    <SecurityGuard role={user.role}>
    <MaintenanceGate role={user.role} bypass={Boolean(impersonatorName)}>
    <AppShell
      user={{ id: user.id, name: user.name, email: user.email, role: user.role, phone: user.phone, customUserId }}
      niches={nicheRows}
      allTotal={allTotal}
      navItems={navItems}
      impersonator={impersonatorName ? { name: impersonatorName } : null}
    >
      {children}
    </AppShell>
    </MaintenanceGate>
    </SecurityGuard>
    </FeatureFlagsProvider>
  );
}
