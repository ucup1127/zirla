"use client";

import React from "react";
import { getAvatarPreset, getInitials } from "@/lib/avatars";

interface AvatarBadgeProps {
  name: string;
  avatarBase64?: string;
  avatarPresetId?: string;
  size?: "sm" | "md" | "lg" | "xl";
  showStatusDot?: boolean;
  isOnline?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarBadgeProps["size"]>, string> = {
  sm: "w-10 h-10 text-xs",
  md: "w-11 h-11 text-sm",
  lg: "w-12 h-12 text-sm",
  xl: "w-24 h-24 text-2xl",
};

const DOT_CLASSES: Record<NonNullable<AvatarBadgeProps["size"]>, string> = {
  sm: "w-2.5 h-2.5 right-0 bottom-0",
  md: "w-3 h-3 right-0 bottom-0",
  lg: "w-3 h-3 right-0 bottom-0",
  xl: "w-5 h-5 right-1 bottom-1",
};

export function AvatarBadge({
  name,
  avatarBase64,
  avatarPresetId,
  size = "lg",
  showStatusDot = false,
  isOnline = false,
  className = "",
}: AvatarBadgeProps) {
  const preset = getAvatarPreset(avatarPresetId);
  const initials = getInitials(name);

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      <div
        className={`${SIZE_CLASSES[size]} relative overflow-hidden rounded-full flex items-center justify-center font-bold select-none shadow-xs border border-white/80`}
        style={{
          backgroundColor: preset.bgHex,
          color: preset.initialsColor,
        }}
      >
        {avatarBase64 ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarBase64}
            alt={name}
            className="h-full w-full object-cover"
          />
        ) : (
          <>
            <svg
              aria-hidden="true"
              viewBox="0 0 48 48"
              className="absolute inset-0 h-full w-full opacity-35 pointer-events-none"
            >
              {preset.pattern === "waves" && (
                <path
                  d="M0 30 Q12 22 24 30 T48 30 V48 H0 Z"
                  fill={preset.accentHex}
                />
              )}
              {preset.pattern === "orbit" && (
                <circle
                  cx="36"
                  cy="12"
                  r="14"
                  fill="none"
                  stroke={preset.accentHex}
                  strokeWidth="4"
                />
              )}
              {preset.pattern === "leaf" && (
                <path
                  d="M28 8 C40 8 42 24 30 34 C22 26 20 14 28 8 Z"
                  fill={preset.accentHex}
                />
              )}
              {preset.pattern === "halo" && (
                <circle cx="24" cy="40" r="18" fill={preset.accentHex} />
              )}
              {preset.pattern === "bloom" && (
                <>
                  <circle cx="12" cy="12" r="8" fill={preset.accentHex} />
                  <circle cx="38" cy="36" r="10" fill={preset.accentHex} />
                </>
              )}
              {preset.pattern === "dots" && (
                <>
                  <circle cx="12" cy="36" r="5" fill={preset.accentHex} />
                  <circle cx="36" cy="14" r="6" fill={preset.accentHex} />
                </>
              )}
              {preset.pattern === "prism" && (
                <polygon points="24,4 46,44 2,44" fill={preset.accentHex} />
              )}
              {preset.pattern === "grid" && (
                <rect
                  x="26"
                  y="26"
                  width="18"
                  height="18"
                  rx="4"
                  fill={preset.accentHex}
                />
              )}
            </svg>
            <span className="relative z-10 tracking-tight">{initials}</span>
          </>
        )}
      </div>

      {showStatusDot && (
        <span
          aria-label={isOnline ? "Nearby" : "Out of range"}
          className={`absolute ${DOT_CLASSES[size]} rounded-full ring-2 ring-white ${
            isOnline ? "bg-[#22C55E]" : "bg-slate-300"
          }`}
        />
      )}
    </div>
  );
}
