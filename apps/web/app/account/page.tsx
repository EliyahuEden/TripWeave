import type { Metadata } from "next";
import { AccountLinks } from "./account-links";

export const metadata: Metadata = {
  title: "Account access | TripWeave",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function AccountPage() {
  return <AccountLinks />;
}
