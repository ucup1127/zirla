"use client";

import React from "react";
import { motion } from "framer-motion";
import { QrCode } from "lucide-react";
import { ZirlaMascot } from "@/components/ZirlaMascot";

interface EmptyChatsStateProps {
  onPairFirstFriend: () => void;
}

export const EmptyChatsState = React.memo(function EmptyChatsState({
  onPairFirstFriend,
}: EmptyChatsStateProps) {
  return (
    <div
      data-tour-id="tour-chat-area"
      className="flex flex-1 flex-col items-center justify-center rounded-3xl px-4 py-10 text-center"
    >
      <div className="relative flex items-center justify-center">
        <motion.span
          animate={{ scale: [1, 1.55], opacity: [0.35, 0] }}
          transition={{ duration: 2.4, repeat: Infinity, ease: "easeOut" }}
          className="absolute h-20 w-20 rounded-3xl border-2 border-[#0052FF]/25 will-change-transform"
        />
        <motion.span
          animate={{ scale: [1, 1.85], opacity: [0.2, 0] }}
          transition={{
            duration: 2.4,
            repeat: Infinity,
            ease: "easeOut",
            delay: 0.75,
          }}
          className="absolute h-20 w-20 rounded-3xl border-2 border-[#0052FF]/15 will-change-transform"
        />
        <ZirlaMascot size={76} className="relative z-10 shadow-xs" />
      </div>

      <h3 className="mt-5 text-[16px] font-bold tracking-tight text-[#1E293B]">
        No Local Peers Connected Yet
      </h3>
      <p className="mt-1.5 max-w-[270px] text-[13px] leading-relaxed text-[#94A3B8]">
        Connect both devices to the same Wi-Fi or Personal Hotspot, then scan QR
        codes to start chatting offline.
      </p>

      <button
        type="button"
        onClick={onPairFirstFriend}
        className="mt-5 inline-flex h-11 items-center gap-2 rounded-2xl bg-[#1E293B] px-5 text-[13px] font-semibold text-white shadow-sm transition hover:bg-slate-800 active:scale-[0.98]"
      >
        <QrCode className="h-4 w-4 text-[#22C55E]" />
        <span>Pair Your First Friend</span>
      </button>
    </div>
  );
});
