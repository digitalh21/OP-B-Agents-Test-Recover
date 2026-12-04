import { AgentProfileView } from "@/components/agent/agent-profile-view";
import { requireAgentPage } from "@/lib/auth";
import { requireMenuAccess } from "@/lib/menu-guard";

export const dynamic = "force-dynamic";

export default async function AgentProfilePage() {
  await requireAgentPage();
  await requireMenuAccess("agent-profile");
  return <AgentProfileView />;
}
