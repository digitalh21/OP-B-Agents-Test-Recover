import { redirect } from "next/navigation";
import { LeadSheet } from "@/components/agent/lead-sheet";
import { getSessionUser } from "@/lib/auth";
import { canAccessLeadsheet } from "@/lib/rbac";
import { getPublicFlags } from "@/lib/settings";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

/**
 * Leadsheet — Management/Admin by default.
 *
 * Visibility is driven by the Admin Control Panel setting
 * `leadsheet_allowed_roles`. The guard is enforced HERE (not just by hiding the
 * nav link) and again in GET /api/my-leads, so the page cannot be reached by
 * typing the URL when the Admin has revoked the role.
 */
export default async function LeadSheetPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  await requireMenuAccess("lead-sheet");
  const flags = await getPublicFlags();
  if (!canAccessLeadsheet(user.role, flags.leadsheetRoles)) redirect("/dashboard");
  return <LeadSheet role={user.role} />;
}
