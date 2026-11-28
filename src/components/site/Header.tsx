"use client";

import { AnimatePresence, m } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { duration, ease } from "@/lib/motion";
import { LogoMark } from "./LogoMark";

const links = [
  { href: "/listings", label: "Browse homes" },
  { href: "/#how", label: "How it works" },
  { href: "/safety", label: "Safety" },
  { href: "/blog", label: "Updates" },
];

const POST_HREF = "/listings/new";

/**
 * Plain full-width bar with a hairline. "Post your home" is the one filled button, because landlords are
 * the supply the whole site depends on. Signed-out visitors are sent to sign in and then straight to the form.
 * On phones the links open as a full-screen list and the button stays visible in the bar.
 */
export function Header() {
  const [open, setOpen] = useState(false);
  // null while unknown, so neither "Sign in" nor "Dashboard" flashes the wrong way round.
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const pathname = usePathname();

  useEffect(() => {
    let live = true;
    fetch("/api/me/status", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { signedIn?: boolean }) => live && setSignedIn(Boolean(d.signedIn)))
      .catch(() => live && setSignedIn(false));
    return () => {
      live = false;
    };
  }, [pathname]);

  // While the phone menu is open the page behind it stays put. Escape, or widening the window, closes the menu.
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    const wide = window.matchMedia("(min-width: 1024px)");
    const onWide = () => wide.matches && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    wide.addEventListener("change", onWide);
    document.addEventListener("keydown", onKey);
    return () => {
      root.style.overflow = before;
      wide.removeEventListener("change", onWide);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const accountLink = signedIn ? { href: "/dashboard", label: "Dashboard" } : { href: "/signin", label: "Sign in" };

  return (
    <header className="fixed inset-x-0 top-0 z-40 border-b border-line bg-void/90 backdrop-blur-md">
      <nav aria-label="Main" className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
        <Link href="/" className="font-display flex items-center gap-2.5 py-2 text-xl font-semibold tracking-tight" onClick={() => setOpen(false)}>
          <LogoMark size={30} />
          <span>gharmatch<span className="text-lamp">.</span></span>
        </Link>
        <ul className="hidden items-center gap-8 text-sm text-soft lg:flex">
          {links.map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="transition-colors hover:text-text">{l.label}</Link>
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-2 sm:gap-3">
          {signedIn === null ? (
            <span className="hidden w-14 sm:block" aria-hidden />
          ) : (
            <Link href={accountLink.href} className="hidden px-2 text-sm text-soft transition-colors hover:text-text sm:block">
              {accountLink.label}
            </Link>
          )}
          <Link
            href={POST_HREF}
            onClick={() => setOpen(false)}
            className="inline-flex h-10 items-center rounded-full bg-lamp px-4 text-sm font-medium text-void transition-colors hover:bg-[#f6c488]"
          >
            Post your home
          </Link>
          <button
            type="button"
            aria-expanded={open}
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((o) => !o)}
            className="grid size-10 place-items-center rounded-full border border-line lg:hidden"
          >
            <span className="font-mono text-xs">{open ? "×" : "☰"}</span>
          </button>
        </div>
      </nav>
      <AnimatePresence>
        {open ? (
          <m.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0, transition: { duration: duration.base, ease: ease.out } }}
            exit={{ opacity: 0, transition: { duration: duration.quick } }}
            className="h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain border-t border-line bg-void px-6 pb-8 pt-4 lg:hidden"
          >
            <ul className="space-y-1">
              {[...links, ...(signedIn === null ? [] : [accountLink]), { href: "/help", label: "Need help now" }].map((l) => (
                <li key={l.href}>
                  <Link
                    href={l.href}
                    onClick={() => setOpen(false)}
                    className={`font-display block py-3 text-3xl font-semibold tracking-tight ${l.href === "/help" ? "text-danger" : ""}`}
                  >
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </m.div>
        ) : null}
      </AnimatePresence>
    </header>
  );
}
