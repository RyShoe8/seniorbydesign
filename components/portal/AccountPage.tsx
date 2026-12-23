"use client";
import Image from "next/image";
import AccountSettings from "./AccountSettings";
import "./portal.css";
import "./portal-work.css";
import "@/components/brand/workspace-theme.css";
import "./portal-hotel.css";
import "./portal-simple.css";

/** Account settings for people who can't open the portal, such as staff who only manage the website. */
export default function AccountPage({ staff }: { staff: boolean }) {
  return <div className="portal-app portal-workspace portal-account-alone">
    <main className="portal-content">
      <Image src="/images/sbd-logo-transparent.png" alt="Senior By Design" width={150} height={52} style={{ height: "auto" }} />
      {staff && <a className="portal-back" href="/admin">Back to website administration</a>}
      <AccountSettings />
    </main>
  </div>;
}
