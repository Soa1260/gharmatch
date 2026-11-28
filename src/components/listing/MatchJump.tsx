"use client";

import { useEffect, useState } from "react";

/**
 * Phones only. On a narrow screen the match panel sits below all the home's details, so this bar keeps the price
 * in view and jumps straight to it. It goes away once the panel is reached, so it never covers the form.
 */
export function MatchJump({ targetId, price, unit }: { targetId: string; price: string; unit: string }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    let frame = 0;
    const check = () => {
      const target = document.getElementById(targetId);
      setShow(Boolean(target) && target!.getBoundingClientRect().top > window.innerHeight - 96);
    };
    const onChange = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(check);
    };
    onChange();
    window.addEventListener("scroll", onChange, { passive: true });
    window.addEventListener("resize", onChange);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onChange);
      window.removeEventListener("resize", onChange);
    };
  }, [targetId]);

  if (!show) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-4 border-t border-line bg-void/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden">
      <p className="min-w-0 font-mono text-lg leading-tight">
        {price}
        <span className="block text-xs text-faint">{unit}</span>
      </p>
      <a href={`#${targetId}`} className="inline-flex h-12 shrink-0 items-center rounded-full bg-text px-6 text-[15px] font-medium text-void">
        See your fit
      </a>
    </div>
  );
}
