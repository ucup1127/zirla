"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ArrowLeft,
  Check,
  CheckCheck,
  ChevronUp,
  Clock,
  Download,
  FileText,
  Ghost,
  Mic,
  Paperclip,
  Phone,
  Radio,
  Send,
  ShieldAlert,
  ShieldCheck,
  Timer,
} from "lucide-react";
import { AvatarBadge } from "@/components/AvatarBadge";
import { GroupAvatarBadge } from "@/components/GroupAvatarBadge";
import { NetworkStatusBadge } from "@/components/NetworkStatusBadge";
import { blobUrlRegistry } from "@/lib/blobUrls";
import type { ChatMessage, GroupChat, Peer, SelfDestructTtl } from "@/types";

export interface ActiveFileTransfer {
  fileId: string;
  fileName: string;
  progress: number;
  direction: "send" | "receive";
}

interface ChatRoomViewProps {
  peer?: Peer | null;
  group?: GroupChat | null;
  groupOnlineCount?: number;
  groupTotalMembers?: number;
  isGroupHost?: boolean;
  activeGroupSpeakerName?: string | null;
  messages: ChatMessage[];
  hasMoreMessages: boolean;
  isLiveConnected: boolean;
  isGhostActive: boolean;
  isPeerTyping: boolean;
  isPeerWalkieActive: boolean;
  activeTransfers: ActiveFileTransfer[];
  queuedCount?: number;
  zirlaId?: string;
  isPeerSasVerified?: boolean;
  onOpenSasVerify?: () => void;
  onBack: () => void;
  onLoadEarlier: () => void;
  onStartVoiceCall?: () => void;
  onToggleGhost: () => void;
  onSendMessage: (text: string, ttlSeconds: SelfDestructTtl) => void;
  onSendFile: (file: File, ttlSeconds: SelfDestructTtl) => void;
  onTypingChange: (isTyping: boolean) => void;
  onWalkieStart: () => Promise<void> | void;
  onWalkieStop: (durationMs: number, ttlSeconds: SelfDestructTtl) => void;
}

const GHOST_WINDOW_BATCH = 50;

function formatMessageTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatBytes(bytes?: number): string {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTtlLabel(ttl: SelfDestructTtl): string {
  if (ttl === 10) return "10s";
  if (ttl === 60) return "1m";
  return "Off";
}

const SelfDestructBadge = React.memo(function SelfDestructBadge({
  ttlSeconds,
  readAt,
  isMe,
}: {
  ttlSeconds: SelfDestructTtl;
  readAt?: number;
  isMe: boolean;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!readAt || ttlSeconds <= 0) return;
    const timer = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(timer);
  }, [readAt, ttlSeconds]);

  if (ttlSeconds <= 0) return null;

  const remaining = readAt
    ? Math.max(0, Math.ceil((readAt + ttlSeconds * 1000 - nowMs) / 1000))
    : ttlSeconds;

  return (
    <span
      className={`inline-flex items-center gap-0.5 font-semibold ${
        readAt
          ? "text-amber-400"
          : isMe
            ? "text-indigo-200"
            : "text-[#6366F1]"
      }`}
    >
      <Timer className="h-2.5 w-2.5" />
      <span>{remaining}s</span>
    </span>
  );
});

const WalkieWaveformBar = React.memo(function WalkieWaveformBar({
  label = "Walkie-Talkie Live • Hold to Talk",
}: {
  label?: string;
}) {
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);

  useEffect(() => {
    let rafId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const t = (now - start) / 1000;
      for (let i = 0; i < 7; i++) {
        const el = barRefs.current[i];
        if (!el) continue;
        const wave = 0.35 + 0.65 * Math.abs(Math.sin(t * 7.5 + i * 0.75));
        el.style.transform = `scaleY(${wave.toFixed(3)})`;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 10 }}
      className="mx-4 mb-2 flex items-center justify-between rounded-2xl bg-[#1E293B] px-4 py-3 text-white shadow-lg will-change-transform"
    >
      <div className="flex items-center gap-2.5">
        <span className="h-2.5 w-2.5 animate-ping rounded-full bg-[#22C55E]" />
        <span className="text-[13px] font-semibold">{label}</span>
      </div>
      <div className="flex h-5 items-center gap-1">
        {[0, 1, 2, 3, 4, 5, 6].map((idx) => (
          <span
            key={idx}
            ref={(el) => {
              barRefs.current[idx] = el;
            }}
            className="h-5 w-1 origin-center rounded-full bg-[#22C55E] will-change-transform"
          />
        ))}
      </div>
    </motion.div>
  );
});

const MessageBubble = React.memo(function MessageBubble({
  msg,
  showSenderLabel,
}: {
  msg: ChatMessage;
  showSenderLabel: boolean;
}) {
  const isMe = msg.sender === "me";
  const resolvedMediaUrl = useMemo(() => {
    if (msg.fileBlob) {
      return blobUrlRegistry.getOrCreate(msg.id, msg.fileBlob);
    }
    return msg.fileDataUrl;
  }, [msg.fileBlob, msg.fileDataUrl, msg.id]);

  if (msg.type === "system") {
    return (
      <div className="flex justify-center py-1">
        <span className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-medium text-slate-500">
          {msg.text}
        </span>
      </div>
    );
  }

  return (
    <div className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}>
      {showSenderLabel && !isMe && msg.senderName && (
        <span className="mb-0.5 ml-1 text-[11px] font-semibold text-[#6366F1]">
          {msg.senderName}
        </span>
      )}

      <div
        className={`max-w-[88%] rounded-2xl px-3 py-2 text-[13px] leading-relaxed sm:max-w-[78%] sm:px-3.5 sm:py-2.5 sm:text-[14px] lg:max-w-[68%] ${
          isMe
            ? "rounded-tr-sm bg-[#1E293B] text-white"
            : "rounded-tl-sm bg-[#F1F5F9] text-[#1E293B]"
        }`}
      >
        {msg.type === "image" && resolvedMediaUrl && (
          <div className="mb-1.5 overflow-hidden rounded-xl">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={resolvedMediaUrl}
              alt={msg.fileName ?? "Shared photo"}
              loading="lazy"
              decoding="async"
              className="max-h-56 w-full object-cover"
            />
            <a
              href={resolvedMediaUrl}
              download={msg.fileName ?? "zirla-image.webp"}
              className={`mt-1.5 flex items-center justify-between text-[11px] font-medium ${
                isMe ? "text-slate-300" : "text-slate-500"
              }`}
            >
              <span className="truncate">{msg.fileName}</span>
              <Download className="h-3.5 w-3.5 shrink-0 ml-2" />
            </a>
          </div>
        )}

        {msg.type === "file" && resolvedMediaUrl && (
          <a
            href={resolvedMediaUrl}
            download={msg.fileName ?? "zirla-file"}
            className={`flex items-center gap-2.5 rounded-xl p-2 ${
              isMe ? "bg-white/10" : "bg-white"
            }`}
          >
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                isMe
                  ? "bg-indigo-500/30 text-indigo-200"
                  : "bg-indigo-50 text-[#6366F1]"
              }`}
            >
              <FileText className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold">
                {msg.fileName}
              </p>
              <p
                className={`text-[11px] ${
                  isMe ? "text-slate-300" : "text-[#94A3B8]"
                }`}
              >
                {formatBytes(msg.fileSize)} • Tap to save
              </p>
            </div>
            <Download className="h-4 w-4 shrink-0 opacity-75" />
          </a>
        )}

        {msg.type === "walkie-talkie" && (
          <div className="flex items-center gap-2">
            <Radio
              className={`h-4 w-4 ${
                isMe ? "text-emerald-400" : "text-[#6366F1]"
              }`}
            />
            <span className="text-[13px] font-medium">
              Walkie-Talkie PTT ({((msg.durationMs ?? 1000) / 1000).toFixed(1)}s)
            </span>
          </div>
        )}

        {msg.text && <p className="break-words">{msg.text}</p>}

        <div
          className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] ${
            isMe ? "text-slate-300" : "text-[#94A3B8]"
          }`}
        >
          {(msg.ttlSeconds ?? 0) > 0 && (
            <SelfDestructBadge
              ttlSeconds={msg.ttlSeconds!}
              readAt={msg.readAt}
              isMe={isMe}
            />
          )}
          <span>{formatMessageTime(msg.timestamp)}</span>
          {isMe && (
            <span className="inline-flex items-center">
              {msg.deliveryStatus === "queued" ? (
                <Clock
                  className="h-3.5 w-3.5 text-amber-400"
                  aria-label="Queued offline in outbox"
                />
              ) : msg.deliveryStatus === "delivered" || msg.read ? (
                <CheckCheck
                  className="h-3.5 w-3.5 text-[#818CF8]"
                  aria-label="Delivered to peer"
                />
              ) : msg.deliveryStatus === "sent" || msg.delivered ? (
                <Check
                  className="h-3.5 w-3.5 text-slate-300"
                  aria-label="Sent to relay/server"
                />
              ) : (
                <Clock
                  className="h-3.5 w-3.5 text-amber-400"
                  aria-label="Queued offline in outbox"
                />
              )}
            </span>
          )}
        </div>
      </div>
    </div>
  );
});

export function ChatRoomView({
  peer,
  group,
  groupOnlineCount = 1,
  groupTotalMembers = 1,
  isGroupHost = false,
  activeGroupSpeakerName,
  messages,
  hasMoreMessages,
  isLiveConnected,
  isGhostActive,
  isPeerTyping,
  isPeerWalkieActive,
  activeTransfers,
  queuedCount = 0,
  zirlaId,
  isPeerSasVerified = false,
  onOpenSasVerify,
  onBack,
  onLoadEarlier,
  onStartVoiceCall,
  onToggleGhost,
  onSendMessage,
  onSendFile,
  onTypingChange,
  onWalkieStart,
  onWalkieStop,
}: ChatRoomViewProps) {
  const [draft, setDraft] = useState("");
  const [ttlSeconds, setTtlSeconds] = useState<SelfDestructTtl>(0);
  const [ghostWindowCount, setGhostWindowCount] = useState(GHOST_WINDOW_BATCH);
  const [isHoldingWalkie, setIsHoldingWalkie] = useState(false);
  const walkieStartedAtRef = useRef<number | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const isGroup = Boolean(group);
  const title = group ? group.name : peer?.name ?? "Chat";
  const online = group
    ? groupOnlineCount > 1
    : isLiveConnected;

  const visibleMessages = useMemo(() => {
    if (!isGhostActive || messages.length <= ghostWindowCount) {
      return messages;
    }
    return messages.slice(messages.length - ghostWindowCount);
  }, [ghostWindowCount, isGhostActive, messages]);

  const showLoadEarlier = isGhostActive
    ? messages.length > ghostWindowCount
    : hasMoreMessages;

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [visibleMessages.length, activeTransfers.length, isPeerTyping, activeGroupSpeakerName]);

  const cycleTtl = () => {
    setTtlSeconds((prev) => (prev === 0 ? 10 : prev === 10 ? 60 : 0));
  };

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!isGroup) {
      onTypingChange(val.trim().length > 0);
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      typingTimerRef.current = setTimeout(() => {
        onTypingChange(false);
      }, 1500);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSendMessage(trimmed, ttlSeconds);
    setDraft("");
    if (!isGroup) onTypingChange(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onSendFile(file, ttlSeconds);
    }
    e.target.value = "";
  };

  const beginWalkie = async (e: React.PointerEvent) => {
    e.preventDefault();
    if (isHoldingWalkie) return;
    setIsHoldingWalkie(true);
    walkieStartedAtRef.current = Date.now();
    await onWalkieStart();
  };

  const endWalkie = () => {
    if (!isHoldingWalkie) return;
    setIsHoldingWalkie(false);
    const durationMs = walkieStartedAtRef.current
      ? Math.max(300, Date.now() - walkieStartedAtRef.current)
      : 500;
    walkieStartedAtRef.current = null;
    onWalkieStop(durationMs, ttlSeconds);
  };

  const incomingWalkieLabel = isGroup
    ? activeGroupSpeakerName
      ? `${activeGroupSpeakerName} is talking...`
      : null
    : isPeerWalkieActive && peer
      ? `${peer.name} is speaking on Walkie-Talkie...`
      : null;

  return (
    <div className="flex h-[100dvh] max-h-[100dvh] w-full flex-col bg-zirla-grid">
      {/* Top Bar */}
      <header className="px-2.5 pt-3 pb-2 sm:px-4 sm:pt-5 sm:pb-3 lg:px-6 safe-pt">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to chats"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-white/90 text-[#1E293B] shadow-xs border border-slate-100 transition active:scale-95 sm:h-10 sm:w-10 lg:hidden"
            >
              <ArrowLeft className="h-4 w-4 sm:h-5 sm:w-5" />
            </button>

            {group ? (
              <GroupAvatarBadge
                iconId={group.iconId}
                avatarPresetId={group.avatarPresetId}
                size="sm"
                hasOnlineMembers={online}
              />
            ) : peer ? (
              <AvatarBadge
                name={peer.name}
                avatarBase64={peer.avatarBase64}
                avatarPresetId={peer.avatarPresetId}
                size="sm"
                showStatusDot
                isOnline={online}
              />
            ) : null}

            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="truncate text-[15px] font-bold text-[#1E293B]">
                  {title}
                </h2>
                {group && (
                  <span className="rounded-full bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-[#6366F1] border border-indigo-100">
                    {isGroupHost ? "Host" : "Member"}
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] font-medium text-[#94A3B8]">
                {group ? (
                  <span className={online ? "text-emerald-600 font-semibold" : ""}>
                    Host-Relay • {groupOnlineCount}/{groupTotalMembers} online
                  </span>
                ) : isLiveConnected ? (
                  <span className="text-emerald-600 font-semibold">
                    Local P2P • {peer?.latencyMs ?? 12}ms
                  </span>
                ) : (
                  "Out of range • Local cache"
                )}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {!isGroup && onOpenSasVerify && (
              <button
                type="button"
                onClick={onOpenSasVerify}
                title={
                  isPeerSasVerified
                    ? "SAS Verified Contact"
                    : "Verify Contact SAS Code"
                }
                aria-label="Verify Security Code (SAS)"
                className={`flex h-10 w-10 items-center justify-center rounded-2xl border transition active:scale-95 ${
                  isPeerSasVerified
                    ? "border-emerald-200 bg-emerald-50 text-emerald-600 shadow-xs"
                    : "border-amber-200 bg-amber-50/80 text-amber-600 shadow-xs"
                }`}
              >
                {isPeerSasVerified ? (
                  <ShieldCheck className="h-[18px] w-[18px]" />
                ) : (
                  <ShieldAlert className="h-[18px] w-[18px]" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onToggleGhost}
              title={
                isGhostActive
                  ? "Ghost RAM-Only Mode Active"
                  : "Enable Ghost RAM-Only Mode"
              }
              aria-label="Toggle Ghost RAM-Only Mode"
              className={`flex h-10 w-10 items-center justify-center rounded-2xl border transition active:scale-95 ${
                isGhostActive
                  ? "border-indigo-200 bg-indigo-50 text-[#6366F1] shadow-xs"
                  : "border-slate-100 bg-white/90 text-[#1E293B] shadow-xs"
              }`}
            >
              <Ghost className="h-[18px] w-[18px]" />
            </button>

            {!isGroup && onStartVoiceCall && (
              <button
                type="button"
                onClick={onStartVoiceCall}
                title="Start Local WebRTC Voice Call"
                aria-label="Start Voice Call"
                className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#1E293B] text-white shadow-xs transition hover:bg-slate-800 active:scale-95"
              >
                <Phone className="h-[18px] w-[18px]" />
              </button>
            )}
          </div>
        </div>

        {/* Reassuring Zero-Leak Security Pill + Live Hybrid Network Status */}
        <div className="mx-auto mt-2 flex w-full max-w-5xl flex-wrap items-center justify-center gap-1.5">
          <div className="hidden min-[300px]:inline-flex items-center gap-1 rounded-full border border-slate-200/70 bg-white/85 px-2.5 py-0.5 text-[10px] font-semibold text-[#1E293B]">
            <ShieldCheck className="h-3 w-3 shrink-0 text-[#22C55E]" />
            <span className="truncate">
              {isGroup
                ? "Zirla LAN Vault • Host-Only • AES-256 Group Key"
                : "Zirla LAN Vault • Host-Only • AES-256"}
            </span>
          </div>
          <NetworkStatusBadge
            peerId={peer?.id}
            queuedCount={queuedCount}
            zirlaId={zirlaId}
            className="py-0.5 text-[10px]"
          />
        </div>
      </header>

      {/* Main Message Sheet */}
      <div className="flex flex-1 flex-col overflow-hidden rounded-t-[24px] bg-white shadow-[0_-8px_30px_rgba(0,0,0,0.03)] sm:rounded-t-[32px] lg:rounded-t-none lg:border-t lg:border-slate-100 lg:shadow-none">
        <AnimatePresence>
          {isGhostActive && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="border-b border-indigo-100 bg-indigo-50/70 px-4 py-2 text-center text-[11px] font-semibold text-[#4338CA] will-change-transform"
            >
              Ghost RAM-Only active — zero disk writes, wipes on reload/disconnect
            </motion.div>
          )}

          {incomingWalkieLabel && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="flex items-center justify-center gap-2 border-b border-emerald-100 bg-emerald-50 px-4 py-2 text-[12px] font-semibold text-emerald-700 will-change-transform"
            >
              <Radio className="h-4 w-4 animate-pulse" />
              <span>{incomingWalkieLabel}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Scrollable Message Area */}
        <div className="flex-1 overflow-y-auto px-3 pt-4 pb-4 sm:px-4 sm:pt-5 lg:px-6">
          <div className="mx-auto flex min-h-full w-full max-w-4xl flex-col space-y-3">
          {showLoadEarlier && (
            <div className="flex justify-center pb-2">
              <button
                type="button"
                onClick={() => {
                  if (isGhostActive) {
                    setGhostWindowCount((c) => c + GHOST_WINDOW_BATCH);
                  } else {
                    onLoadEarlier();
                  }
                }}
                className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1.5 text-[11px] font-semibold text-[#1E293B] transition hover:bg-slate-200/70"
              >
                <ChevronUp className="h-3.5 w-3.5" />
                <span>Load earlier 50 messages</span>
              </button>
            </div>
          )}

          {visibleMessages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center px-6">
              <div className="rounded-2xl bg-slate-50 px-4 py-3 text-[13px] text-[#94A3B8]">
                {isGhostActive
                  ? "Ghost RAM-Only session ready. Messages live in volatile memory only and leave zero trace on disk."
                  : isGroup
                    ? "Encrypted Group Radio ready. Text, share files, or hold the mic to broadcast to all online group members."
                    : "Double E2EE local channel ready. Send a text, drop a photo, or hold the Walkie-Talkie mic button."}
              </div>
            </div>
          ) : (
            visibleMessages.map((msg) => (
              <MessageBubble
                key={msg.id}
                msg={msg}
                showSenderLabel={isGroup}
              />
            ))
          )}

          {activeTransfers.map((transfer) => (
            <div
              key={transfer.fileId}
              className={`flex ${
                transfer.direction === "send" ? "justify-end" : "justify-start"
              }`}
            >
              <div className="w-64 rounded-2xl border border-slate-100 bg-slate-50 p-3 shadow-xs">
                <div className="flex items-center justify-between text-[12px] font-semibold text-[#1E293B]">
                  <span className="truncate pr-2">{transfer.fileName}</span>
                  <span className="text-[#6366F1]">{transfer.progress}%</span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full rounded-full bg-[#6366F1] transition-all duration-150"
                    style={{ width: `${transfer.progress}%` }}
                  />
                </div>
                <p className="mt-1 text-[10px] text-[#94A3B8]">
                  {transfer.direction === "send"
                    ? "Sending 16KB AES-256 chunks..."
                    : "Decrypting 16KB LAN chunks..."}
                </p>
              </div>
            </div>
          ))}

          {!isGroup && isPeerTyping && (
            <div className="flex justify-start">
              <div className="inline-flex items-center gap-1 rounded-2xl rounded-tl-sm bg-[#F1F5F9] px-3.5 py-2.5">
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:0ms]" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:150ms]" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:300ms]" />
              </div>
            </div>
          )}

          <div ref={scrollEndRef} />
          </div>
        </div>

        {/* 60fps rAF Walkie-Talkie Audio Waveform Overlay while holding */}
        <AnimatePresence>
          {isHoldingWalkie && (
            <WalkieWaveformBar
              label={
                isGroup
                  ? `Broadcasting to ${groupOnlineCount} online members...`
                  : "Walkie-Talkie Live • Hold to Talk"
              }
            />
          )}
        </AnimatePresence>

        {/* Bottom Input Bar with Self-Destruct Timer Selector */}
        <form
          onSubmit={handleSubmit}
          className="border-t border-slate-100 bg-white px-2.5 py-2.5 sm:px-4 sm:py-3 lg:px-6 safe-pb"
        >
          <div className="mx-auto flex w-full max-w-4xl items-center gap-1.5 sm:gap-2">
          <input
            ref={fileInputRef}
            type="file"
            onChange={handleFileChange}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Attach photo or file"
            title="Send encrypted photo or file over local P2P"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-slate-100 text-[#1E293B] transition hover:bg-slate-200/80 active:scale-95 sm:h-10 sm:w-10"
          >
            <Paperclip className="h-[16px] w-[16px] sm:h-[17px] sm:w-[17px]" />
          </button>

          <button
            type="button"
            onClick={cycleTtl}
            title="Self-destruct message timer (Off / 10s / 1m after read)"
            aria-label="Self-destruct timer"
            className={`hidden min-[310px]:flex h-9 shrink-0 items-center gap-1 rounded-2xl px-2 text-[11px] font-bold transition active:scale-95 sm:h-10 sm:px-2.5 ${
              ttlSeconds === 0
                ? "bg-slate-100 text-slate-500 hover:bg-slate-200/70"
                : "bg-amber-50 text-amber-700 border border-amber-200"
            }`}
          >
            <Timer className="h-3.5 w-3.5" />
            <span>{formatTtlLabel(ttlSeconds)}</span>
          </button>

          <input
            type="text"
            value={draft}
            onChange={(e) => handleDraftChange(e.target.value)}
            placeholder={
              isGroup ? "Broadcast to group..." : "Type a message..."
            }
            className="h-9 min-w-0 flex-1 rounded-2xl border border-slate-200/70 bg-slate-50 px-3 text-[13px] text-[#1E293B] placeholder:text-[#94A3B8] outline-none transition focus:border-indigo-300 focus:bg-white sm:h-10 sm:px-3.5 sm:text-[14px]"
          />

          {draft.trim().length > 0 && (
            <button
              type="submit"
              aria-label="Send message"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[#6366F1] text-white shadow-xs transition hover:bg-indigo-600 active:scale-95 sm:h-10 sm:w-10"
            >
              <Send className="h-[16px] w-[16px] sm:h-[17px] sm:w-[17px]" />
            </button>
          )}

          <button
            type="button"
            onPointerDown={beginWalkie}
            onPointerUp={endWalkie}
            onPointerCancel={endWalkie}
            onPointerLeave={endWalkie}
            onContextMenu={(e) => e.preventDefault()}
            title={
              isGroup
                ? "Hold to Talk (Group Walkie-Talkie)"
                : "Hold to Talk (Walkie-Talkie)"
            }
            aria-label="Hold to Talk Walkie-Talkie"
            style={{ touchAction: "none" }}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl transition select-none will-change-transform sm:h-10 sm:w-10 ${
              isHoldingWalkie
                ? "scale-110 bg-[#22C55E] text-white shadow-md ring-4 ring-emerald-100"
                : "bg-[#1E293B] text-white hover:bg-slate-800 active:scale-95"
            }`}
          >
            <Mic className="h-[16px] w-[16px] sm:h-[17px] sm:w-[17px]" />
          </button>
          </div>
        </form>
      </div>
    </div>
  );
}
