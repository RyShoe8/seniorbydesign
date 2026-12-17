import { notFound } from "next/navigation";
import AccountForm from "@/components/portal/AccountForm";
import AccountSettings from "@/components/portal/AccountSettings";
export const metadata = {
  title: "Your account | Senior By Design",
  robots: { index: false, follow: false },
};
export default async function Page({ params: routeParams }: { params: Promise<{ mode: string }> }) {
  const params = await routeParams;
  if (!["login", "reset", "accept", "change"].includes(params.mode)) notFound();
  if (params.mode === "change") return <AccountSettings />;
  return (
    <AccountForm
      mode={params.mode as "login" | "reset" | "accept" | "change"}
    />
  );
}
