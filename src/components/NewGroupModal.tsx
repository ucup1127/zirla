"use client";

import React, { useState } from "react";
import { motion } from "framer-motion";
import {
  Check,
  Compass,
  Flame,
  Mountain,
  Radio,
  Shield,
  ShieldCheck,
  Tent,
  Users,
  X,
  Zap,
} from "lucide-react";
import { AvatarBadge } from "@/components/AvatarBadge";
import { GroupAvatarBadge } from "@/components/GroupAvatarBadge";
import { AVATAR_PRESETS } from "@/lib/avatars";
import type { GroupIconId, Peer } from "@/types";

interface NewGroupModalProps {
  peers: Peer[];
  connectedPeerIds: string[];
  onClose: () => void;
  onCreateGroup: (input: {
    name: string;
    iconId: GroupIconId;
    avatarPresetId: string;
    memberIds: string[];
  }) => Promise<void>;
}

const GROUP_ICONS: Array<{
  id: GroupIconId;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "users", Icon: Users },
  { id: "radio", Icon: Radio },
  { id: "compass", Icon: Compass },
  { id: "mountain", Icon: Mountain },
  { id: "tent", Icon: Tent },
  { id: "flame", Icon: Flame },
  { id: "shield", Icon: Shield },
  { id: "zap", Icon: Zap },
];

export function NewGroupModal({
  peers,
  connectedPeerIds,
  onClose,
  onCreateGroup,
}: NewGroupModalProps) {
  const [name, setName] = useState("");
  const [iconId, setIconId] = useState<GroupIconId>("radio");
  const [avatarPresetId, setAvatarPresetId] = useState<string>("pastel-indigo");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleMember = (peerId: string) => {
    setSelectedIds((prev) =>
      prev.includes(peerId) ? prev.filter((id) => id !== peerId) : [...prev, peerId]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanName = name.trim();
    if (!cleanName) {
      setError("Enter a group name.");
      return;
    }
    if (selectedIds.length === 0) {
      setError("Select at least one peer to invite.");
      return;
    }
    setCreating(true);
    try {
      await onCreateGroup({
        name: cleanName,
        iconId,
        avatarPresetId,
        memberIds: selectedIds,
      });
      onClose();
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/35 backdrop-blur-[2px] md:items-center md:p-6">
      <motion.div
        initial={{ y: 48, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 48, opacity: 0 }}
        transition={{ type: "spring", stiffness: 360, damping: 34 }}
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-[28px] bg-white px-4 pt-5 pb-8 shadow-2xl will-change-transform sm:rounded-t-[32px] sm:px-5 md:rounded-[32px] safe-pb"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[18px] font-bold text-[#1E293B]">
              New Local Group
            </h2>
            <p className="text-[12px] text-[#94A3B8]">
              Host-Relay star topology • AES-256 Group Key
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close new group modal"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-[#1E293B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-5">
          {/* Group Badge Preview + Name Input */}
          <div className="flex items-center gap-3.5">
            <GroupAvatarBadge
              iconId={iconId}
              avatarPresetId={avatarPresetId}
              size="lg"
              hasOnlineMembers
            />
            <div className="flex-1">
              <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                Group Name
              </label>
              <input
                type="text"
                maxLength={32}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Basecamp Radio"
                className="h-11 w-full rounded-2xl border border-slate-200 bg-slate-50 px-3.5 text-[14px] font-semibold text-[#1E293B] outline-none focus:border-indigo-300 focus:bg-white"
              />
            </div>
          </div>

          {/* Icon & Pastel Color Picker */}
          <div className="space-y-3 rounded-2xl border border-slate-100 bg-[#F8F9FC] p-3.5">
            <div>
              <p className="mb-2 text-[11px] font-semibold text-slate-500">
                Group Icon
              </p>
              <div className="grid grid-cols-8 gap-1.5">
                {GROUP_ICONS.map(({ id, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setIconId(id)}
                    className={`flex h-9 items-center justify-center rounded-xl transition ${
                      iconId === id
                        ? "bg-[#1E293B] text-white shadow-xs"
                        : "bg-white text-slate-600 border border-slate-100"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-2 text-[11px] font-semibold text-slate-500">
                Badge Color
              </p>
              <div className="grid grid-cols-8 gap-2">
                {AVATAR_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setAvatarPresetId(preset.id)}
                    aria-label={preset.label}
                    className={`h-7 w-7 rounded-full border-2 transition ${
                      avatarPresetId === preset.id
                        ? "scale-110 border-[#1E293B]"
                        : "border-white"
                    }`}
                    style={{ backgroundColor: preset.bgHex }}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Participant Selection */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[12px] font-semibold text-slate-600">
                Select Local Peers ({selectedIds.length} selected)
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600">
                <ShieldCheck className="h-3 w-3" />
                <span>Keys sent via E2EE</span>
              </span>
            </div>

            {peers.length === 0 ? (
              <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4 text-center text-[12px] text-[#94A3B8]">
                No local peers paired yet. Pair offline via QR first.
              </div>
            ) : (
              <div className="max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-2xl border border-slate-100 bg-white px-3">
                {peers.map((peer) => {
                  const selected = selectedIds.includes(peer.id);
                  const online = connectedPeerIds.includes(peer.id);
                  return (
                    <button
                      key={peer.id}
                      type="button"
                      onClick={() => toggleMember(peer.id)}
                      className="flex w-full items-center justify-between py-2.5 text-left"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <AvatarBadge
                          name={peer.name}
                          avatarBase64={peer.avatarBase64}
                          avatarPresetId={peer.avatarPresetId}
                          size="sm"
                          showStatusDot
                          isOnline={online}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[14px] font-semibold text-[#1E293B]">
                              {peer.name}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#94A3B8]">
                            {online ? "Online on Wi-Fi / Hotspot" : "Offline"}
                          </p>
                        </div>
                      </div>

                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition ${
                          selected
                            ? "border-[#6366F1] bg-[#6366F1] text-white"
                            : "border-slate-200 bg-slate-50"
                        }`}
                      >
                        {selected && <Check className="h-3.5 w-3.5" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {error && (
            <p className="rounded-xl bg-red-50 px-3 py-2 text-[12px] font-semibold text-[#EF4444]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={creating}
            className="h-12 w-full rounded-2xl bg-[#1E293B] text-[14px] font-semibold text-white shadow-sm transition hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60"
          >
            {creating ? "Generating AES-256 Group Key..." : "Create Encrypted Group"}
          </button>
        </form>
      </motion.div>
    </div>
  );
}
