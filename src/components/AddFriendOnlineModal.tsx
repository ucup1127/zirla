"use client";

import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { QRCodeSVG } from "qrcode.react";
import {
  Check,
  Copy,
  Link2,
  Share2,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  X,
} from "lucide-react";
import { AvatarBadge } from "@/components/AvatarBadge";
import {
  buildOwnInviteCode,
  decodeAndVerifyInvite,
  type DecodedZirlaInvite,
} from "@/lib/invite";
import type { IdentityKeyRecord, UserProfile } from "@/types";

interface AddFriendOnlineModalProps {
  profile: UserProfile;
  identity: IdentityKeyRecord;
  initialTab?: "share" | "add";
  initialCode?: string;
  onClose: () => void;
  onAddFriend: (invite: DecodedZirlaInvite) => Promise<void> | void;
}

export function AddFriendOnlineModal({
  profile,
  identity,
  initialTab = "share",
  initialCode = "",
  onClose,
  onAddFriend,
}: AddFriendOnlineModalProps) {
  const [tab, setTab] = useState<"share" | "add">(
    initialCode ? "add" : initialTab
  );
  const [ownCode, setOwnCode] = useState("");
  const [ownUrl, setOwnUrl] = useState("");
  const [ownZirlaId, setOwnZirlaId] = useState(
    identity.zirlaId ?? identity.fingerprint
  );
  const [ownShortId, setOwnShortId] = useState(identity.fingerprint);
  const [copiedField, setCopiedField] = useState<"id" | "code" | "link" | null>(
    null
  );

  const [pasteValue, setPasteValue] = useState(initialCode);
  const [decodedInvite, setDecodedInvite] = useState<DecodedZirlaInvite | null>(
    null
  );
  const [decodeError, setDecodeError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    let active = true;
    void buildOwnInviteCode(profile, identity).then((res) => {
      if (!active) return;
      setOwnCode(res.code);
      setOwnUrl(res.url);
      setOwnZirlaId(res.zirlaId);
      setOwnShortId(res.shortId);
    });
    return () => {
      active = false;
    };
  }, [identity, profile]);

  useEffect(() => {
    let active = true;
    const trimmed = pasteValue.trim();
    if (!trimmed) {
      setDecodedInvite(null);
      setDecodeError(null);
      return;
    }

    void decodeAndVerifyInvite(trimmed).then((result) => {
      if (!active) return;
      if (!result.ok) {
        setDecodedInvite(null);
        setDecodeError(result.error);
        return;
      }
      if (
        result.invite.zirlaId.toLowerCase() === ownZirlaId.toLowerCase()
      ) {
        setDecodedInvite(null);
        setDecodeError("That is your own Zirla ID. Share it with a friend instead.");
        return;
      }
      setDecodedInvite(result.invite);
      setDecodeError(null);
    });

    return () => {
      active = false;
    };
  }, [ownZirlaId, pasteValue]);

  const copyText = async (value: string, field: "id" | "code" | "link") => {
    if (!value || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard may be restricted in non-HTTPS contexts
    }
  };

  const handleNativeShare = async () => {
    if (!ownUrl || typeof navigator === "undefined" || !navigator.share) return;
    try {
      await navigator.share({
        title: `Add ${profile.name} on Zirla`,
        text: `Connect with me securely on Zirla (E2EE, no phone number). My Zirla ID: ${ownShortId}`,
        url: ownUrl,
      });
    } catch {
      // User cancelled share sheet
    }
  };

  const handleConfirmAdd = async () => {
    if (!decodedInvite || adding) return;
    setAdding(true);
    try {
      await onAddFriend(decodedInvite);
      onClose();
    } finally {
      setAdding(false);
    }
  };

  const canShareNative =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 backdrop-blur-[2px] md:items-center md:p-6">
      <motion.div
        initial={{ y: 48, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 48, opacity: 0 }}
        transition={{ type: "spring", stiffness: 360, damping: 34 }}
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-[28px] bg-white px-4 pt-5 pb-8 shadow-2xl will-change-transform sm:rounded-t-[32px] sm:px-5 md:rounded-[32px] safe-pb"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[18px] font-bold text-[#1E293B]">
              Add Friend Online
            </h2>
            <p className="text-[12px] text-[#94A3B8]">
              Connect remotely via Zirla ID &amp; Invite Code (no phone number)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close add friend modal"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[#1E293B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setTab("share")}
            className={`h-9 rounded-xl text-[12px] font-semibold transition ${
              tab === "share"
                ? "bg-white text-[#1E293B] shadow-xs"
                : "text-slate-500 hover:text-[#1E293B]"
            }`}
          >
            My Invite
          </button>
          <button
            type="button"
            onClick={() => setTab("add")}
            className={`h-9 rounded-xl text-[12px] font-semibold transition ${
              tab === "add"
                ? "bg-white text-[#1E293B] shadow-xs"
                : "text-slate-500 hover:text-[#1E293B]"
            }`}
          >
            Add Friend
          </button>
        </div>

        {tab === "share" ? (
          <div className="mt-4 space-y-3.5">
            {/* Zirla ID Card */}
            <div className="rounded-2xl border border-slate-100 bg-[#F8F9FC] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Your Zirla ID
                </span>
                <button
                  type="button"
                  onClick={() => void copyText(ownZirlaId, "id")}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#1E293B] active:scale-95"
                >
                  {copiedField === "id" ? (
                    <>
                      <Check className="h-3 w-3 text-[#22C55E]" />
                      <span className="text-emerald-700">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3 text-slate-500" />
                      <span>Copy ID</span>
                    </>
                  )}
                </button>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-white px-3 py-2">
                <code className="font-mono text-[13px] font-bold text-[#0052FF]">
                  {ownShortId}
                </code>
                <code className="truncate font-mono text-[10px] text-[#64748B]">
                  {ownZirlaId}
                </code>
              </div>
            </div>

            {/* Scannable Online Invite QR */}
            {ownUrl && (
              <div className="flex flex-col items-center rounded-3xl border border-slate-100 bg-[#F8F9FC] p-4">
                <div className="rounded-2xl bg-white p-3 shadow-xs border border-slate-100">
                  <QRCodeSVG
                    value={ownUrl}
                    size={168}
                    level="M"
                    includeMargin={false}
                  />
                </div>
                <p className="mt-2.5 text-center text-[11px] text-[#64748B]">
                  Scan this QR or share your Invite Link / Code below.
                </p>
              </div>
            )}

            {/* Action Buttons */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={!ownCode}
                onClick={() => void copyText(ownCode, "code")}
                className="flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white text-[13px] font-semibold text-[#1E293B] transition hover:bg-slate-50 active:scale-[0.98] disabled:opacity-50"
              >
                {copiedField === "code" ? (
                  <>
                    <Check className="h-4 w-4 text-[#22C55E]" />
                    <span>Code Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4 text-slate-600" />
                    <span>Copy Invite Code</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={!ownUrl}
                onClick={() => void copyText(ownUrl, "link")}
                className="flex h-11 items-center justify-center gap-1.5 rounded-2xl bg-[#1E293B] text-[13px] font-semibold text-white transition hover:bg-slate-800 active:scale-[0.98] disabled:opacity-50"
              >
                {copiedField === "link" ? (
                  <>
                    <Check className="h-4 w-4 text-emerald-400" />
                    <span>Link Copied</span>
                  </>
                ) : (
                  <>
                    <Link2 className="h-4 w-4 text-emerald-400" />
                    <span>Copy Invite Link</span>
                  </>
                )}
              </button>
            </div>

            {canShareNative && (
              <button
                type="button"
                disabled={!ownUrl}
                onClick={() => void handleNativeShare()}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-[#6366F1] text-[13px] font-semibold text-white shadow-sm transition hover:bg-indigo-600 active:scale-[0.98] disabled:opacity-50"
              >
                <Share2 className="h-4 w-4" />
                <span>Share via Other App</span>
              </button>
            )}
          </div>
        ) : (
          <div className="mt-4 space-y-3.5">
            <div>
              <label
                htmlFor="zirla-invite-input"
                className="mb-1.5 block text-[12px] font-semibold text-[#1E293B]"
              >
                Friend&apos;s Invite Code or Link
              </label>
              <textarea
                id="zirla-invite-input"
                rows={4}
                value={pasteValue}
                onChange={(e) => setPasteValue(e.target.value)}
                placeholder="Paste ZRL1:... code or https://.../?add=ZRL1:..."
                className="w-full resize-none rounded-2xl border border-slate-200 bg-[#F8F9FC] p-3 font-mono text-[12px] text-[#1E293B] placeholder:font-sans placeholder:text-[#94A3B8] outline-none transition focus:border-indigo-300 focus:bg-white"
              />
            </div>

            {decodeError && (
              <div className="flex items-start gap-2 rounded-2xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-[12px] font-medium text-red-700">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{decodeError}</span>
              </div>
            )}

            {decodedInvite && (
              <div className="rounded-2xl border border-emerald-200/70 bg-emerald-50/50 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <AvatarBadge
                      name={decodedInvite.name}
                      avatarPresetId={decodedInvite.avatarPresetId}
                      size="md"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-[14px] font-bold text-[#1E293B]">
                        {decodedInvite.name}
                      </p>
                      <code className="font-mono text-[11px] font-semibold text-[#64748B]">
                        {decodedInvite.shortId}
                      </code>
                    </div>
                  </div>
                  {decodedInvite.identityHashVerified && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10px] font-bold text-emerald-700 border border-emerald-200">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>Key Match</span>
                    </span>
                  )}
                </div>
                <p className="mt-2 truncate text-[11px] text-[#64748B]">
                  {decodedInvite.status}
                </p>
              </div>
            )}

            <button
              type="button"
              disabled={!decodedInvite || adding}
              onClick={() => void handleConfirmAdd()}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#1E293B] text-[14px] font-semibold text-white shadow-sm transition hover:bg-slate-800 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <UserPlus className="h-4 w-4 text-emerald-400" />
              <span>{adding ? "Adding Contact..." : "Add & Start Chat"}</span>
            </button>

            <p className="text-center text-[11px] text-[#94A3B8]">
              After adding, compare your 4-emoji / 6-digit SAS code to verify
              end-to-end encryption.
            </p>
          </div>
        )}
      </motion.div>
    </div>
  );
}
