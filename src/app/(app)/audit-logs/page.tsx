import { AuditTrail } from "@/components/staff/audit-trail";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

export default async function AuditLogsPage() {
  await requireStaffPage();
  await requireMenuAccess("audit-logs");
  return <AuditTrail />;
}
