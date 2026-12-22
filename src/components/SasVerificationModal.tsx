"use client";

import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  X,
} from "lucide-react";
import { AvatarBadge } from "@/components/AvatarBadge";
import { generateSAS, type ShortAuthenticationString } from "@/lib/crypto";
import {
  getContact,
  markContactSasVerified,
  revokeContactSas,
  upsertContact,
} from "@/lib/storage";
import type { IdentityKeyRecord, Peer } from "@/types";

interface SasVerificationModalProps {
  peer: Peer;
  localIdentity: IdentityKeyRecord;
  onClose: () => void;
  onVerifiedChange?: (peerId: string, verified: boolean) => void;
}

export function SasVerificationModal({
  peer,
  localIdentity,
  onClose,
  onVerifiedChange,
}: SasVerificationModalProps) {
  const [sas, setSas] = useState<ShortAuthenticationString | null>(null);
  const [verified, setVerified] = useState(false);
  const [verifiedAt, setVerifiedAt] = useState<number | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  const hasRemoteKey = Boolean(peer.ecdhPublicKeyJwk?.x && peer.ecdhPublicKeyJwk?.y);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const remoteKeyOrId = peer.ecdhPublicKeyJwk ?? peer.fingerprint;
      const [computedSas, contact] = await Promise.all([
        generateSAS(localIdentity.ecdhPublicKeyJwk, remoteKeyOrId),
        getContact(peer.id),
      ]);
      if (!active) return;
      setSas(computedSas);
      if (contact) {
        setVerified(contact.sasVerified);
        setVerifiedAt(contact.verifiedAt);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [localIdentity.ecdhPublicKeyJwk, peer.ecdhPublicKeyJwk, peer.fingerprint, peer.id]);

  const handleMarkVerified = async () => {
    if (!sas) return;
    setSaving(true);
    try {
      const existing = await getContact(peer.id);
      if (!existing) {
        await upsertContact({
          zirlaId: peer.id,
          name: peer.name,
          status: peer.status,
          avatarBase64: peer.avatarBase64,
          avatarPresetId: peer.avatarPresetId,
          ecdhPublicKeyJwk: peer.ecdhPublicKeyJwk ?? {
            kty: "EC",
            crv: "P-256",
            x: "",
            y: "",
          },
          sasVerified: true,
          sasDigits: sas.digits,
          sasEmojis: sas.emojis,
          verifiedAt: Date.now(),
          lastSeenAt: Date.now(),
          createdAt: peer.createdAt,
        });
      } else {
        await markContactSasVerified(peer.id, sas.digits, sas.emojis);
      }
      setVerified(true);
      setVerifiedAt(Date.now());
      onVerifiedChange?.(peer.id, true);
    } finally {
      setSaving(false);
    }
  };

  const handleRevoke = async () => {
    setSaving(true);
    try {
      await revokeContactSas(peer.id);
      setVerified(false);
      setVerifiedAt(undefined);
      onVerifiedChange?.(peer.id, false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[55] flex items-end justify-center bg-slate-900/40 backdrop-blur-[2px] md:items-center md:p-6">
      <motion.div
        initial={{ y: 48, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 48, opacity: 0 }}
        transition={{ type: "spring", stiffness: 360, damping: 34 }}
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-[28px] bg-white px-4 pt-5 pb-8 shadow-2xl will-change-transform sm:rounded-t-[32px] sm:px-5 md:rounded-[32px] safe-pb"
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[#0052FF]" />
            <h2 className="text-[18px] font-bold text-[#1E293B]">
              Verify Security Code (SAS)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close SAS verification"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-[#1E293B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Peer Summary */}
        <div className="mt-4 flex items-center justify-between rounded-2xl border border-slate-100 bg-[#F8F9FC] p-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <AvatarBadge
              name={peer.name}
              avatarBase64={peer.avatarBase64}
              avatarPresetId={peer.avatarPresetId}
              size="md"
            />
            <div className="min-w-0">
              <p className="truncate text-[14px] font-bold text-[#1E293B]">
                {peer.name}
              </p>
              <code className="font-mono text-[11px] font-semibold text-[#64748B]">
                {peer.fingerprint}
              </code>
            </div>
          </div>

          {verified ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 border border-emerald-200/80">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Verified</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-700 border border-amber-200/80">
              <ShieldAlert className="h-3.5 w-3.5" />
              <span>Unverified</span>
            </span>
          )}
        </div>

        <p className="mt-4 text-center text-[13px] leading-relaxed text-[#64748B]">
          Compare these <strong className="text-[#1E293B]">4 emojis</strong> and{" "}
          <strong className="text-[#1E293B]">6-digit code</strong> with{" "}
          {peer.name} in person or over voice call to confirm zero
          Man-in-the-Middle tampering.
        </p>

        {!hasRemoteKey && (
          <div className="mt-3 rounded-2xl bg-amber-50 px-3.5 py-2.5 text-[11px] font-medium text-amber-800 border border-amber-100">
            Pair via QR or Signaling to exchange full ECDH public keys. Fingerprint
            fallback SAS is displayed below.
          </div>
        )}

        {/* Deterministic 4-Emoji & 6-Digit SAS Box */}
        <div className="mt-4 rounded-3xl border border-slate-100 bg-[#F8F9FC] p-5 text-center">
          <div className="flex items-center justify-center gap-4 text-[34px] leading-none">
            {(sas?.emojis ?? ["🔒", "🔑", "🛡️", "⚡"]).map((emoji, i) => (
              <span
                key={i}
                className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white shadow-xs border border-slate-100"
              >
                {emoji}
              </span>
            ))}
          </div>

          <div className="mt-4 inline-flex items-center justify-center rounded-2xl bg-white px-5 py-2.5 border border-slate-200/70 shadow-2xs">
            <code className="font-mono text-[24px] font-extrabold tracking-[0.22em] text-[#1E293B]">
              {sas ? `${sas.digits.slice(0, 3)} ${sas.digits.slice(3)}` : "000 000"}
            </code>
          </div>

          {verifiedAt && (
            <p className="mt-2.5 text-[11px] font-medium text-emerald-600">
              Verified on {new Date(verifiedAt).toLocaleDateString()}
            </p>
          )}
        </div>

        {/* Actions */}
        <div className="mt-5 space-y-2.5">
          {!verified ? (
            <button
              type="button"
              disabled={saving || !sas}
              onClick={handleMarkVerified}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#22C55E] text-[14px] font-semibold text-white shadow-sm transition hover:bg-emerald-600 active:scale-[0.99] disabled:opacity-60"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>{saving ? "Saving..." : "Mark as Verified"}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={handleRevoke}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-red-50 text-[13px] font-semibold text-[#EF4444] transition hover:bg-red-100/80 active:scale-[0.99]"
            >
              <ShieldOff className="h-4 w-4" />
              <span>Revoke Verification</span>
            </button>
          )}
        </div>
      </motion.div>
    </div>
  );
}
