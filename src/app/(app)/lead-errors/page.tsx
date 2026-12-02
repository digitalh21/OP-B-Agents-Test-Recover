import { LeadErrorsPanel } from "@/components/staff/lead-errors-panel";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

export default async function LeadErrorsPage() {
  await requireStaffPage();
  await requireMenuAccess("lead-errors");
  return <LeadErrorsPanel />;
}
