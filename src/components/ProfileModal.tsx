"use client";

import React, { useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  BookOpen,
  Camera,
  Check,
  Copy,
  EyeOff,
  Ghost,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { AvatarBadge } from "@/components/AvatarBadge";
import { ZirlaMascot } from "@/components/ZirlaMascot";
import { AVATAR_PRESETS, compressAvatarImage } from "@/lib/avatars";
import { isTurnConfigured } from "@/lib/webrtc-config";
import type { SecuritySettings, UserProfile } from "@/types";

interface ProfileModalProps {
  profile: UserProfile;
  security: SecuritySettings;
  onClose: () => void;
  onSaveProfileAndSecurity: (payload: {
    profileUpdates: {
      name: string;
      status: string;
      avatarBase64?: string;
      avatarPresetId: string;
    };
    securityUpdates: {
      normalPin?: string | null;
      panicPin?: string | null;
      defaultGhostMode: boolean;
      forceTurnRelay: boolean;
    };
  }) => Promise<void>;
  onResetIdentity: () => Promise<void>;
  onLockAppNow: () => void;
  onReplayTutorial: () => void;
  onReplayUiTour: () => void;
}

const STATUS_SUGGESTIONS = [
  "Available",
  "On the road",
  "Battery saver",
  "Nearby on Hotspot",
];

export function ProfileModal({
  profile,
  security,
  onClose,
  onSaveProfileAndSecurity,
  onResetIdentity,
  onLockAppNow,
  onReplayTutorial,
  onReplayUiTour,
}: ProfileModalProps) {
  const [name, setName] = useState(profile.name);
  const [status, setStatus] = useState(profile.status);
  const [avatarPresetId, setAvatarPresetId] = useState(profile.avatarPresetId);
  const [avatarBase64, setAvatarBase64] = useState<string | undefined>(
    profile.avatarBase64
  );

  // Security controls
  const [defaultGhostMode, setDefaultGhostMode] = useState(
    security.defaultGhostMode
  );
  const [forceTurnRelay, setForceTurnRelay] = useState(
    Boolean(security.forceTurnRelay)
  );
  const turnReady = isTurnConfigured();
  const [normalPinInput, setNormalPinInput] = useState("");
  const [panicPinInput, setPanicPinInput] = useState("");
  const [clearNormalPin, setClearNormalPin] = useState(false);
  const [clearPanicPin, setClearPanicPin] = useState(false);
  const [securityError, setSecurityError] = useState<string | null>(null);

  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const hasNormalPin = Boolean(security.normalPinHash) && !clearNormalPin;
  const hasPanicPin = Boolean(security.panicPinHash) && !clearPanicPin;

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadError(null);
    try {
      const compressed = await compressAvatarImage(file);
      setAvatarBase64(compressed);
    } catch {
      setUploadError("Could not process image. Please try another photo.");
    }
  };

  const handleCopyFingerprint = async () => {
    try {
      await navigator.clipboard.writeText(profile.fingerprint);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityError(null);

    if (normalPinInput && !/^\d{4}$/.test(normalPinInput)) {
      setSecurityError("App Lock PIN must be exactly 4 digits.");
      return;
    }
    if (panicPinInput && !/^\d{4}$/.test(panicPinInput)) {
      setSecurityError("Panic Wipe PIN must be exactly 4 digits.");
      return;
    }
    if (normalPinInput && panicPinInput && normalPinInput === panicPinInput) {
      setSecurityError("Panic PIN must be different from your App Lock PIN.");
      return;
    }
    if (panicPinInput && !hasNormalPin && !normalPinInput) {
      setSecurityError("Set a 4-digit App Lock PIN first to use a Panic PIN.");
      return;
    }

    const cleanName = name.trim() || "Zirla User";
    const cleanStatus = status.trim() || "Available";
    setSaving(true);
    try {
      await onSaveProfileAndSecurity({
        profileUpdates: {
          name: cleanName,
          status: cleanStatus,
          avatarBase64,
          avatarPresetId,
        },
        securityUpdates: {
          normalPin: clearNormalPin
            ? null
            : normalPinInput
              ? normalPinInput
              : undefined,
          panicPin: clearPanicPin || clearNormalPin
            ? null
            : panicPinInput
              ? panicPinInput
              : undefined,
          defaultGhostMode,
          forceTurnRelay,
        },
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setSaving(true);
    try {
      await onResetIdentity();
      setConfirmReset(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/35 backdrop-blur-[2px] md:items-center md:p-6">
      <motion.div
        initial={{ y: 48, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 48, opacity: 0 }}
        transition={{ type: "spring", stiffness: 360, damping: 34 }}
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-[28px] bg-white px-4 pt-5 pb-8 shadow-2xl will-change-transform sm:rounded-t-[32px] sm:px-5 md:rounded-[32px] safe-pb"
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ZirlaMascot size={38} />
            <div>
              <h2 className="text-[18px] font-bold text-[#1E293B]">
                Zirla Profile &amp; Security
              </h2>
              <p className="text-[12px] text-[#94A3B8]">
                ECDH + AES-256 E2EE • Auto-syncs to peers (v{profile.profileVersion})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile modal"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-[#1E293B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-5 space-y-5">
          {/* Avatar Preview & Upload */}
          <div className="flex flex-col items-center">
            <div className="relative">
              <AvatarBadge
                name={name || profile.name}
                avatarBase64={avatarBase64}
                avatarPresetId={avatarPresetId}
                size="xl"
                showStatusDot
                isOnline
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Upload custom avatar photo"
                className="absolute -right-1 bottom-0 flex h-9 w-9 items-center justify-center rounded-full bg-[#1E293B] text-white ring-2 ring-white shadow-md transition active:scale-95"
              >
                <Camera className="h-4 w-4" />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handlePhotoUpload}
                className="hidden"
              />
            </div>

            {avatarBase64 && (
              <button
                type="button"
                onClick={() => setAvatarBase64(undefined)}
                className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-[#EF4444]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Remove custom photo</span>
              </button>
            )}

            {uploadError && (
              <p className="mt-1.5 text-[12px] text-[#EF4444]">{uploadError}</p>
            )}

            {/* 8 Built-in Minimalist Pastel Avatars */}
            <div className="mt-4 w-full">
              <p className="mb-2 text-[12px] font-semibold text-slate-500">
                Or pick a minimalist pastel avatar
              </p>
              <div className="grid grid-cols-4 gap-2.5">
                {AVATAR_PRESETS.map((preset) => {
                  const selected = !avatarBase64 && avatarPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setAvatarBase64(undefined);
                        setAvatarPresetId(preset.id);
                      }}
                      className={`flex flex-col items-center gap-1 rounded-2xl border p-2 transition ${
                        selected
                          ? "border-[#6366F1] bg-indigo-50/50"
                          : "border-slate-100 bg-slate-50/60 hover:bg-slate-100/70"
                      }`}
                    >
                      <AvatarBadge
                        name={name || profile.name}
                        avatarPresetId={preset.id}
                        size="sm"
                      />
                      <span className="truncate text-[10px] font-medium text-slate-600">
                        {preset.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Display Name */}
          <div>
            <label className="mb-1.5 block text-[12px] font-semibold text-slate-600">
              Display Name
            </label>
            <input
              type="text"
              maxLength={36}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your local display name"
              className="h-11 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 text-[14px] font-medium text-[#1E293B] outline-none focus:border-indigo-300 focus:bg-white"
            />
          </div>

          {/* Custom Status Tag */}
          <div>
            <label className="mb-1.5 block text-[12px] font-semibold text-slate-600">
              Status Tag
            </label>
            <input
              type="text"
              maxLength={48}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              placeholder="Available"
              className="h-11 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 text-[14px] text-[#1E293B] outline-none focus:border-indigo-300 focus:bg-white"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {STATUS_SUGGESTIONS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setStatus(tag)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    status === tag
                      ? "bg-[#1E293B] text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>

          {/* ECDH Cryptographic Peer Fingerprint */}
          <div className="rounded-2xl border border-slate-100 bg-[#F8F9FC] p-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[#6366F1]" />
                <span className="text-[12px] font-semibold text-[#1E293B]">
                  ECDH Public Fingerprint
                </span>
              </div>
              <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-[#94A3B8] border border-slate-100">
                ECDH P-256
              </span>
            </div>

            <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 border border-slate-100">
              <code className="font-mono text-[14px] font-bold tracking-wider text-[#1E293B]">
                {profile.fingerprint}
              </code>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopyFingerprint}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-[#1E293B]"
                >
                  {copied ? (
                    <>
                      <Check className="h-3 w-3 text-[#22C55E]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleReset}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                    confirmReset
                      ? "bg-[#EF4444] text-white"
                      : "bg-red-50 text-[#EF4444]"
                  }`}
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>{confirmReset ? "Confirm Reset" : "Regenerate"}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Default Ghost RAM-Only Mode */}
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-[#F8F9FC] p-3.5">
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-[#6366F1]">
                <Ghost className="h-4 w-4" />
              </div>
              <div>
                <p className="text-[13px] font-bold text-[#1E293B]">
                  Default Ghost RAM-Only Mode
                </p>
                <p className="text-[11px] text-[#94A3B8]">
                  Hold all chats strictly in volatile memory — zero disk writes.
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={defaultGhostMode}
              onClick={() => setDefaultGhostMode((v) => !v)}
              className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                defaultGhostMode ? "bg-[#6366F1]" : "bg-slate-200"
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 h-6 w-6 rounded-full bg-white shadow-xs transition-transform ${
                  defaultGhostMode ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>

          {/* Hide My IP (Force TURN Relay) */}
          <div className="rounded-2xl border border-slate-100 bg-[#F8F9FC] px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-[#0052FF]" />
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-[13px] font-bold text-[#1E293B]">
                      Hide My IP (Force TURN Relay)
                    </p>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${
                        turnReady
                          ? "bg-emerald-50 text-emerald-700 border border-emerald-200/80"
                          : "bg-amber-50 text-amber-700 border border-amber-200/80"
                      }`}
                    >
                      {turnReady ? "TURN Ready" : "TURN Not Set"}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">
                    Route online calls via TURN (<code>iceTransportPolicy: relay</code>) so
                    peers never see your real IP address. Audio stays E2EE.
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={forceTurnRelay}
                onClick={() => setForceTurnRelay((v) => !v)}
                className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                  forceTurnRelay ? "bg-[#0052FF]" : "bg-slate-200"
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 h-6 w-6 rounded-full bg-white shadow-xs transition-transform ${
                    forceTurnRelay ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
            {forceTurnRelay && !turnReady && (
              <p className="mt-2 rounded-xl border border-amber-100 bg-amber-50/70 px-3 py-1.5 text-[10px] font-medium text-amber-800">
                Set <code>NEXT_PUBLIC_TURN_URL</code> in env to activate strict
                IP hiding. Until then, online calls fall back to standard STUN.
              </p>
            )}
          </div>

          {/* App Lock PIN & Panic / Duress PIN */}
          <div className="space-y-3 rounded-2xl border border-slate-100 bg-[#F8F9FC] p-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-[#1E293B]" />
                <span className="text-[13px] font-bold text-[#1E293B]">
                  App Lock &amp; Duress Panic PIN
                </span>
              </div>
              {security.normalPinHash && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onLockAppNow();
                  }}
                  className="rounded-lg bg-[#1E293B] px-2.5 py-1 text-[11px] font-semibold text-white"
                >
                  Lock Now
                </button>
              )}
            </div>

            {securityError && (
              <div className="rounded-xl bg-red-50 px-3 py-2 text-[11px] font-semibold text-[#EF4444]">
                {securityError}
              </div>
            )}

            {/* Normal Unlock PIN */}
            <div className="rounded-xl bg-white p-3 border border-slate-100">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-[#1E293B]">
                  Normal Unlock PIN (4 digits)
                </span>
                <span
                  className={`text-[11px] font-semibold ${
                    hasNormalPin ? "text-[#22C55E]" : "text-[#94A3B8]"
                  }`}
                >
                  {hasNormalPin ? "Active" : "Not set"}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={normalPinInput}
                  onChange={(e) => {
                    setClearNormalPin(false);
                    setNormalPinInput(e.target.value.replace(/\D/g, "").slice(0, 4));
                  }}
                  placeholder={hasNormalPin ? "•••• (enter to change)" : "Set 4-digit PIN"}
                  className="h-9 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-[13px] tracking-widest text-[#1E293B] outline-none"
                />
                {hasNormalPin && (
                  <button
                    type="button"
                    onClick={() => {
                      setClearNormalPin(true);
                      setNormalPinInput("");
                      setClearPanicPin(true);
                      setPanicPinInput("");
                    }}
                    className="rounded-xl bg-slate-100 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600"
                  >
                    Disable
                  </button>
                )}
              </div>
            </div>

            {/* Panic / Duress Wipe PIN */}
            <div className="rounded-xl bg-white p-3 border border-red-100">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <ShieldAlert className="h-3.5 w-3.5 text-[#EF4444]" />
                  <span className="text-[12px] font-semibold text-[#1E293B]">
                    Panic / Duress PIN (4 digits)
                  </span>
                </div>
                <span
                  className={`text-[11px] font-semibold ${
                    hasPanicPin ? "text-[#EF4444]" : "text-[#94A3B8]"
                  }`}
                >
                  {hasPanicPin ? "Armed" : "Not set"}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={panicPinInput}
                  onChange={(e) => {
                    setClearPanicPin(false);
                    setPanicPinInput(e.target.value.replace(/\D/g, "").slice(0, 4));
                  }}
                  placeholder={hasPanicPin ? "•••• (enter to change)" : "Set 4-digit Panic PIN"}
                  className="h-9 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-[13px] tracking-widest text-[#1E293B] outline-none"
                />
                {hasPanicPin && (
                  <button
                    type="button"
                    onClick={() => {
                      setClearPanicPin(true);
                      setPanicPinInput("");
                    }}
                    className="rounded-xl bg-red-50 px-2.5 py-1.5 text-[11px] font-semibold text-[#EF4444]"
                  >
                    Clear
                  </button>
                )}
              </div>
              <p className="mt-2 flex items-start gap-1.5 text-[10px] leading-relaxed text-[#94A3B8]">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-500" />
                <span>
                  Entering the Panic PIN on the lock screen opens a clean empty
                  app while permanently shredding all contacts, messages, and
                  keys from IndexedDB.
                </span>
              </p>
            </div>
          </div>

          {/* Replay Welcome Slides & Interactive UI Tour */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onReplayTutorial();
              }}
              className="flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-slate-200/80 bg-[#F8F9FC] px-3 text-[12px] font-semibold text-[#1E293B] transition hover:bg-slate-100 active:scale-[0.98]"
            >
              <BookOpen className="h-4 w-4 text-[#0052FF]" />
              <span>How to Use Zirla</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onReplayUiTour();
              }}
              className="flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-slate-200/80 bg-[#F8F9FC] px-3 text-[12px] font-semibold text-[#1E293B] transition hover:bg-slate-100 active:scale-[0.98]"
            >
              <Sparkles className="h-4 w-4 text-[#6366F1]" />
              <span>UI Tour</span>
            </button>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="h-12 w-full rounded-2xl bg-[#1E293B] text-[14px] font-semibold text-white shadow-sm transition hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60"
          >
            {saving ? "Saving & Encrypting..." : "Save Profile & Security"}
          </button>
        </form>
      </motion.div>
    </div>
  );
}
