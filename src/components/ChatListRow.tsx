"use client";

import React, { useState } from "react";
import { motion, useMotionValue, animate, type PanInfo } from "framer-motion";
import { Archive, Check, CheckCheck, Ghost, Trash2 } from "lucide-react";
import { AvatarBadge } from "@/components/AvatarBadge";
import type { Peer } from "@/types";

interface ChatListRowProps {
  peer: Peer;
  isLiveConnected: boolean;
  dataTourId?: string;
  onSelect: (peer: Peer) => void;
  onToggleArchive: (peer: Peer) => void;
  onWipeMessages: (peer: Peer) => void;
}

function formatShortTime(ts: number): string {
  if (!ts) return "";
  const date = new Date(ts);
  const now = new Date();
  const diffMs = now.getTime() - ts;
  if (diffMs < 60 * 1000) return "Now";
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export const ChatListRow = React.memo(function ChatListRow({
  peer,
  isLiveConnected,
  dataTourId,
  onSelect,
  onToggleArchive,
  onWipeMessages,
}: ChatListRowProps) {
  const x = useMotionValue(0);
  const [isOpen, setIsOpen] = useState(false);

  const online = isLiveConnected;

  const snapTo = (target: number) => {
    animate(x, target, { type: "spring", stiffness: 420, damping: 36 });
    setIsOpen(target < 0);
  };

  const handleDragEnd = (
    _event: MouseEvent | TouchEvent | PointerEvent,
    info: PanInfo
  ) => {
    if (info.offset.x < -48 || info.velocity.x < -300) {
      snapTo(-116);
    } else {
      snapTo(0);
    }
  };

  const handleRowClick = () => {
    if (isOpen) {
      snapTo(0);
      return;
    }
    onSelect(peer);
  };

  return (
    <div data-tour-id={dataTourId} className="relative overflow-hidden py-1">
      {/* Revealed Right-Side Swipe Actions */}
      <div className="absolute inset-y-0 right-0 flex items-center gap-2 pr-1">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            snapTo(0);
            onToggleArchive(peer);
          }}
          title={peer.isArchived ? "Unarchive chat" : "Archive chat"}
          aria-label={peer.isArchived ? "Unarchive chat" : "Archive chat"}
          className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-[#1E293B] transition-transform active:scale-95 hover:bg-slate-200/80"
        >
          <Archive className="h-[18px] w-[18px]" strokeWidth={2} />
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            snapTo(0);
            onWipeMessages(peer);
          }}
          title="Wipe local chat messages"
          aria-label="Wipe local chat messages"
          className="flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-[#EF4444] transition-transform active:scale-95 hover:bg-red-100/80"
        >
          <Trash2 className="h-[18px] w-[18px]" strokeWidth={2} />
        </button>
      </div>

      {/* Draggable Foreground Row (GPU-accelerated translateX via motionValue) */}
      <motion.div
        style={{ x }}
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: -116, right: 0 }}
        dragElastic={0.08}
        onDragEnd={handleDragEnd}
        onClick={handleRowClick}
        className="relative z-10 flex cursor-pointer items-center gap-3.5 bg-white py-3 pr-1 select-none will-change-transform"
      >
        <AvatarBadge
          name={peer.name}
          avatarBase64={peer.avatarBase64}
          avatarPresetId={peer.avatarPresetId}
          size="lg"
          showStatusDot
          isOnline={online}
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[15px] font-semibold text-[#1E293B]">
                {peer.name}
              </span>
              {isLiveConnected && (
                <span className="shrink-0 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600">
                  P2P
                </span>
              )}
              {peer.ephemeralMode && (
                <Ghost
                  className="h-3.5 w-3.5 shrink-0 text-[#6366F1]"
                  aria-label="Ghost RAM-only mode enabled"
                />
              )}
            </div>

            <span className="shrink-0 text-[11px] font-medium text-[#94A3B8]">
              {formatShortTime(peer.lastMessageAt)}
            </span>
          </div>

          <div className="mt-0.5 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1">
              {peer.lastMessageSender === "me" && (
                <span className="shrink-0 text-[#6366F1]">
                  {peer.lastMessageDelivered ? (
                    <CheckCheck className="h-3.5 w-3.5" strokeWidth={2.2} />
                  ) : (
                    <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
                  )}
                </span>
              )}
              <p className="truncate text-[13px] text-[#94A3B8]">
                {peer.lastMessageText || peer.status}
              </p>
            </div>

            {peer.unreadCount > 0 && (
              <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[#6366F1] px-1.5 text-[10px] font-bold text-white">
                {peer.unreadCount}
              </span>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
});
