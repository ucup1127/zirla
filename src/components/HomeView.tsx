"use client";

import React, { useMemo, useState } from "react";
import { Archive, QrCode, Search, ShieldCheck, UserPlus, Users, WifiOff } from "lucide-react";
import { AvatarBadge } from "@/components/AvatarBadge";
import { ChatListRow } from "@/components/ChatListRow";
import { EmptyChatsState } from "@/components/EmptyChatsState";
import { GroupListRow } from "@/components/GroupListRow";
import { NetworkStatusBadge } from "@/components/NetworkStatusBadge";
import { ZirlaMascot } from "@/components/ZirlaMascot";
import type { GroupChat, Peer, UserProfile } from "@/types";

interface HomeViewProps {
  profile: UserProfile;
  zirlaId?: string;
  peers: Peer[];
  groups: GroupChat[];
  connectedPeerIds: string[];
  queuedCount?: number;
  onOpenProfile: () => void;
  onOpenPairing: () => void;
  onOpenAddFriend?: () => void;
  onOpenNewGroup: () => void;
  onSelectPeer: (peer: Peer) => void;
  onSelectGroup: (group: GroupChat) => void;
  onToggleArchive: (peer: Peer) => void;
  onToggleArchiveGroup: (group: GroupChat) => void;
  onWipeMessages: (peer: Peer) => void;
  onWipeGroupMessages: (group: GroupChat) => void;
}

type UnifiedListItem =
  | { kind: "peer"; data: Peer }
  | { kind: "group"; data: GroupChat };

export const HomeView = React.memo(function HomeView({
  profile,
  zirlaId,
  peers,
  groups,
  connectedPeerIds,
  queuedCount = 0,
  onOpenProfile,
  onOpenPairing,
  onOpenAddFriend,
  onOpenNewGroup,
  onSelectPeer,
  onSelectGroup,
  onToggleArchive,
  onToggleArchiveGroup,
  onWipeMessages,
  onWipeGroupMessages,
}: HomeViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);

  const archivedCount = useMemo(
    () =>
      peers.filter((p) => p.isArchived).length +
      groups.filter((g) => g.isArchived).length,
    [groups, peers]
  );

  const nearbyCount = useMemo(
    () =>
      peers.filter((p) => !p.isArchived && connectedPeerIds.includes(p.id)).length,
    [peers, connectedPeerIds]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const items: UnifiedListItem[] = [];

    for (const g of groups) {
      if (Boolean(g.isArchived) !== showArchived) continue;
      if (
        q &&
        !g.name.toLowerCase().includes(q) &&
        !g.lastMessageText.toLowerCase().includes(q)
      ) {
        continue;
      }
      items.push({ kind: "group", data: g });
    }

    for (const p of peers) {
      if (Boolean(p.isArchived) !== showArchived) continue;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.lastMessageText.toLowerCase().includes(q) &&
        !p.fingerprint.toLowerCase().includes(q)
      ) {
        continue;
      }
      items.push({ kind: "peer", data: p });
    }

    return items.sort((a, b) => {
      if (a.data.isPinned !== b.data.isPinned) return a.data.isPinned ? -1 : 1;
      return b.data.lastMessageAt - a.data.lastMessageAt;
    });
  }, [groups, peers, searchQuery, showArchived]);

  const computeGroupOnlineCount = (group: GroupChat): number => {
    let count = group.memberIds.includes(profile.fingerprint) ? 1 : 0;
    for (const mid of group.memberIds) {
      if (mid === profile.fingerprint) continue;
      if (connectedPeerIds.includes(mid)) {
        count += 1;
      }
    }
    return count;
  };

  return (
    <div className="flex min-h-[100dvh] w-full flex-col bg-zirla-grid lg:min-h-0 lg:h-full">
      {/* Top Header Area with subtle grid background */}
      <header className="px-3 pt-4 pb-3 sm:px-5 sm:pt-8 sm:pb-5 safe-pt">
        <div className="flex items-start justify-between gap-2 sm:gap-3">
          <div className="min-w-0 flex-1">
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/70 bg-white/90 px-2 py-0.5 sm:gap-2 sm:px-2.5 sm:py-1 shadow-2xs">
                <ZirlaMascot size={22} className="rounded-full border-0 shadow-none" />
                <span className="text-[12px] font-bold tracking-tight text-[#1E293B]">
                  Zirla
                </span>
              </div>
              <NetworkStatusBadge
                queuedCount={queuedCount}
                zirlaId={zirlaId ?? profile.fingerprint}
              />
            </div>
            <h1 className="text-[20px] font-bold leading-[1.15] tracking-tight text-slate-900 min-[340px]:text-[24px] sm:text-[28px] lg:text-[24px]">
              Connect With
              <br />
              Your Friends!
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white/85 px-2.5 py-1 text-[11px] font-medium text-slate-500 border border-slate-200/60">
                <span
                  className={`h-2 w-2 rounded-full ${
                    nearbyCount > 0 ? "bg-[#22C55E]" : "bg-slate-300"
                  }`}
                />
                <span>{nearbyCount} nearby</span>
              </div>
              <div
                data-tour-id="tour-security-pill"
                className="hidden min-[300px]:inline-flex items-center gap-1 rounded-full bg-white/85 px-2.5 py-1 text-[10px] font-semibold text-[#1E293B] border border-slate-200/60"
              >
                <ShieldCheck className="h-3 w-3 shrink-0 text-[#22C55E]" />
                <span className="truncate">Zirla LAN Vault • Host-Only • AES-256</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            data-tour-id="tour-profile-btn"
            onClick={onOpenProfile}
            aria-label="Open local profile settings"
            className="group relative shrink-0 rounded-full p-0.5 transition-transform active:scale-95"
          >
            <AvatarBadge
              name={profile.name}
              avatarBase64={profile.avatarBase64}
              avatarPresetId={profile.avatarPresetId}
              size="md"
              showStatusDot
              isOnline
            />
          </button>
        </div>

        {/* Search & Quick Connect Bar */}
        <div className="mt-3.5 flex items-center gap-2 sm:mt-5 sm:gap-2.5">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-[17px] w-[17px] -translate-y-1/2 text-[#94A3B8] sm:left-3.5 sm:h-[18px] sm:w-[18px]"
              strokeWidth={2}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search..."
              className="h-10 w-full rounded-2xl border border-slate-100 bg-white/90 pl-9 pr-3 text-[13px] text-[#1E293B] placeholder:text-[#94A3B8] shadow-sm outline-none transition focus:border-indigo-200 focus:ring-2 focus:ring-indigo-100/70 sm:h-12 sm:pl-10 sm:pr-4 sm:text-[14px]"
            />
          </div>

          {onOpenAddFriend && (
            <button
              type="button"
              onClick={onOpenAddFriend}
              aria-label="Add friend online via invite code"
              title="Add friend online via Zirla ID or Invite Code"
              className="flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-2xl bg-[#6366F1] px-3 text-[12px] font-semibold text-white shadow-sm transition hover:bg-indigo-600 active:scale-95 sm:h-12 sm:px-3.5 sm:text-[13px]"
            >
              <UserPlus className="h-4 w-4" strokeWidth={2.2} />
              <span className="hidden min-[360px]:inline">Add</span>
            </button>
          )}

          <button
            type="button"
            data-tour-id="tour-pair-offline"
            onClick={onOpenPairing}
            aria-label="Pair Offline via QR"
            className="flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-2xl bg-[#1E293B] px-3 text-[12px] font-semibold text-white shadow-sm transition hover:bg-slate-800 active:scale-95 sm:h-12 sm:px-3.5 sm:text-[13px]"
          >
            <QrCode className="h-4 w-4 text-emerald-400" strokeWidth={2.2} />
            <span className="hidden min-[330px]:inline">Pair</span>
            <span className="hidden sm:inline lg:hidden xl:inline">Offline</span>
          </button>
        </div>
      </header>

      {/* White Rounded Chat List Container */}
      <main className="flex flex-1 flex-col rounded-t-[24px] bg-white px-3 pt-4 pb-6 shadow-[0_-8px_30px_rgba(0,0,0,0.03)] sm:rounded-t-[32px] sm:px-5 sm:pt-6 sm:pb-8 lg:rounded-t-none lg:border-t lg:border-slate-100 lg:shadow-none lg:overflow-y-auto safe-pb">
        <div className="mb-3 flex items-center justify-between gap-2">
          <span className="text-[12px] font-semibold uppercase tracking-wider text-[#94A3B8]">
            {showArchived ? "Archived Chats" : "Local Peers & Chats"}
          </span>

          <div className="flex items-center gap-1.5">
            {!showArchived && (
              <button
                type="button"
                data-tour-id="tour-new-group"
                onClick={onOpenNewGroup}
                className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-[#1E293B] transition hover:bg-slate-200/70 active:scale-95"
              >
                <Users className="h-3 w-3 text-[#6366F1]" />
                <span>New Group</span>
              </button>
            )}

            {archivedCount > 0 && (
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-[#1E293B] transition hover:bg-slate-200/70"
              >
                <Archive className="h-3 w-3" />
                <span>
                  {showArchived ? "Back to Chats" : `Archived (${archivedCount})`}
                </span>
              </button>
            )}
          </div>
        </div>

        {filteredItems.length === 0 ? (
          !searchQuery && !showArchived ? (
            <EmptyChatsState onPairFirstFriend={onOpenPairing} />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-50 text-[#94A3B8]">
                <WifiOff className="h-6 w-6" />
              </div>
              <p className="mt-3 text-[15px] font-semibold text-[#1E293B]">
                {searchQuery ? "No matching local chats" : "No archived chats"}
              </p>
              <p className="mt-1 max-w-[260px] text-[13px] text-[#94A3B8]">
                {searchQuery
                  ? "Try searching a different contact name or fingerprint."
                  : "Swipe left on any conversation to archive it here."}
              </p>
            </div>
          )
        ) : (
          <div className="divide-y divide-[#F1F5F9]">
            {filteredItems.map((item, idx) =>
              item.kind === "group" ? (
                <GroupListRow
                  key={item.data.id}
                  group={item.data}
                  onlineCount={computeGroupOnlineCount(item.data)}
                  totalMembers={item.data.memberIds.length}
                  dataTourId={idx === 0 ? "tour-chat-area" : undefined}
                  onSelect={onSelectGroup}
                  onToggleArchive={onToggleArchiveGroup}
                  onWipeMessages={onWipeGroupMessages}
                />
              ) : (
                <ChatListRow
                  key={item.data.id}
                  peer={item.data}
                  isLiveConnected={connectedPeerIds.includes(item.data.id)}
                  dataTourId={idx === 0 ? "tour-chat-area" : undefined}
                  onSelect={onSelectPeer}
                  onToggleArchive={onToggleArchive}
                  onWipeMessages={onWipeMessages}
                />
              )
            )}
          </div>
        )}
      </main>
    </div>
  );
});
