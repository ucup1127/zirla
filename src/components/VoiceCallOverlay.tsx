"use client";

import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Mic, MicOff, Phone, PhoneOff, Volume2, VolumeX, ShieldCheck, ShieldAlert } from "lucide-react";
import { AvatarBadge } from "@/components/AvatarBadge";
import type { CallState, Peer } from "@/types";

interface VoiceCallOverlayProps {
  callState: CallState;
  peer: Peer;
  isPeerSasVerified?: boolean;
  onOpenSasVerify?: () => void;
  onAccept: () => void;
  onReject: () => void;
  onEnd: () => void;
  onToggleMute: () => void;
  onToggleSpeaker: () => void;
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0");
  const secs = (seconds % 60).toString().padStart(2, "0");
  return `${mins}:${secs}`;
}

/**
 * Isolated 1Hz timer so VoiceCallOverlay ripple rings and buttons never re-render every second.
 */
const CallTimer = React.memo(function CallTimer({
  startedAt,
}: {
  startedAt: number | null;
}) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!startedAt) {
      setElapsedSec(0);
      return;
    }
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [startedAt]);

  return (
    <span className="font-mono text-[15px] font-semibold text-[#1E293B]">
      {formatDuration(elapsedSec)}
    </span>
  );
});

export function VoiceCallOverlay({
  callState,
  peer,
  isPeerSasVerified = false,
  onOpenSasVerify,
  onAccept,
  onReject,
  onEnd,
  onToggleMute,
  onToggleSpeaker,
}: VoiceCallOverlayProps) {
  if (callState.status === "idle") return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 24 }}
      className="fixed inset-0 z-50 flex flex-col justify-between bg-zirla-grid px-4 pt-8 pb-6 sm:px-6 sm:pt-12 sm:pb-10 safe-pt safe-pb will-change-transform"
    >
      {/* Top Status Pill */}
      <div className="flex flex-col items-center">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white/90 px-3.5 py-1.5 text-[12px] font-semibold text-[#1E293B] shadow-xs">
          <ShieldCheck className="h-4 w-4 text-[#22C55E]" />
          <span>Local Wi-Fi / Hotspot P2P Audio</span>
        </div>
      </div>

      {/* Center Avatar with GPU-Accelerated Pulsing Green Ripple Rings */}
      <div className="flex flex-col items-center text-center">
        <div className="relative flex items-center justify-center">
          <motion.span
            animate={{ scale: [1, 1.55], opacity: [0.45, 0] }}
            transition={{ duration: 2, repeat: Infinity, ease: "easeOut" }}
            className="absolute h-28 w-28 rounded-full bg-[#22C55E]/30 will-change-transform"
          />
          <motion.span
            animate={{ scale: [1, 1.85], opacity: [0.3, 0] }}
            transition={{
              duration: 2,
              repeat: Infinity,
              ease: "easeOut",
              delay: 0.65,
            }}
            className="absolute h-28 w-28 rounded-full bg-[#22C55E]/20 will-change-transform"
          />
          <AvatarBadge
            name={peer.name}
            avatarBase64={peer.avatarBase64}
            avatarPresetId={peer.avatarPresetId}
            size="xl"
            showStatusDot
            isOnline
          />
        </div>

        <h2 className="mt-7 text-[24px] font-bold tracking-tight text-[#1E293B]">
          {peer.name}
        </h2>

        <p className="mt-1.5 text-[14px] font-medium text-[#94A3B8]">
          {callState.status === "incoming" && "Incoming zero-internet voice call..."}
          {callState.status === "outgoing" && "Ringing peer over local LAN..."}
          {callState.status === "active" && (
            <CallTimer startedAt={callState.startedAt} />
          )}
        </p>

        {peer.latencyMs && callState.status === "active" && (
          <span className="mt-2 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600">
            Opus 24kbps DTX • {peer.latencyMs}ms
          </span>
        )}

        {onOpenSasVerify && (
          <button
            type="button"
            onClick={onOpenSasVerify}
            className={`mt-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition active:scale-95 ${
              isPeerSasVerified
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-amber-200 bg-amber-50 text-amber-700"
            }`}
          >
            {isPeerSasVerified ? (
              <>
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>SAS Verified</span>
              </>
            ) : (
              <>
                <ShieldAlert className="h-3.5 w-3.5" />
                <span>Verify Call SAS Code</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Bottom Call Controls */}
      <div className="mx-auto w-full max-w-md rounded-[28px] bg-white p-4 shadow-[0_-8px_30px_rgba(0,0,0,0.04)] border border-slate-100 sm:rounded-[32px] sm:p-6">
        {callState.status === "incoming" ? (
          <div className="flex items-center justify-around">
            <button
              type="button"
              onClick={onReject}
              className="flex flex-col items-center gap-2"
            >
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#EF4444] text-white shadow-md transition active:scale-95">
                <PhoneOff className="h-6 w-6" />
              </span>
              <span className="text-[12px] font-semibold text-[#94A3B8]">
                Decline
              </span>
            </button>

            <button
              type="button"
              onClick={onAccept}
              className="flex flex-col items-center gap-2"
            >
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#22C55E] text-white shadow-md transition active:scale-95">
                <Phone className="h-6 w-6" />
              </span>
              <span className="text-[12px] font-semibold text-[#1E293B]">
                Accept
              </span>
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-around">
            <button
              type="button"
              onClick={onToggleMute}
              className="flex flex-col items-center gap-2"
            >
              <span
                className={`flex h-14 w-14 items-center justify-center rounded-2xl transition active:scale-95 ${
                  callState.isMuted
                    ? "bg-[#1E293B] text-white"
                    : "bg-slate-100 text-[#1E293B]"
                }`}
              >
                {callState.isMuted ? (
                  <MicOff className="h-5 w-5" />
                ) : (
                  <Mic className="h-5 w-5" />
                )}
              </span>
              <span className="text-[12px] font-medium text-[#94A3B8]">
                {callState.isMuted ? "Muted" : "Mute"}
              </span>
            </button>

            <button
              type="button"
              onClick={onEnd}
              className="flex flex-col items-center gap-2"
            >
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#EF4444] text-white shadow-md transition hover:bg-red-600 active:scale-95">
                <PhoneOff className="h-6 w-6" />
              </span>
              <span className="text-[12px] font-semibold text-[#EF4444]">
                End
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleSpeaker}
              className="flex flex-col items-center gap-2"
            >
              <span
                className={`flex h-14 w-14 items-center justify-center rounded-2xl transition active:scale-95 ${
                  callState.isSpeaker
                    ? "bg-indigo-50 text-[#6366F1]"
                    : "bg-slate-100 text-[#1E293B]"
                }`}
              >
                {callState.isSpeaker ? (
                  <Volume2 className="h-5 w-5" />
                ) : (
                  <VolumeX className="h-5 w-5" />
                )}
              </span>
              <span className="text-[12px] font-medium text-[#94A3B8]">
                Speaker
              </span>
            </button>
          </div>
        )}
      </div>
    </motion.div>
  );
}
