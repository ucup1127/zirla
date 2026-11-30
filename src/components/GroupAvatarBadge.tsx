"use client";

import React from "react";
import {
  Compass,
  Flame,
  Mountain,
  Radio,
  Shield,
  Tent,
  Users,
  Zap,
} from "lucide-react";
import { getAvatarPreset } from "@/lib/avatars";
import type { GroupIconId } from "@/types";

interface GroupAvatarBadgeProps {
  iconId: GroupIconId;
  avatarPresetId: string;
  size?: "sm" | "lg";
  hasOnlineMembers?: boolean;
}

const ICON_MAP: Record<GroupIconId, React.ComponentType<{ className?: string }>> = {
  users: Users,
  radio: Radio,
  compass: Compass,
  flame: Flame,
  shield: Shield,
  mountain: Mountain,
  zap: Zap,
  tent: Tent,
};

export function GroupAvatarBadge({
  iconId,
  avatarPresetId,
  size = "lg",
  hasOnlineMembers = false,
}: GroupAvatarBadgeProps) {
  const preset = getAvatarPreset(avatarPresetId);
  const Icon = ICON_MAP[iconId] ?? Users;
  const dims = size === "sm" ? "w-10 h-10" : "w-12 h-12";
  const iconDims = size === "sm" ? "h-4 w-4" : "h-5 w-5";
  const dotDims = size === "sm" ? "w-2.5 h-2.5" : "w-3 h-3";

  return (
    <div className="relative inline-flex shrink-0">
      {/* Stacked back-layer subtle ring */}
      <span
        aria-hidden="true"
        className="absolute -top-0.5 -right-0.5 h-full w-full rounded-2xl border border-slate-200/80 bg-slate-50"
      />
      <div
        className={`${dims} relative z-10 flex items-center justify-center rounded-2xl border border-white/90 shadow-xs`}
        style={{
          backgroundColor: preset.bgHex,
          color: preset.initialsColor,
        }}
      >
        <Icon className={iconDims} />
      </div>

      <span
        aria-label={hasOnlineMembers ? "Active group members online" : "Group offline"}
        className={`absolute -right-0.5 -bottom-0.5 z-20 ${dotDims} rounded-full ring-2 ring-white ${
          hasOnlineMembers ? "bg-[#22C55E]" : "bg-slate-300"
        }`}
      />
    </div>
  );
}
