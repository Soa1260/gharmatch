import type { Metadata } from "next";
import Link from "next/link";
import { EmergencyStrip } from "@/components/site/EmergencyStrip";

export const metadata: Metadata = { title: "Report received", robots: { index: false } };

/** Where a reporter lands when their report puts a hold on what they were looking at. */
export default function ReportReceived() {
  return (
    <main className="mx-auto max-w-2xl px-6 pb-28 pt-32">
      <p className="index">Safety report</p>
      <h1 className="display mt-4 text-5xl sm:text-7xl">We have your report.</h1>
      <p role="status" className="mt-6 max-w-lg text-[15px] leading-relaxed text-soft">
        Thank you. We review safety reports first. What you reported is now hidden while we check it. A hold is a
        precaution, not a finding. You do not need to send the report again.
      </p>
      <p className="mt-8 text-sm text-danger">If you are in danger, call now. Gharmatch is not an emergency or police service.</p>
      <EmergencyStrip className="mt-3" />
      <div className="mt-10 flex flex-wrap gap-3">
        <Link href="/listings" className="inline-flex h-11 items-center rounded-full bg-text px-6 text-sm font-medium text-void">Browse homes</Link>
        <Link href="/dashboard" className="inline-flex h-11 items-center rounded-full border border-line-strong px-6 text-sm">Go to dashboard</Link>
      </div>
    </main>
  );
}
