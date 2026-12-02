import { NicheManagerPanel } from "@/components/staff/niche-manager-panel";
import { requireStaffPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

export default async function NichesPage() {
  await requireStaffPage();
  await requireMenuAccess("niches");
  return <NicheManagerPanel />;
}
