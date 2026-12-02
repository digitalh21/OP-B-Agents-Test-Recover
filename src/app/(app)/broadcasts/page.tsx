import { BroadcastsPanel } from "@/components/staff/broadcasts-panel";
import { BroadcastScheduler } from "@/components/staff/broadcast-scheduler";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

export default async function BroadcastsPage() {
  await requireStaffPage();
  await requireMenuAccess("broadcasts");
  return (
    <div className="space-y-4">
      <BroadcastsPanel />
      {/* Always-visible scheduler: date/time pickers, multi-date campaigns, drip
          sequences and the Scheduled & Drip Queue. */}
      <BroadcastScheduler />
    </div>
  );
}
