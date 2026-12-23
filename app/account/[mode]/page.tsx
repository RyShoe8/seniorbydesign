import { notFound, redirect } from "next/navigation";
import AccountForm from "@/components/portal/AccountForm";
import AccountPage from "@/components/portal/AccountPage";
import { canAccessPortalPreview } from "@/lib/portal/access";
import { isStaff } from "@/lib/portal/policy";
import { currentActor } from "@/lib/portal/server";
export const metadata = {
  title: "Your account | Senior By Design",
  robots: { index: false, follow: false },
};
export default async function Page({ params: routeParams }: { params: Promise<{ mode: string }> }) {
  const params = await routeParams;
  if (!["login", "reset", "accept", "change"].includes(params.mode)) notFound();
  if (params.mode === "change") {
    const actor = await currentActor();
    if (!actor) redirect("/account/login");
    if (canAccessPortalPreview(actor)) redirect("/portal/account");
    return <AccountPage staff={isStaff(actor)} />;
  }
  return <AccountForm mode={params.mode as "login" | "reset" | "accept"} />;
}
