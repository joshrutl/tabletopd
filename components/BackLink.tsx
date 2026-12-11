"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

/**
 * "Back" that really goes back when there is somewhere in this site to go back to (so the phone's
 * Back stack stays tidy and filters/scroll are restored), and otherwise opens the home page.
 * Arriving from another site, a bookmark or a fresh tab has no earlier page of ours: go home.
 */
export default function BackLink({ className, children }: { className?: string; children: React.ReactNode }) {
  const router = useRouter();
  const cameFromHere = () => {
    try {
      return window.history.length > 1 && document.referrer !== "" && new URL(document.referrer).origin === window.location.origin;
    } catch {
      return false;
    }
  };
  return (
    <Link
      href="/"
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // keep "open in new tab" working
        e.preventDefault();
        if (cameFromHere()) router.back();
        else router.push("/");
      }}
    >
      {children}
    </Link>
  );
}
