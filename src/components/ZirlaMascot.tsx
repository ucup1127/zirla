"use client";

import React from "react";

interface ZirlaMascotProps {
  size?: number;
  className?: string;
}

/**
 * Pure visual Zirla mascot face without any text beneath it.
 */
export function ZirlaMascot({ size = 88, className = "" }: ZirlaMascotProps) {
  return (
    <div
      style={{ width: size, height: size }}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[26%] bg-white border border-slate-200/80 shadow-sm ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/zirla-mascot.png"
        alt="Zirla"
        width={size}
        height={size}
        className="h-full w-full object-contain select-none pointer-events-none"
      />
    </div>
  );
}
