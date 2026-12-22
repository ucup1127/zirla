"use client";

import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Activity,
  Check,
  Clock,
  Copy,
  Fingerprint,
  Globe,
  Radio,
  ShieldCheck,
  WifiOff,
  X,
} from "lucide-react";
import { formatShortZirlaId } from "@/lib/crypto";
import {
  networkManager,
  NetworkMode,
  type NetworkStatusSnapshot,
} from "@/lib/network-manager";

interface NetworkStatusBadgeProps {
  peerId?: string;
  queuedCount?: number;
  zirlaId?: string;
  className?: string;
}

export const NetworkStatusBadge = React.memo(function NetworkStatusBadge({
  peerId,
  queuedCount = 0,
  zirlaId,
  className = "",
}: NetworkStatusBadgeProps) {
  const [snapshot, setSnapshot] = useState<NetworkStatusSnapshot>(() =>
    networkManager.getSnapshot()
  );
  const [showDetails, setShowDetails] = useState(false);
  const [forcedLocal, setForcedLocal] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  const handleCopyZirlaId = async () => {
    if (!zirlaId || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(zirlaId);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  useEffect(() => {
    return networkManager.subscribe(setSnapshot);
  }, []);

  const effectiveMode = peerId
    ? networkManager.resolveModeForPeer(peerId)
    : snapshot.mode;

  const isQueueOrRelay =
    effectiveMode === NetworkMode.ONLINE_RELAY || queuedCount > 0;
  const isOnlineP2P =
    effectiveMode === NetworkMode.ONLINE_P2P && queuedCount === 0;

  const pillColors = isOnlineP2P
    ? "bg-emerald-50/95 text-emerald-700 border-emerald-200/80"
    : isQueueOrRelay
      ? "bg-amber-50/95 text-amber-700 border-amber-200/80"
      : "bg-white/90 text-[#1E293B] border-slate-200/80";

  const dotColor = isOnlineP2P
    ? "bg-[#22C55E]"
    : isQueueOrRelay
      ? "bg-amber-500"
      : "bg-[#0052FF]";

  const label = isOnlineP2P
    ? "Online P2P"
    : isQueueOrRelay
      ? queuedCount > 0
        ? `Queue (${queuedCount})`
        : "Online Relay"
      : "Offline Local";

  return (
    <>
      <button
        type="button"
        onClick={() => setShowDetails(true)}
        aria-label={`Network status: ${label}. Tap for details.`}
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold shadow-2xs transition active:scale-95 ${pillColors} ${className}`}
      >
        <span className={`h-2 w-2 rounded-full ${dotColor}`} />
        <span>{label}</span>
      </button>

      <AnimatePresence>
        {showDetails && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/35 backdrop-blur-[2px] md:items-center md:p-6"
            onClick={() => setShowDetails(false)}
          >
            <motion.div
              initial={{ y: 48, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 48, opacity: 0 }}
              transition={{ type: "spring", stiffness: 360, damping: 34 }}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-[28px] bg-white px-4 pt-5 pb-8 shadow-2xl will-change-transform sm:rounded-t-[32px] sm:px-5 md:rounded-[32px] safe-pb"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className={`h-2.5 w-2.5 rounded-full ${dotColor}`} />
                  <h3 className="text-[17px] font-bold text-[#1E293B]">
                    Network &amp; Hybrid Transport
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDetails(false)}
                  aria-label="Close network details"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-[#1E293B]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 space-y-2.5">
                {zirlaId && (
                  <div className="rounded-2xl border border-slate-100 bg-[#F8F9FC] px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[13px] font-semibold text-[#1E293B]">
                        <Fingerprint className="h-4 w-4 text-[#0052FF]" />
                        <span>Your Zirla ID</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleCopyZirlaId}
                        aria-label="Copy Zirla ID"
                        className="inline-flex items-center gap-1 rounded-full border border-slate-200/80 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1E293B] transition active:scale-95"
                      >
                        {copiedId ? (
                          <>
                            <Check className="h-3 w-3 text-[#22C55E]" />
                            <span className="text-emerald-700">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3 text-slate-500" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 border border-slate-100">
                      <code className="font-mono text-[12px] font-bold text-[#1E293B]">
                        {formatShortZirlaId(zirlaId)}
                      </code>
                      <code className="truncate font-mono text-[10px] text-[#64748B]">
                        {zirlaId}
                      </code>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between rounded-2xl border border-slate-100 bg-[#F8F9FC] px-4 py-3">
                  <div className="flex items-center gap-2.5 text-[13px] font-semibold text-[#1E293B]">
                    <Radio className="h-4 w-4 text-[#0052FF]" />
                    <span>Active Mode</span>
                  </div>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#1E293B] border border-slate-200/70">
                    {effectiveMode}
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-2xl border border-slate-100 bg-[#F8F9FC] px-4 py-3">
                  <div className="flex items-center gap-2.5 text-[13px] font-semibold text-[#1E293B]">
                    {snapshot.isBrowserOnline ? (
                      <Globe className="h-4 w-4 text-[#22C55E]" />
                    ) : (
                      <WifiOff className="h-4 w-4 text-slate-400" />
                    )}
                    <span>Browser Connectivity</span>
                  </div>
                  <span className="text-[12px] font-semibold text-slate-600">
                    {snapshot.isBrowserOnline ? "Online" : "Offline"}
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-2xl border border-slate-100 bg-[#F8F9FC] px-4 py-3">
                  <div className="flex items-center gap-2.5 text-[13px] font-semibold text-[#1E293B]">
                    <Activity className="h-4 w-4 text-[#6366F1]" />
                    <span>Signaling Server</span>
                  </div>
                  <span className="text-[12px] font-semibold text-slate-600">
                    {snapshot.isAuthenticated
                      ? `Connected${
                          snapshot.signalingLatencyMs
                            ? ` • ${snapshot.signalingLatencyMs}ms`
                            : ""
                        }`
                      : "Standby (Local Mode)"}
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-2xl border border-slate-100 bg-[#F8F9FC] px-4 py-3">
                  <div className="flex items-center gap-2.5 text-[13px] font-semibold text-[#1E293B]">
                    <Clock className="h-4 w-4 text-amber-500" />
                    <span>Offline Outbox Queue</span>
                  </div>
                  <span className="text-[12px] font-semibold text-slate-600">
                    {queuedCount} queued
                  </span>
                </div>

                {/* Manual Strict Local Mode Toggle */}
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-white px-4 py-3">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0052FF]" />
                    <div>
                      <p className="text-[13px] font-bold text-[#1E293B]">
                        Force Offline Local Mode
                      </p>
                      <p className="text-[11px] text-[#94A3B8]">
                        Lock WebRTC strictly to local Wi-Fi/Hotspot host candidates.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={forcedLocal}
                    onClick={() => {
                      const next = !forcedLocal;
                      setForcedLocal(next);
                      networkManager.setForcedOfflineLocal(next);
                    }}
                    className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                      forcedLocal ? "bg-[#0052FF]" : "bg-slate-200"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 h-6 w-6 rounded-full bg-white shadow-xs transition-transform ${
                        forcedLocal ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
});
