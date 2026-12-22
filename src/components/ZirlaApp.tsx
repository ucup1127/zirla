"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { AnimatePresence } from "framer-motion";
import { ChatRoomView, type ActiveFileTransfer } from "@/components/ChatRoomView";
import { HomeView } from "@/components/HomeView";
import { ZirlaMascot } from "@/components/ZirlaMascot";
import { compressChatPhoto } from "@/lib/avatars";
import { blobUrlRegistry } from "@/lib/blobUrls";
import {
  decryptWithGroupKey,
  deriveSessionKey,
  deriveZirlaId,
  encryptMessage,
  encryptWithGroupKey,
  exportPublicKeyToPem,
  formatShortZirlaId,
  generateGroupSessionKeyBase64,
  importGroupSessionKey,
} from "@/lib/crypto";
import { networkManager, NetworkMode } from "@/lib/network-manager";
import { HybridSignalingClient } from "@/lib/signaling";
import type { DecodedZirlaInvite } from "@/lib/invite";
import {
  getAllContacts,
  getAllOutboxItems,
  queueOfflineMessage,
  shredHybridStorage,
  upsertContact,
} from "@/lib/storage";
import {
  addMessage,
  batchUpdateMessages,
  deleteMessage,
  getGroup,
  getGroups,
  getMessagesPage,
  getPeer,
  getPeers,
  initLocalIdentityAndProfile,
  markPeerMessagesRead,
  panicShredAllData,
  resetLocalIdentity,
  saveSecuritySettings,
  saveUserProfile,
  schedulePeerUpdate,
  updateGroup,
  updateMessage,
  updatePeer,
  upsertGroup,
  upsertPeer,
  verifyPinAttempt,
  wipePeerMessages,
} from "@/lib/db";
import { wakeLockManager } from "@/lib/wakelock";
import { LocalP2PManager } from "@/lib/webrtc";
import type {
  CallState,
  ChatMessage,
  GroupChat,
  GroupIconId,
  GroupInnerPayload,
  HybridIdentityRecord,
  IdentityKeyRecord,
  Peer,
  SecuritySettings,
  SelfDestructTtl,
  UserProfile,
} from "@/types";

const PinLockGate = dynamic(
  () => import("@/components/PinLockGate").then((m) => m.PinLockGate),
  { ssr: false }
);
const ProfileModal = dynamic(
  () => import("@/components/ProfileModal").then((m) => m.ProfileModal),
  { ssr: false }
);
const QrHandshakeModal = dynamic(
  () => import("@/components/QrHandshakeModal").then((m) => m.QrHandshakeModal),
  { ssr: false }
);
const NewGroupModal = dynamic(
  () => import("@/components/NewGroupModal").then((m) => m.NewGroupModal),
  { ssr: false }
);
const VoiceCallOverlay = dynamic(
  () => import("@/components/VoiceCallOverlay").then((m) => m.VoiceCallOverlay),
  { ssr: false }
);
const WelcomeSplash = dynamic(
  () => import("@/components/WelcomeSplash").then((m) => m.WelcomeSplash),
  { ssr: false }
);
const OnboardingTutorial = dynamic(
  () =>
    import("@/components/OnboardingTutorial").then((m) => m.OnboardingTutorial),
  { ssr: false }
);
const FeatureSpotlightTour = dynamic(
  () =>
    import("@/components/FeatureSpotlightTour").then(
      (m) => m.FeatureSpotlightTour
    ),
  { ssr: false }
);
const SasVerificationModal = dynamic(
  () =>
    import("@/components/SasVerificationModal").then(
      (m) => m.SasVerificationModal
    ),
  { ssr: false }
);
const AddFriendOnlineModal = dynamic(
  () =>
    import("@/components/AddFriendOnlineModal").then(
      (m) => m.AddFriendOnlineModal
    ),
  { ssr: false }
);

const ONBOARDING_COMPLETED_KEY = "zirla_onboarding_completed";
const SPOTLIGHT_TOUR_DONE_KEY = "zirla_spotlight_tour_done";
const GROUP_FILE_CHUNK_SIZE = 16384;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

interface GroupIncomingFileBuffer {
  fileId: string;
  groupId: string;
  originName: string;
  name: string;
  size: number;
  mime: string;
  totalChunks: number;
  timestamp: number;
  ttlSeconds?: SelfDestructTtl;
  playOnce?: boolean;
  durationMs?: number;
  chunks: Array<Uint8Array<ArrayBuffer> | null>;
  receivedCount: number;
}

function classifyMediaMessageType(
  mime: string,
  name: string
): "image" | "video" | "voice-note" | "file" {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/") && name.startsWith("vn-")) return "voice-note";
  return "file";
}

export function ZirlaApp() {
  const [identity, setIdentity] = useState<IdentityKeyRecord | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [security, setSecurity] = useState<SecuritySettings | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const [onboardingStage, setOnboardingStage] = useState<
    "checking" | "welcome" | "tutorial" | "done"
  >("checking");
  const [showSpotlightTour, setShowSpotlightTour] = useState(false);

  const [peers, setPeers] = useState<Peer[]>([]);
  const [groups, setGroups] = useState<GroupChat[]>([]);
  const [activeConversation, setActiveConversation] = useState<{
    kind: "peer" | "group";
    id: string;
  } | null>(null);
  const [diskMessages, setDiskMessages] = useState<ChatMessage[]>([]);
  const [hasMoreDiskMessages, setHasMoreDiskMessages] = useState(false);

  // Strictly volatile RAM-only Map for Ghost Mode chats (never persisted to IndexedDB/localStorage)
  const [ghostMessagesMap, setGhostMessagesMap] = useState<
    Map<string, ChatMessage[]>
  >(() => new Map());

  const [connectedPeerIds, setConnectedPeerIds] = useState<string[]>([]);
  const [typingPeers, setTypingPeers] = useState<Record<string, boolean>>({});
  const [walkiePeers, setWalkiePeers] = useState<Record<string, boolean>>({});
  const [groupSpeakerByGroupId, setGroupSpeakerByGroupId] = useState<
    Record<string, string | null>
  >({});
  const [transfersByPeer, setTransfersByPeer] = useState<
    Record<string, ActiveFileTransfer[]>
  >({});

  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showPairingModal, setShowPairingModal] = useState(false);
  const [showAddFriendModal, setShowAddFriendModal] = useState(false);
  const [pendingInviteCode, setPendingInviteCode] = useState("");
  const [showNewGroupModal, setShowNewGroupModal] = useState(false);
  const [sasVerifyPeerId, setSasVerifyPeerId] = useState<string | null>(null);
  const [sasVerifiedMap, setSasVerifiedMap] = useState<Record<string, boolean>>({});
  const [queuedCount, setQueuedCount] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const [callState, setCallState] = useState<CallState>({
    status: "idle",
    peerId: null,
    callId: null,
    startedAt: null,
    isMuted: false,
    isSpeaker: true,
  });

  const activeConversationRef = useRef<{
    kind: "peer" | "group";
    id: string;
  } | null>(null);
  const profileRef = useRef<UserProfile | null>(null);
  const peersRef = useRef<Peer[]>([]);
  const groupsRef = useRef<GroupChat[]>([]);
  const securityRef = useRef<SecuritySettings | null>(null);
  const diskMessagesRef = useRef<ChatMessage[]>([]);
  const ghostMapRef = useRef<Map<string, ChatMessage[]>>(new Map());
  const p2pRef = useRef<LocalP2PManager | null>(null);
  const signalingRef = useRef<HybridSignalingClient | null>(null);
  const reconnectSignalingRef = useRef<
    ((idRecord: IdentityKeyRecord, prof: UserProfile) => Promise<void>) | null
  >(null);
  const identityRef = useRef<IdentityKeyRecord | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  // Host-Relay deduplication & Group AES key cache
  const seenGroupMessageIdsRef = useRef<Set<string>>(new Set());
  const groupKeyCacheRef = useRef<Map<string, CryptoKey>>(new Map());
  const groupIncomingFilesRef = useRef<Map<string, GroupIncomingFileBuffer>>(
    new Map()
  );

  useEffect(() => {
    activeConversationRef.current = activeConversation;
  }, [activeConversation]);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  useEffect(() => {
    identityRef.current = identity;
  }, [identity]);

  useEffect(() => {
    peersRef.current = peers;
  }, [peers]);

  useEffect(() => {
    groupsRef.current = groups;
  }, [groups]);

  useEffect(() => {
    securityRef.current = security;
  }, [security]);

  useEffect(() => {
    diskMessagesRef.current = diskMessages;
  }, [diskMessages]);

  useEffect(() => {
    ghostMapRef.current = ghostMessagesMap;
  }, [ghostMessagesMap]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  const markGroupMessageSeen = useCallback((messageId: string): boolean => {
    const seen = seenGroupMessageIdsRef.current;
    if (seen.has(messageId)) return false;
    seen.add(messageId);
    if (seen.size > 1000) {
      const oldest = seen.values().next().value;
      if (oldest) seen.delete(oldest);
    }
    return true;
  }, []);

  const getCachedGroupKey = useCallback(
    async (group: GroupChat): Promise<CryptoKey> => {
      const cached = groupKeyCacheRef.current.get(group.id);
      if (cached) return cached;
      const imported = await importGroupSessionKey(group.groupKeyBase64);
      groupKeyCacheRef.current.set(group.id, imported);
      return imported;
    },
    []
  );

  const isGhostModeActive = useCallback(
    (item?: { ephemeralMode?: boolean } | null): boolean => {
      return Boolean(item?.ephemeralMode || securityRef.current?.defaultGhostMode);
    },
    []
  );

  const appendGhostMessage = useCallback((roomId: string, msg: ChatMessage) => {
    setGhostMessagesMap((prev) => {
      const next = new Map(prev);
      const list = next.get(roomId) ?? [];
      next.set(roomId, [...list, msg]);
      return next;
    });
  }, []);

  const updateGhostMessage = useCallback(
    (roomId: string, msgId: string, updates: Partial<ChatMessage>) => {
      setGhostMessagesMap((prev) => {
        const next = new Map(prev);
        const list = next.get(roomId);
        if (!list) return prev;
        next.set(
          roomId,
          list.map((m) => (m.id === msgId ? { ...m, ...updates } : m))
        );
        return next;
      });
    },
    []
  );

  const wipeGhostMessagesForRoom = useCallback((roomId: string) => {
    const existing = ghostMapRef.current.get(roomId);
    if (existing) {
      blobUrlRegistry.revokeMany(existing.map((m) => m.id));
    }
    setGhostMessagesMap((prev) => {
      if (!prev.has(roomId)) return prev;
      const next = new Map(prev);
      next.delete(roomId);
      return next;
    });
  }, []);

  const refreshLists = useCallback(async () => {
    const [peerList, groupList, contactsList, outboxList] = await Promise.all([
      getPeers(),
      getGroups(),
      getAllContacts(),
      getAllOutboxItems(),
    ]);
    setPeers(peerList);
    setGroups(groupList);
    setQueuedCount(outboxList.length);
    const verified: Record<string, boolean> = {};
    for (const c of contactsList) {
      verified[c.zirlaId] = c.sasVerified;
    }
    setSasVerifiedMap(verified);
  }, []);

  const refreshActiveDiskMessages = useCallback(async (roomId: string) => {
    const { messages, hasMore } = await getMessagesPage(roomId, 50);
    setDiskMessages(messages);
    setHasMoreDiskMessages(hasMore);
  }, []);

  const handleLoadEarlierMessages = useCallback(async () => {
    if (!activeConversationRef.current || diskMessagesRef.current.length === 0) {
      return;
    }
    const oldestTs = diskMessagesRef.current[0].timestamp;
    const { messages: older, hasMore } = await getMessagesPage(
      activeConversationRef.current.id,
      50,
      oldestTs
    );
    setDiskMessages((prev) => [...older, ...prev]);
    setHasMoreDiskMessages(hasMore);
  }, []);

  // Self-Destructing Messages Sweeper
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();

      const expiredDisk = diskMessagesRef.current.filter(
        (m) => (m.ttlSeconds ?? 0) > 0 && m.readAt && now >= m.readAt + m.ttlSeconds! * 1000
      );
      if (expiredDisk.length > 0) {
        const expiredIds = expiredDisk.map((m) => m.id);
        const expiredSet = new Set(expiredIds);
        blobUrlRegistry.revokeMany(expiredIds);
        setDiskMessages((prev) => prev.filter((m) => !expiredSet.has(m.id)));
        void Promise.all(expiredIds.map((id) => deleteMessage(id))).then(() =>
          refreshLists()
        );
      }

      let ghostChanged = false;
      for (const list of ghostMapRef.current.values()) {
        if (
          list.some(
            (m) =>
              (m.ttlSeconds ?? 0) > 0 &&
              m.readAt &&
              now >= m.readAt + m.ttlSeconds! * 1000
          )
        ) {
          ghostChanged = true;
          break;
        }
      }
      if (ghostChanged) {
        setGhostMessagesMap((prev) => {
          const next = new Map<string, ChatMessage[]>();
          for (const [rid, list] of prev.entries()) {
            const kept: ChatMessage[] = [];
            const expiredIds: string[] = [];
            for (const m of list) {
              if (
                (m.ttlSeconds ?? 0) > 0 &&
                m.readAt &&
                now >= m.readAt + m.ttlSeconds! * 1000
              ) {
                expiredIds.push(m.id);
              } else {
                kept.push(m);
              }
            }
            if (expiredIds.length > 0) {
              blobUrlRegistry.revokeMany(expiredIds);
            }
            if (kept.length > 0) next.set(rid, kept);
          }
          return next;
        });
      }
    }, 500);

    return () => clearInterval(timer);
  }, [refreshLists]);

  // Initialize IndexedDB + P2P Manager
  useEffect(() => {
    let mounted = true;

    const p2p = new LocalP2PManager({
      onPeerIdentified: async (_sessionId, info) => {
        const existing = await getPeer(info.fingerprint);
        if (existing) {
          if (info.version > existing.profileVersion || !existing.name) {
            await updatePeer(info.fingerprint, {
              name: info.name,
              status: info.status,
              avatarBase64: info.avatarBase64 ?? existing.avatarBase64,
              avatarPresetId: info.avatarPresetId,
              profileVersion: info.version,
              ecdhPublicKeyJwk: info.ecdhPublicKeyJwk ?? existing.ecdhPublicKeyJwk,
              isOnline: true,
            });
          } else {
            await updatePeer(info.fingerprint, {
              isOnline: true,
              ecdhPublicKeyJwk: info.ecdhPublicKeyJwk ?? existing.ecdhPublicKeyJwk,
            });
          }
        } else {
          await upsertPeer({
            id: info.fingerprint,
            fingerprint: info.fingerprint,
            name: info.name,
            status: info.status,
            avatarBase64: info.avatarBase64,
            avatarPresetId: info.avatarPresetId,
            profileVersion: info.version,
            ecdhPublicKeyJwk: info.ecdhPublicKeyJwk,
            isOnline: true,
            isArchived: false,
            isPinned: false,
            ephemeralMode: Boolean(securityRef.current?.defaultGhostMode),
            lastMessageText: "Encrypted P2P session ready",
            lastMessageAt: Date.now(),
            lastMessageSender: "peer",
            lastMessageDelivered: true,
            unreadCount: 0,
            createdAt: Date.now(),
          });
        }
        if (mounted) {
          await refreshLists();
        }
      },

      onConnectionStateChange: async (peerId, connected) => {
        if (!mounted) return;
        networkManager.setPeerDirectP2P(peerId, connected);
        setConnectedPeerIds(p2p.getConnectedPeerIds());
        const peer = await getPeer(peerId);
        if (peer) {
          await updatePeer(peerId, { isOnline: connected });
          if (!connected && isGhostModeActive(peer)) {
            wipeGhostMessagesForRoom(peerId);
            const wipedIds = await wipePeerMessages(peerId);
            blobUrlRegistry.revokeMany(wipedIds);
            if (activeConversationRef.current?.id === peerId) {
              await refreshActiveDiskMessages(peerId);
            }
            showToast(`Ghost RAM chat with ${peer.name} wiped`);
          }
          await refreshLists();
        }
      },

      onLatencyUpdate: (peerId, latencyMs) => {
        if (!mounted) return;
        void schedulePeerUpdate(peerId, { latencyMs });
        setPeers((prev) =>
          prev.map((p) => (p.id === peerId ? { ...p, latencyMs } : p))
        );
      },

      onRemoteStream: (_peerId, stream) => {
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = stream;
          void remoteAudioRef.current.play().catch(() => {
            // Autoplay fallback
          });
        }
      },

      onIceCandidate: (peerId, candidate) => {
        signalingRef.current?.sendIceCandidate(peerId, candidate);
      },

      onFileProgress: (peerId, fileId, progress, direction, fileName) => {
        if (!mounted) return;
        if (progress < 100) {
          void wakeLockManager.acquire("transfer");
        }
        setTransfersByPeer((prev) => {
          const list = prev[peerId] ?? [];
          const idx = list.findIndex((t) => t.fileId === fileId);
          if (progress >= 100) {
            const nextList = list.filter((t) => t.fileId !== fileId);
            const updatedMap = { ...prev, [peerId]: nextList };
            const anyActive = Object.values(updatedMap).some((l) => l.length > 0);
            if (!anyActive) {
              void wakeLockManager.release("transfer");
            }
            return updatedMap;
          }
          const updated: ActiveFileTransfer = {
            fileId,
            fileName:
              fileName ?? (idx >= 0 ? list[idx].fileName : "Transferring file..."),
            progress,
            direction,
          };
          const nextList =
            idx >= 0
              ? list.map((t, i) => (i === idx ? updated : t))
              : [...list, updated];
          return { ...prev, [peerId]: nextList };
        });
      },

      onFileReceived: async (peerId, file) => {
        const peer =
          (await getPeer(peerId)) ?? peersRef.current.find((p) => p.id === peerId);
        const isViewing = activeConversationRef.current?.id === peerId;
        const now = Date.now();
        const msgType = classifyMediaMessageType(file.mime, file.name);
        const msg: ChatMessage = {
          id: file.fileId,
          peerId,
          sender: "peer",
          type: msgType,
          fileName: file.name,
          fileSize: file.size,
          fileMime: file.mime,
          fileBlob: file.blob,
          durationMs: file.durationMs,
          playOnce: file.playOnce,
          played: false,
          timestamp: file.timestamp,
          delivered: true,
          read: isViewing,
          readAt:
            msgType === "voice-note" && file.playOnce
              ? undefined
              : isViewing
                ? now
                : undefined,
          ttlSeconds: file.ttlSeconds,
          ephemeral: isGhostModeActive(peer),
        };

        if (isGhostModeActive(peer)) {
          appendGhostMessage(peerId, msg);
        } else {
          await addMessage(msg);
          if (mounted) {
            await refreshLists();
            if (isViewing) {
              await refreshActiveDiskMessages(peerId);
            }
          }
        }

        if (isViewing) {
          p2p.sendPacket(peerId, { type: "READ_RECEIPT", messageIds: [file.fileId] });
        }
      },

      onPacket: async (peerId, packet) => {
        if (!mounted) return;

        if (packet.type === "GROUP_INVITE") {
          const newGroup: GroupChat = {
            id: packet.groupId,
            name: packet.name,
            iconId: packet.iconId,
            avatarPresetId: packet.avatarPresetId,
            hostPeerId: packet.hostPeerId,
            memberIds: packet.memberIds,
            groupKeyBase64: packet.groupKeyBase64,
            ephemeralMode: Boolean(
              packet.ephemeralMode || securityRef.current?.defaultGhostMode
            ),
            isArchived: false,
            isPinned: false,
            lastMessageText: "Joined encrypted local group",
            lastMessageSender: "peer",
            lastMessageDelivered: true,
            lastMessageAt: packet.createdAt,
            unreadCount: 1,
            createdAt: packet.createdAt,
          };
          await upsertGroup(newGroup);
          await refreshLists();
          showToast(`Added to group: ${packet.name}`);
          return;
        }

        if (packet.type === "GROUP_RELAY_ENVELOPE") {
          if (!markGroupMessageSeen(packet.messageId)) return;

          const group =
            (await getGroup(packet.groupId)) ??
            groupsRef.current.find((g) => g.id === packet.groupId);
          if (!group) return;

          const myFp = profileRef.current?.fingerprint;
          if (myFp && group.hostPeerId === myFp) {
            for (const memberId of group.memberIds) {
              if (
                memberId !== myFp &&
                memberId !== peerId &&
                memberId !== packet.originPeerId &&
                p2p.isPeerConnected(memberId)
              ) {
                p2p.sendPacket(memberId, packet);
              }
            }
          }

          if (packet.originPeerId === myFp) return;

          try {
            const key = await getCachedGroupKey(group);
            const plaintext = await decryptWithGroupKey(key, packet.iv, packet.ct);
            const inner = JSON.parse(plaintext) as GroupInnerPayload;
            const isViewing = activeConversationRef.current?.id === group.id;
            const ghost = isGhostModeActive(group);
            const now = Date.now();

            if (inner.kind === "text") {
              const msg: ChatMessage = {
                id: inner.id,
                peerId: group.id,
                sender: "peer",
                senderPeerId: packet.originPeerId,
                senderName: packet.originName,
                type: "text",
                text: inner.text,
                timestamp: inner.timestamp,
                delivered: true,
                read: isViewing,
                readAt: isViewing ? now : undefined,
                ttlSeconds: inner.ttlSeconds,
                ephemeral: Boolean(inner.ephemeral || ghost),
              };
              if (ghost || inner.ephemeral) {
                appendGhostMessage(group.id, msg);
              } else {
                await addMessage(msg);
                await refreshLists();
                if (isViewing) {
                  await refreshActiveDiskMessages(group.id);
                }
              }
            } else if (inner.kind === "file-meta") {
              groupIncomingFilesRef.current.set(inner.fileId, {
                fileId: inner.fileId,
                groupId: group.id,
                originName: packet.originName,
                name: inner.name,
                size: inner.size,
                mime: inner.mime,
                totalChunks: inner.totalChunks,
                timestamp: inner.timestamp,
                ttlSeconds: inner.ttlSeconds,
                playOnce: inner.playOnce,
                durationMs: inner.durationMs,
                chunks: new Array<Uint8Array<ArrayBuffer> | null>(
                  inner.totalChunks
                ).fill(null),
                receivedCount: 0,
              });
            } else if (inner.kind === "file-chunk") {
              const buf = groupIncomingFilesRef.current.get(inner.fileId);
              if (!buf) return;
              buf.chunks[inner.index] = base64ToUint8Array(inner.data);
              buf.receivedCount += 1;
            } else if (inner.kind === "file-complete") {
              const buf = groupIncomingFilesRef.current.get(inner.fileId);
              if (!buf) return;
              groupIncomingFilesRef.current.delete(inner.fileId);
              const validChunks = buf.chunks.filter(
                (c): c is Uint8Array<ArrayBuffer> => c !== null
              );
              const blob = new Blob(validChunks, { type: buf.mime });
              const msgType = classifyMediaMessageType(buf.mime, buf.name);
              const msg: ChatMessage = {
                id: buf.fileId,
                peerId: group.id,
                sender: "peer",
                senderPeerId: packet.originPeerId,
                senderName: buf.originName,
                type: msgType,
                fileName: buf.name,
                fileSize: buf.size,
                fileMime: buf.mime,
                fileBlob: blob,
                durationMs: buf.durationMs,
                playOnce: buf.playOnce,
                played: false,
                timestamp: buf.timestamp,
                delivered: true,
                read: isViewing,
                readAt:
                  msgType === "voice-note" && buf.playOnce
                    ? undefined
                    : isViewing
                      ? now
                      : undefined,
                ttlSeconds: buf.ttlSeconds,
                ephemeral: ghost,
              };
              if (ghost) {
                appendGhostMessage(group.id, msg);
              } else {
                await addMessage(msg);
                await refreshLists();
                if (isViewing) {
                  await refreshActiveDiskMessages(group.id);
                }
              }
            }
          } catch {
            // Drop packet if group AES-GCM tag fails
          }
          return;
        }

        if (packet.type === "GROUP_PTT_STATE") {
          const group =
            (await getGroup(packet.groupId)) ??
            groupsRef.current.find((g) => g.id === packet.groupId);
          if (!group) return;

          const myFp = profileRef.current?.fingerprint;
          const isHost = Boolean(myFp && group.hostPeerId === myFp);

          if (isHost) {
            const otherMembers = group.memberIds.filter(
              (id) => id !== myFp && id !== peerId && p2p.isPeerConnected(id)
            );
            for (const targetId of otherMembers) {
              p2p.sendPacket(targetId, packet);
            }
            if (packet.active) {
              void p2p.relayRemoteAudioTrack(peerId, otherMembers);
            } else {
              void p2p.stopRelayAudioTrack(otherMembers);
            }
          }

          setGroupSpeakerByGroupId((prev) => ({
            ...prev,
            [group.id]: packet.active ? packet.speakerName : null,
          }));

          if (!packet.active && packet.durationMs) {
            const isViewing = activeConversationRef.current?.id === group.id;
            const ghost = isGhostModeActive(group);
            const now = Date.now();
            const msg: ChatMessage = {
              id: `gptt-${now}-${packet.speakerPeerId}`,
              peerId: group.id,
              sender: "peer",
              senderPeerId: packet.speakerPeerId,
              senderName: packet.speakerName,
              type: "walkie-talkie",
              durationMs: packet.durationMs,
              timestamp: now,
              delivered: true,
              read: isViewing,
              readAt: isViewing ? now : undefined,
              ttlSeconds: packet.ttlSeconds,
              ephemeral: ghost,
            };
            if (ghost) {
              appendGhostMessage(group.id, msg);
            } else {
              await addMessage(msg);
              await refreshLists();
              if (isViewing) {
                await refreshActiveDiskMessages(group.id);
              }
            }
          }
          return;
        }

        const peer =
          (await getPeer(peerId)) ?? peersRef.current.find((p) => p.id === peerId);
        const ghost = isGhostModeActive(peer);

        switch (packet.type) {
          case "CHAT_MESSAGE": {
            const isViewing = activeConversationRef.current?.id === peerId;
            const now = Date.now();
            const msg: ChatMessage = {
              id: packet.id,
              peerId,
              sender: "peer",
              type: "text",
              text: packet.text,
              timestamp: packet.timestamp,
              delivered: true,
              read: isViewing,
              readAt: isViewing ? now : undefined,
              ttlSeconds: packet.ttlSeconds,
              ephemeral: Boolean(packet.ephemeral || ghost),
            };

            if (ghost || packet.ephemeral) {
              appendGhostMessage(peerId, msg);
            } else {
              await addMessage(msg);
              await refreshLists();
              if (isViewing) {
                await refreshActiveDiskMessages(peerId);
              }
            }

            p2p.sendPacket(peerId, { type: "DELIVERY_ACK", messageId: packet.id });
            if (isViewing) {
              p2p.sendPacket(peerId, {
                type: "READ_RECEIPT",
                messageIds: [packet.id],
              });
            }
            break;
          }
          case "DELIVERY_ACK": {
            if (ghost) {
              updateGhostMessage(peerId, packet.messageId, {
                delivered: true,
                deliveryStatus: "delivered",
              });
            } else {
              await updateMessage(packet.messageId, {
                delivered: true,
                deliveryStatus: "delivered",
              });
              if (activeConversationRef.current?.id === peerId) {
                await refreshActiveDiskMessages(peerId);
              }
            }
            break;
          }
          case "READ_RECEIPT": {
            const readAt = Date.now();
            if (ghost) {
              for (const id of packet.messageIds) {
                updateGhostMessage(peerId, id, {
                  read: true,
                  delivered: true,
                  deliveryStatus: "delivered",
                  readAt,
                });
              }
            } else {
              await batchUpdateMessages(
                packet.messageIds.map((id) => ({
                  id,
                  changes: {
                    read: true,
                    delivered: true,
                    deliveryStatus: "delivered",
                    readAt,
                  },
                }))
              );
              if (activeConversationRef.current?.id === peerId) {
                await refreshActiveDiskMessages(peerId);
              }
            }
            break;
          }
          case "TYPING": {
            setTypingPeers((prev) => ({ ...prev, [peerId]: packet.isTyping }));
            break;
          }
          case "WALKIE_TALKIE_START": {
            setWalkiePeers((prev) => ({ ...prev, [peerId]: true }));
            break;
          }
          case "WALKIE_TALKIE_STOP": {
            setWalkiePeers((prev) => ({ ...prev, [peerId]: false }));
            const isViewing = activeConversationRef.current?.id === peerId;
            const now = Date.now();
            const msg: ChatMessage = {
              id: `ptt-${now}`,
              peerId,
              sender: "peer",
              type: "walkie-talkie",
              durationMs: packet.durationMs,
              timestamp: now,
              delivered: true,
              read: isViewing,
              readAt: isViewing ? now : undefined,
              ttlSeconds: packet.ttlSeconds,
              ephemeral: ghost,
            };
            if (ghost) {
              appendGhostMessage(peerId, msg);
            } else {
              await addMessage(msg);
              await refreshLists();
              if (isViewing) {
                await refreshActiveDiskMessages(peerId);
              }
            }
            break;
          }
          case "CALL_INVITE": {
            void wakeLockManager.acquire("call");
            setCallState({
              status: "incoming",
              peerId,
              callId: packet.callId,
              startedAt: null,
              isMuted: false,
              isSpeaker: true,
            });
            break;
          }
          case "CALL_ACCEPT": {
            setCallState((prev) =>
              prev.callId === packet.callId
                ? { ...prev, status: "active", startedAt: Date.now() }
                : prev
            );
            break;
          }
          case "CALL_REJECT":
          case "CALL_END": {
            await p2p.stopAudioTransmit(peerId);
            void wakeLockManager.release("call");
            setCallState({
              status: "idle",
              peerId: null,
              callId: null,
              startedAt: null,
              isMuted: false,
              isSpeaker: true,
            });
            break;
          }
        }
      },
    });

    p2pRef.current = p2p;

    const signaling = new HybridSignalingClient();
    signalingRef.current = signaling;

    const buildHybridIdentity = async (
      idRecord: IdentityKeyRecord,
      prof: UserProfile
    ): Promise<HybridIdentityRecord> => {
      const ecdsaPublicKeyPem =
        idRecord.ecdsaPublicKeyPem ??
        (await exportPublicKeyToPem(idRecord.ecdsaPublicKeyJwk, "ECDSA"));
      const zirlaId = idRecord.zirlaId ?? (await deriveZirlaId(ecdsaPublicKeyPem));
      return {
        id: "local-identity",
        zirlaId,
        keys: {
          ...idRecord,
          ecdsaPublicKeyPem,
          zirlaId,
        },
        profile: {
          name: prof.name,
          status: prof.status,
          avatarBase64: prof.avatarBase64,
          avatarPresetId: prof.avatarPresetId,
          profileVersion: prof.profileVersion,
        },
        updatedAt: Date.now(),
      };
    };

    const connectHybridSignaling = async (
      idRecord: IdentityKeyRecord,
      prof: UserProfile
    ) => {
      if (networkManager.isForcedOfflineLocal()) {
        signaling.disconnect();
        return;
      }
      const hybridIdentity = await buildHybridIdentity(idRecord, prof);
      if (!mounted) return;
      signaling.connect(hybridIdentity, {
        onAuthenticated: () => {
          if (!mounted) return;
          void refreshLists();
        },
        onOffer: async (fromPeerId, sdp) => {
          if (!mounted) return;
          const existingPeer =
            (await getPeer(fromPeerId)) ??
            peersRef.current.find((p) => p.id === fromPeerId);
          try {
            const answer = await p2p.handleOnlineOffer(
              fromPeerId,
              sdp,
              existingPeer?.ecdhPublicKeyJwk
            );
            signaling.sendAnswer(fromPeerId, answer);
          } catch {
            // Ignore malformed or stale online offer
          }
        },
        onAnswer: async (fromPeerId, sdp) => {
          try {
            await p2p.handleOnlineAnswer(fromPeerId, sdp);
          } catch {
            // Ignore stale online answer
          }
        },
        onIceCandidate: async (fromPeerId, candidate) => {
          await p2p.addOnlineIceCandidate(fromPeerId, candidate);
        },
        onPeerOffline: async (_targetId, messageId) => {
          if (!mounted) return;
          if (messageId) {
            await updateMessage(messageId, {
              delivered: false,
              deliveryStatus: "queued",
            });
            if (activeConversationRef.current) {
              await refreshActiveDiskMessages(activeConversationRef.current.id);
            }
          }
          await refreshLists();
        },
        onDecryptedRelayMessage: async (msg) => {
          if (!mounted) return;
          const peerId = msg.from || (await deriveZirlaId(msg.senderPubKey).catch(() => ""));
          if (!peerId) return;

          const existing =
            (await getPeer(peerId)) ??
            peersRef.current.find((p) => p.id === peerId);
          if (!existing) {
            await upsertPeer({
              id: peerId,
              fingerprint: formatShortZirlaId(peerId),
              name: `Peer ${formatShortZirlaId(peerId)}`,
              status: "Connected via Zirla Relay",
              avatarPresetId: "pastel-indigo",
              profileVersion: 1,
              ecdhPublicKeyJwk: msg.senderPubKey,
              isOnline: false,
              isArchived: false,
              isPinned: false,
              ephemeralMode: Boolean(securityRef.current?.defaultGhostMode),
              lastMessageText: msg.plaintext,
              lastMessageAt: msg.timestamp,
              lastMessageSender: "peer",
              lastMessageDelivered: true,
              unreadCount: 0,
              createdAt: msg.timestamp,
            });
          } else if (!existing.ecdhPublicKeyJwk?.x) {
            await updatePeer(peerId, { ecdhPublicKeyJwk: msg.senderPubKey });
          }

          const isViewing = activeConversationRef.current?.id === peerId;
          const now = Date.now();
          await addMessage({
            id: msg.messageId,
            peerId,
            sender: "peer",
            type: "text",
            text: msg.plaintext,
            timestamp: msg.timestamp,
            delivered: true,
            deliveryStatus: "delivered",
            read: isViewing,
            readAt: isViewing ? now : undefined,
          });
          await refreshLists();
          if (isViewing) {
            await refreshActiveDiskMessages(peerId);
          }
        },
      });
    };

    reconnectSignalingRef.current = connectHybridSignaling;

    let lastForcedLocal = networkManager.isForcedOfflineLocal();
    const unsubscribeNetwork = networkManager.subscribe(() => {
      const forcedNow = networkManager.isForcedOfflineLocal();
      if (forcedNow === lastForcedLocal) return;
      lastForcedLocal = forcedNow;
      if (forcedNow) {
        signaling.disconnect();
      } else if (identityRef.current && profileRef.current) {
        void connectHybridSignaling(identityRef.current, profileRef.current);
      }
    });

    const boot = async () => {
      const onboardingDone =
        typeof window !== "undefined" &&
        localStorage.getItem(ONBOARDING_COMPLETED_KEY) === "true";
      const spotlightDone =
        typeof window !== "undefined" &&
        localStorage.getItem(SPOTLIGHT_TOUR_DONE_KEY) === "true";

      const {
        identity: loadedIdentity,
        profile: loadedProfile,
        security: loadedSecurity,
      } = await initLocalIdentityAndProfile();
      if (!mounted) return;
      setIdentity(loadedIdentity);
      setProfile(loadedProfile);
      setSecurity(loadedSecurity);
      setIsLocked(Boolean(loadedSecurity.normalPinHash));
      setOnboardingStage(onboardingDone ? "done" : "welcome");
      if (onboardingDone && !spotlightDone && !loadedSecurity.normalPinHash) {
        setShowSpotlightTour(true);
      }
      p2p.setLocalContext(loadedProfile, loadedIdentity);
      p2p.setForceTurnRelay(Boolean(loadedSecurity.forceTurnRelay));
      await refreshLists();
      void connectHybridSignaling(loadedIdentity, loadedProfile);

      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        const addCode = params.get("add");
        if (addCode && addCode.startsWith("ZRL1:")) {
          setPendingInviteCode(addCode);
          setShowAddFriendModal(true);
          params.delete("add");
          const nextSearch = params.toString();
          const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
          window.history.replaceState({}, "", cleanUrl);
        }
      }
    };
    void boot();

    return () => {
      mounted = false;
      reconnectSignalingRef.current = null;
      unsubscribeNetwork();
      signaling.disconnect();
      p2p.destroy();
      blobUrlRegistry.revokeAll();
      void wakeLockManager.releaseAll();
    };
  }, [
    appendGhostMessage,
    getCachedGroupKey,
    isGhostModeActive,
    markGroupMessageSeen,
    refreshActiveDiskMessages,
    refreshLists,
    showToast,
    updateGhostMessage,
    wipeGhostMessagesForRoom,
  ]);

  const activePeer = useMemo(
    () =>
      activeConversation?.kind === "peer"
        ? peers.find((p) => p.id === activeConversation.id) ?? null
        : null,
    [activeConversation, peers]
  );

  const activeGroup = useMemo(
    () =>
      activeConversation?.kind === "group"
        ? groups.find((g) => g.id === activeConversation.id) ?? null
        : null,
    [activeConversation, groups]
  );

  const activeGroupStats = useMemo(() => {
    if (!activeGroup || !profile) return { onlineCount: 1, totalMembers: 1 };
    let onlineCount = activeGroup.memberIds.includes(profile.fingerprint) ? 1 : 0;
    for (const mid of activeGroup.memberIds) {
      if (mid === profile.fingerprint) continue;
      if (connectedPeerIds.includes(mid)) {
        onlineCount += 1;
      }
    }
    return {
      onlineCount,
      totalMembers: activeGroup.memberIds.length,
    };
  }, [activeGroup, connectedPeerIds, profile]);

  const activeIsGhost = useMemo(
    () => isGhostModeActive(activeGroup ?? activePeer),
    [activeGroup, activePeer, isGhostModeActive]
  );

  const displayedMessages = useMemo(() => {
    if (!activeConversation) return [];
    if (activeIsGhost) {
      return ghostMessagesMap.get(activeConversation.id) ?? [];
    }
    return diskMessages;
  }, [activeConversation, activeIsGhost, diskMessages, ghostMessagesMap]);

  const callPeer = useMemo(
    () => peers.find((p) => p.id === callState.peerId) ?? null,
    [peers, callState.peerId]
  );

  const sasVerifyPeer = useMemo(
    () =>
      sasVerifyPeerId ? peers.find((p) => p.id === sasVerifyPeerId) ?? null : null,
    [peers, sasVerifyPeerId]
  );

  const handleSelectPeer = useCallback(
    async (peer: Peer) => {
      setActiveConversation({ kind: "peer", id: peer.id });
      if (isGhostModeActive(peer)) {
        const now = Date.now();
        const ghostList = ghostMapRef.current.get(peer.id) ?? [];
        const newlyReadIds: string[] = [];
        for (const m of ghostList) {
          if (m.sender === "peer" && !m.read) {
            newlyReadIds.push(m.id);
            updateGhostMessage(peer.id, m.id, {
              read: true,
              readAt: m.readAt ?? now,
            });
          }
        }
        if (newlyReadIds.length > 0 && p2pRef.current?.isPeerConnected(peer.id)) {
          p2pRef.current.sendPacket(peer.id, {
            type: "READ_RECEIPT",
            messageIds: newlyReadIds,
          });
        }
      } else {
        const newlyReadIds = await markPeerMessagesRead(peer.id);
        if (newlyReadIds.length > 0 && p2pRef.current?.isPeerConnected(peer.id)) {
          p2pRef.current.sendPacket(peer.id, {
            type: "READ_RECEIPT",
            messageIds: newlyReadIds,
          });
        }
        await refreshActiveDiskMessages(peer.id);
        await refreshLists();
      }

      // Opportunistically upgrade to ONLINE_P2P WebRTC when signaling is authenticated
      if (
        signalingRef.current?.isAuthenticated() &&
        p2pRef.current &&
        !p2pRef.current.isPeerConnected(peer.id) &&
        networkManager.resolveModeForPeer(peer.id) === NetworkMode.ONLINE_P2P &&
        peer.ecdhPublicKeyJwk?.x &&
        peer.ecdhPublicKeyJwk?.y
      ) {
        try {
          const offer = await p2pRef.current.createOnlineOffer(
            peer.id,
            peer.ecdhPublicKeyJwk
          );
          signalingRef.current.sendOffer(peer.id, offer);
        } catch {
          // Stay on relay/outbox fallback if online offer fails
        }
      }
    },
    [isGhostModeActive, refreshActiveDiskMessages, refreshLists, updateGhostMessage]
  );

  const handleSelectGroup = useCallback(
    async (group: GroupChat) => {
      setActiveConversation({ kind: "group", id: group.id });
      if (isGhostModeActive(group)) {
        const now = Date.now();
        const ghostList = ghostMapRef.current.get(group.id) ?? [];
        for (const m of ghostList) {
          if (m.sender === "peer" && !m.read) {
            updateGhostMessage(group.id, m.id, {
              read: true,
              readAt: m.readAt ?? now,
            });
          }
        }
      } else {
        await markPeerMessagesRead(group.id);
        await refreshActiveDiskMessages(group.id);
        await refreshLists();
      }
    },
    [isGhostModeActive, refreshActiveDiskMessages, refreshLists, updateGhostMessage]
  );

  const handleCreateGroup = useCallback(
    async (input: {
      name: string;
      iconId: GroupIconId;
      avatarPresetId: string;
      memberIds: string[];
    }) => {
      if (!profile) return;
      const groupId = `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const groupKeyBase64 = await generateGroupSessionKeyBase64();
      const allMemberIds = Array.from(
        new Set([profile.fingerprint, ...input.memberIds])
      );
      const now = Date.now();

      const group: GroupChat = {
        id: groupId,
        name: input.name,
        iconId: input.iconId,
        avatarPresetId: input.avatarPresetId,
        hostPeerId: profile.fingerprint,
        memberIds: allMemberIds,
        groupKeyBase64,
        ephemeralMode: Boolean(securityRef.current?.defaultGhostMode),
        isArchived: false,
        isPinned: false,
        lastMessageText: "Encrypted group created",
        lastMessageSender: "me",
        lastMessageDelivered: true,
        lastMessageAt: now,
        unreadCount: 0,
        createdAt: now,
      };

      await upsertGroup(group);

      for (const memberId of input.memberIds) {
        if (p2pRef.current?.isPeerConnected(memberId)) {
          p2pRef.current.sendPacket(memberId, {
            type: "GROUP_INVITE",
            groupId: group.id,
            name: group.name,
            iconId: group.iconId,
            avatarPresetId: group.avatarPresetId,
            hostPeerId: group.hostPeerId,
            memberIds: group.memberIds,
            groupKeyBase64: group.groupKeyBase64,
            ephemeralMode: group.ephemeralMode,
            createdAt: now,
          });
        }
      }

      await refreshLists();
      await handleSelectGroup(group);
      showToast(`Created encrypted group "${group.name}"`);
    },
    [handleSelectGroup, profile, refreshLists, showToast]
  );

  const handleToggleArchive = useCallback(
    async (peer: Peer) => {
      await updatePeer(peer.id, { isArchived: !peer.isArchived });
      await refreshLists();
      showToast(
        peer.isArchived ? `Restored ${peer.name}` : `Archived ${peer.name}`
      );
    },
    [refreshLists, showToast]
  );

  const handleToggleArchiveGroup = useCallback(
    async (group: GroupChat) => {
      await updateGroup(group.id, { isArchived: !group.isArchived });
      await refreshLists();
      showToast(
        group.isArchived ? `Restored ${group.name}` : `Archived ${group.name}`
      );
    },
    [refreshLists, showToast]
  );

  const handleWipeMessages = useCallback(
    async (peer: Peer) => {
      wipeGhostMessagesForRoom(peer.id);
      const wipedIds = await wipePeerMessages(peer.id);
      blobUrlRegistry.revokeMany(wipedIds);
      if (activeConversationRef.current?.id === peer.id) {
        await refreshActiveDiskMessages(peer.id);
      }
      await refreshLists();
      showToast(`Shredded local messages for ${peer.name}`);
    },
    [refreshActiveDiskMessages, refreshLists, showToast, wipeGhostMessagesForRoom]
  );

  const handleWipeGroupMessages = useCallback(
    async (group: GroupChat) => {
      wipeGhostMessagesForRoom(group.id);
      const wipedIds = await wipePeerMessages(group.id);
      blobUrlRegistry.revokeMany(wipedIds);
      if (activeConversationRef.current?.id === group.id) {
        await refreshActiveDiskMessages(group.id);
      }
      await refreshLists();
      showToast(`Shredded local messages for ${group.name}`);
    },
    [refreshActiveDiskMessages, refreshLists, showToast, wipeGhostMessagesForRoom]
  );

  const handleToggleGhost = useCallback(async () => {
    const target = activeGroup ?? activePeer;
    if (!target) return;
    if (security?.defaultGhostMode && target.ephemeralMode) {
      showToast("Global Ghost RAM-Only Mode is active in Profile Settings");
      return;
    }
    const next = !target.ephemeralMode;
    if (!next) {
      wipeGhostMessagesForRoom(target.id);
    }
    if (activeGroup) {
      await updateGroup(activeGroup.id, { ephemeralMode: next });
    } else if (activePeer) {
      await updatePeer(activePeer.id, { ephemeralMode: next });
    }
    await refreshLists();
    showToast(
      next
        ? "Ghost RAM-Only on — zero disk writes"
        : "Ghost RAM-Only disabled (volatile messages wiped)"
    );
  }, [activeGroup, activePeer, refreshLists, security?.defaultGhostMode, showToast, wipeGhostMessagesForRoom]);

  const sendGroupRelayPayload = useCallback(
    async (
      group: GroupChat,
      messageId: string,
      inner: GroupInnerPayload
    ): Promise<boolean> => {
      if (!profileRef.current || !p2pRef.current) return false;
      markGroupMessageSeen(messageId);
      const groupKey = await getCachedGroupKey(group);
      const { iv, ct } = await encryptWithGroupKey(groupKey, JSON.stringify(inner));
      const envelope = {
        type: "GROUP_RELAY_ENVELOPE" as const,
        groupId: group.id,
        messageId,
        originPeerId: profileRef.current.fingerprint,
        originName: profileRef.current.name,
        iv,
        ct,
      };

      const isHost = group.hostPeerId === profileRef.current.fingerprint;
      let sentAny = false;
      if (isHost) {
        for (const memberId of group.memberIds) {
          if (
            memberId !== profileRef.current.fingerprint &&
            p2pRef.current.isPeerConnected(memberId)
          ) {
            if (p2pRef.current.sendPacket(memberId, envelope)) {
              sentAny = true;
            }
          }
        }
      } else if (p2pRef.current.isPeerConnected(group.hostPeerId)) {
        sentAny = p2pRef.current.sendPacket(group.hostPeerId, envelope);
      }
      return sentAny;
    },
    [getCachedGroupKey, markGroupMessageSeen]
  );

  const handleSendMessage = useCallback(
    async (text: string, ttlSeconds: SelfDestructTtl) => {
      if (activeGroup && profile) {
        const id = `gmsg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const timestamp = Date.now();
        const ghost = isGhostModeActive(activeGroup);

        const sentLive = await sendGroupRelayPayload(activeGroup, id, {
          kind: "text",
          id,
          text,
          timestamp,
          ephemeral: ghost,
          ttlSeconds,
        });

        const msg: ChatMessage = {
          id,
          peerId: activeGroup.id,
          sender: "me",
          senderPeerId: profile.fingerprint,
          senderName: profile.name,
          type: "text",
          text,
          timestamp,
          delivered: sentLive,
          read: false,
          ttlSeconds,
          ephemeral: ghost,
        };

        if (ghost) {
          appendGhostMessage(activeGroup.id, msg);
        } else {
          await addMessage(msg);
          await refreshActiveDiskMessages(activeGroup.id);
          await refreshLists();
        }
        return;
      }

      if (!activePeer) return;
      const id = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const timestamp = Date.now();
      const isLive = p2pRef.current?.isPeerConnected(activePeer.id) ?? false;
      const ghost = isGhostModeActive(activePeer);

      const sentOk = isLive
        ? p2pRef.current!.sendPacket(activePeer.id, {
            type: "CHAT_MESSAGE",
            id,
            text,
            timestamp,
            ephemeral: ghost,
            ttlSeconds,
          })
        : false;

      let deliveryStatus: "queued" | "sent" = sentOk ? "sent" : "queued";
      let delivered = Boolean(sentOk);

      if (!sentOk && !ghost && identity) {
        let ciphertext = "";
        let iv = "";
        if (activePeer.ecdhPublicKeyJwk?.x && activePeer.ecdhPublicKeyJwk?.y) {
          try {
            const sessionKey = await deriveSessionKey(
              identity.ecdhPrivateKeyJwk,
              activePeer.ecdhPublicKeyJwk
            );
            const enc = await encryptMessage(text, sessionKey);
            ciphertext = enc.ciphertext;
            iv = enc.iv;
          } catch {
            // Fallback empty ciphertext if peer key cannot derive yet
          }
        }

        if (ciphertext && iv && signalingRef.current) {
          const relayResult = await signalingRef.current.sendRelayMessage(
            activePeer.id,
            {
              messageId: id,
              ciphertext,
              iv,
              senderPubKey: identity.ecdhPublicKeyJwk,
              timestamp,
            },
            text
          );
          if (relayResult === "sent-to-relay") {
            deliveryStatus = "sent";
            delivered = true;
          }
        } else {
          await queueOfflineMessage(
            {
              id,
              peerId: activePeer.id,
              sender: "me",
              content: text,
              ciphertext,
              iv,
              plaintext: text,
              timestamp,
            },
            {
              id: `outbox-${id}`,
              peerId: activePeer.id,
              messageId: id,
              ciphertext,
              iv,
              timestamp,
              retryCount: 0,
            }
          );
        }
      }

      const msg: ChatMessage = {
        id,
        peerId: activePeer.id,
        sender: "me",
        type: "text",
        text,
        timestamp,
        delivered,
        deliveryStatus,
        read: false,
        ttlSeconds,
        ephemeral: ghost,
      };

      if (ghost) {
        appendGhostMessage(activePeer.id, msg);
      } else {
        await addMessage(msg);
        await refreshActiveDiskMessages(activePeer.id);
        await refreshLists();
      }
    },
    [
      activeGroup,
      activePeer,
      appendGhostMessage,
      identity,
      isGhostModeActive,
      profile,
      refreshActiveDiskMessages,
      refreshLists,
      sendGroupRelayPayload,
    ]
  );

  const handleSendFile = useCallback(
    async (rawFile: File, ttlSeconds: SelfDestructTtl) => {
      const file = await compressChatPhoto(rawFile);
      const fileId = `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      if (activeGroup && profile) {
        const ghost = isGhostModeActive(activeGroup);
        const bytes = new Uint8Array(await file.arrayBuffer());
        const totalChunks = Math.max(
          1,
          Math.ceil(bytes.byteLength / GROUP_FILE_CHUNK_SIZE)
        );
        const now = Date.now();
        let sentLive = false;

        void wakeLockManager.acquire("transfer");
        try {
          sentLive = await sendGroupRelayPayload(activeGroup, `${fileId}-meta`, {
            kind: "file-meta",
            fileId,
            name: file.name,
            size: file.size,
            mime: file.type || "application/octet-stream",
            totalChunks,
            timestamp: now,
            ttlSeconds,
          });

          if (sentLive) {
            for (let i = 0; i < totalChunks; i++) {
              const start = i * GROUP_FILE_CHUNK_SIZE;
              const end = Math.min(bytes.byteLength, start + GROUP_FILE_CHUNK_SIZE);
              await sendGroupRelayPayload(activeGroup, `${fileId}-c-${i}`, {
                kind: "file-chunk",
                fileId,
                index: i,
                data: bytesToBase64(bytes.subarray(start, end)),
              });
              const pct = Math.round(((i + 1) / totalChunks) * 100);
              setTransfersByPeer((prev) => ({
                ...prev,
                [activeGroup.id]:
                  pct >= 100
                    ? []
                    : [
                        {
                          fileId,
                          fileName: file.name,
                          progress: pct,
                          direction: "send",
                        },
                      ],
              }));
            }
            await sendGroupRelayPayload(activeGroup, `${fileId}-done`, {
              kind: "file-complete",
              fileId,
            });
          }
        } finally {
          void wakeLockManager.release("transfer");
        }

        const msgType = classifyMediaMessageType(file.type, file.name);
        const msg: ChatMessage = {
          id: fileId,
          peerId: activeGroup.id,
          sender: "me",
          senderPeerId: profile.fingerprint,
          senderName: profile.name,
          type: msgType,
          fileName: file.name,
          fileSize: file.size,
          fileMime: file.type,
          fileBlob: file,
          timestamp: now,
          delivered: sentLive,
          read: false,
          ttlSeconds,
          ephemeral: ghost,
        };
        if (ghost) {
          appendGhostMessage(activeGroup.id, msg);
        } else {
          await addMessage(msg);
          await refreshActiveDiskMessages(activeGroup.id);
          await refreshLists();
        }
        return;
      }

      if (!activePeer) return;
      const isLive = p2pRef.current?.isPeerConnected(activePeer.id) ?? false;
      const ghost = isGhostModeActive(activePeer);
      const msgType = classifyMediaMessageType(file.type, file.name);

      if (isLive && p2pRef.current) {
        void wakeLockManager.acquire("transfer");
        setTransfersByPeer((prev) => ({
          ...prev,
          [activePeer.id]: [
            ...(prev[activePeer.id] ?? []),
            { fileId, fileName: file.name, progress: 5, direction: "send" },
          ],
        }));
        try {
          await p2pRef.current.sendFile(activePeer.id, file, fileId, ttlSeconds);
        } finally {
          void wakeLockManager.release("transfer");
        }
      }

      const now = Date.now();
      const msg: ChatMessage = {
        id: fileId,
        peerId: activePeer.id,
        sender: "me",
        type: msgType,
        fileName: file.name,
        fileSize: file.size,
        fileMime: file.type,
        fileBlob: file,
        timestamp: now,
        delivered: isLive,
        read: false,
        ttlSeconds,
        ephemeral: ghost,
      };

      if (ghost) {
        appendGhostMessage(activePeer.id, msg);
      } else {
        await addMessage(msg);
        await refreshActiveDiskMessages(activePeer.id);
        await refreshLists();
      }
    },
    [
      activeGroup,
      activePeer,
      appendGhostMessage,
      isGhostModeActive,
      profile,
      refreshActiveDiskMessages,
      refreshLists,
      sendGroupRelayPayload,
    ]
  );

  const handleSendVoiceNote = useCallback(
    async (
      blob: Blob,
      durationMs: number,
      ttlSeconds: SelfDestructTtl,
      playOnce: boolean
    ) => {
      const ext = blob.type.includes("mp4")
        ? "m4a"
        : blob.type.includes("ogg")
          ? "ogg"
          : "webm";
      const randomToken = Math.random().toString(36).slice(2, 10);
      // Generic randomized filename strips device/timestamp metadata
      const file = new File([blob], `vn-${randomToken}.${ext}`, {
        type: blob.type || "audio/webm",
      });
      const fileId = `vn-${Date.now()}-${randomToken}`;
      const now = Date.now();

      if (activeGroup && profile) {
        const ghost = isGhostModeActive(activeGroup);
        const bytes = new Uint8Array(await file.arrayBuffer());
        const totalChunks = Math.max(
          1,
          Math.ceil(bytes.byteLength / GROUP_FILE_CHUNK_SIZE)
        );
        let sentLive = false;
        void wakeLockManager.acquire("transfer");
        try {
          sentLive = await sendGroupRelayPayload(activeGroup, `${fileId}-meta`, {
            kind: "file-meta",
            fileId,
            name: file.name,
            size: file.size,
            mime: file.type,
            totalChunks,
            timestamp: now,
            ttlSeconds,
            playOnce,
            durationMs,
          });
          if (sentLive) {
            for (let i = 0; i < totalChunks; i++) {
              const start = i * GROUP_FILE_CHUNK_SIZE;
              const end = Math.min(bytes.byteLength, start + GROUP_FILE_CHUNK_SIZE);
              await sendGroupRelayPayload(activeGroup, `${fileId}-c-${i}`, {
                kind: "file-chunk",
                fileId,
                index: i,
                data: bytesToBase64(bytes.subarray(start, end)),
              });
            }
            await sendGroupRelayPayload(activeGroup, `${fileId}-done`, {
              kind: "file-complete",
              fileId,
            });
          }
        } finally {
          void wakeLockManager.release("transfer");
        }

        const msg: ChatMessage = {
          id: fileId,
          peerId: activeGroup.id,
          sender: "me",
          senderPeerId: profile.fingerprint,
          senderName: profile.name,
          type: "voice-note",
          fileName: file.name,
          fileSize: file.size,
          fileMime: file.type,
          fileBlob: file,
          durationMs,
          playOnce,
          played: false,
          timestamp: now,
          delivered: sentLive,
          deliveryStatus: sentLive ? "sent" : "queued",
          read: false,
          ttlSeconds,
          ephemeral: ghost,
        };
        if (ghost) {
          appendGhostMessage(activeGroup.id, msg);
        } else {
          await addMessage(msg);
          await refreshActiveDiskMessages(activeGroup.id);
          await refreshLists();
        }
        return;
      }

      if (!activePeer) return;
      const isLive = p2pRef.current?.isPeerConnected(activePeer.id) ?? false;
      const ghost = isGhostModeActive(activePeer);
      if (isLive && p2pRef.current) {
        void wakeLockManager.acquire("transfer");
        try {
          await p2pRef.current.sendFile(activePeer.id, file, fileId, ttlSeconds, {
            playOnce,
            durationMs,
          });
        } finally {
          void wakeLockManager.release("transfer");
        }
      } else {
        showToast("Voice note saved locally (connect P2P to send audio)");
      }

      const msg: ChatMessage = {
        id: fileId,
        peerId: activePeer.id,
        sender: "me",
        type: "voice-note",
        fileName: file.name,
        fileSize: file.size,
        fileMime: file.type,
        fileBlob: file,
        durationMs,
        playOnce,
        played: false,
        timestamp: now,
        delivered: isLive,
        deliveryStatus: isLive ? "sent" : "queued",
        read: false,
        ttlSeconds,
        ephemeral: ghost,
      };
      if (ghost) {
        appendGhostMessage(activePeer.id, msg);
      } else {
        await addMessage(msg);
        await refreshActiveDiskMessages(activePeer.id);
        await refreshLists();
      }
    },
    [
      activeGroup,
      activePeer,
      appendGhostMessage,
      isGhostModeActive,
      profile,
      refreshActiveDiskMessages,
      refreshLists,
      sendGroupRelayPayload,
      showToast,
    ]
  );

  const handleVoiceNotePlayed = useCallback(
    async (messageId: string, playOnce: boolean) => {
      const convId = activeConversationRef.current?.id;
      if (!convId) return;
      const now = Date.now();
      const target = activeGroup ?? activePeer;
      const ghost = isGhostModeActive(target);

      if (playOnce) {
        // Immediately wipe audio blob & object URL once playback ends
        blobUrlRegistry.revoke(messageId);
        if (ghost) {
          updateGhostMessage(convId, messageId, {
            played: true,
            fileBlob: undefined,
            fileDataUrl: undefined,
            readAt: now,
          });
        } else {
          await updateMessage(messageId, {
            played: true,
            fileBlob: undefined,
            fileDataUrl: undefined,
            readAt: now,
          });
          await refreshActiveDiskMessages(convId);
        }
        showToast("Play-Once voice note shredded");
      } else {
        if (ghost) {
          updateGhostMessage(convId, messageId, { readAt: now });
        } else {
          await updateMessage(messageId, { readAt: now });
        }
      }
    },
    [
      activeGroup,
      activePeer,
      isGhostModeActive,
      refreshActiveDiskMessages,
      showToast,
      updateGhostMessage,
    ]
  );

  const handleTypingChange = useCallback(
    (isTyping: boolean) => {
      if (!activePeer) return;
      if (p2pRef.current?.isPeerConnected(activePeer.id)) {
        p2pRef.current.sendPacket(activePeer.id, { type: "TYPING", isTyping });
      }
    },
    [activePeer]
  );

  const getGroupAudioTargets = useCallback((group: GroupChat): string[] => {
    const myFp = profileRef.current?.fingerprint;
    if (!myFp || !p2pRef.current) return [];
    if (group.hostPeerId === myFp) {
      return group.memberIds.filter(
        (id) => id !== myFp && p2pRef.current!.isPeerConnected(id)
      );
    }
    return p2pRef.current.isPeerConnected(group.hostPeerId)
      ? [group.hostPeerId]
      : [];
  }, []);

  const handleWalkieStart = useCallback(async () => {
    void wakeLockManager.acquire("walkie");
    if (activeGroup && profile && p2pRef.current) {
      const targets = getGroupAudioTargets(activeGroup);
      if (targets.length > 0) {
        try {
          await p2pRef.current.startGroupAudioTransmit(targets);
          for (const targetId of targets) {
            p2pRef.current.sendPacket(targetId, {
              type: "GROUP_PTT_STATE",
              groupId: activeGroup.id,
              speakerPeerId: profile.fingerprint,
              speakerName: profile.name,
              active: true,
            });
          }
        } catch {
          showToast("Microphone permission required for Group Walkie-Talkie");
        }
      }
      return;
    }

    if (!activePeer) return;
    if (p2pRef.current?.isPeerConnected(activePeer.id)) {
      try {
        await p2pRef.current.startAudioTransmit(activePeer.id);
        p2pRef.current.sendPacket(activePeer.id, {
          type: "WALKIE_TALKIE_START",
          timestamp: Date.now(),
        });
      } catch {
        showToast("Microphone permission required for Walkie-Talkie");
      }
    }
  }, [activeGroup, activePeer, getGroupAudioTargets, profile, showToast]);

  const handleWalkieStop = useCallback(
    async (durationMs: number, ttlSeconds: SelfDestructTtl) => {
      void wakeLockManager.release("walkie");

      if (activeGroup && profile) {
        const targets = getGroupAudioTargets(activeGroup);
        const sentLive = targets.length > 0 && Boolean(p2pRef.current);
        if (sentLive && p2pRef.current) {
          await p2pRef.current.stopGroupAudioTransmit(targets);
          for (const targetId of targets) {
            p2pRef.current.sendPacket(targetId, {
              type: "GROUP_PTT_STATE",
              groupId: activeGroup.id,
              speakerPeerId: profile.fingerprint,
              speakerName: profile.name,
              active: false,
              durationMs,
              ttlSeconds,
            });
          }
        }

        const ghost = isGhostModeActive(activeGroup);
        const now = Date.now();
        const msg: ChatMessage = {
          id: `gptt-${now}`,
          peerId: activeGroup.id,
          sender: "me",
          senderPeerId: profile.fingerprint,
          senderName: profile.name,
          type: "walkie-talkie",
          durationMs,
          timestamp: now,
          delivered: sentLive,
          read: false,
          ttlSeconds,
          ephemeral: ghost,
        };
        if (ghost) {
          appendGhostMessage(activeGroup.id, msg);
        } else {
          await addMessage(msg);
          await refreshActiveDiskMessages(activeGroup.id);
          await refreshLists();
        }
        return;
      }

      if (!activePeer) return;
      const isLive = p2pRef.current?.isPeerConnected(activePeer.id) ?? false;
      const ghost = isGhostModeActive(activePeer);
      if (isLive && p2pRef.current) {
        await p2pRef.current.stopAudioTransmit(activePeer.id);
        p2pRef.current.sendPacket(activePeer.id, {
          type: "WALKIE_TALKIE_STOP",
          durationMs,
          ttlSeconds,
        });
      }

      const now = Date.now();
      const msg: ChatMessage = {
        id: `ptt-${now}`,
        peerId: activePeer.id,
        sender: "me",
        type: "walkie-talkie",
        durationMs,
        timestamp: now,
        delivered: isLive,
        read: false,
        ttlSeconds,
        ephemeral: ghost,
      };
      if (ghost) {
        appendGhostMessage(activePeer.id, msg);
      } else {
        await addMessage(msg);
        await refreshActiveDiskMessages(activePeer.id);
        await refreshLists();
      }
    },
    [
      activeGroup,
      activePeer,
      appendGhostMessage,
      getGroupAudioTargets,
      isGhostModeActive,
      profile,
      refreshActiveDiskMessages,
      refreshLists,
    ]
  );

  const handleStartVoiceCall = useCallback(async () => {
    if (!activePeer) return;
    const callId = `call-${Date.now()}`;
    const isLive = p2pRef.current?.isPeerConnected(activePeer.id) ?? false;

    if (isLive && p2pRef.current) {
      try {
        await p2pRef.current.startAudioTransmit(activePeer.id);
      } catch {
        showToast("Microphone permission denied");
        return;
      }
      void wakeLockManager.acquire("call");
      p2pRef.current.sendPacket(activePeer.id, {
        type: "CALL_INVITE",
        callId,
        timestamp: Date.now(),
      });
      setCallState({
        status: "outgoing",
        peerId: activePeer.id,
        callId,
        startedAt: null,
        isMuted: false,
        isSpeaker: true,
      });
    } else {
      showToast("Pair with this peer via QR to start a live voice call");
    }
  }, [activePeer, showToast]);

  const handleAcceptCall = useCallback(async () => {
    if (!callState.peerId || !callState.callId) return;
    void wakeLockManager.acquire("call");
    if (p2pRef.current?.isPeerConnected(callState.peerId)) {
      try {
        await p2pRef.current.startAudioTransmit(callState.peerId);
      } catch {
        showToast("Microphone permission denied");
      }
      p2pRef.current.sendPacket(callState.peerId, {
        type: "CALL_ACCEPT",
        callId: callState.callId,
      });
    }
    setCallState((prev) => ({
      ...prev,
      status: "active",
      startedAt: Date.now(),
    }));
  }, [callState.callId, callState.peerId, showToast]);

  const handleRejectCall = useCallback(() => {
    void wakeLockManager.release("call");
    if (callState.peerId && callState.callId) {
      p2pRef.current?.sendPacket(callState.peerId, {
        type: "CALL_REJECT",
        callId: callState.callId,
      });
    }
    setCallState({
      status: "idle",
      peerId: null,
      callId: null,
      startedAt: null,
      isMuted: false,
      isSpeaker: true,
    });
  }, [callState.callId, callState.peerId]);

  const handleEndCall = useCallback(async () => {
    void wakeLockManager.release("call");
    if (callState.peerId) {
      await p2pRef.current?.stopAudioTransmit(callState.peerId);
      if (callState.callId) {
        p2pRef.current?.sendPacket(callState.peerId, {
          type: "CALL_END",
          callId: callState.callId,
        });
      }
    }
    setCallState({
      status: "idle",
      peerId: null,
      callId: null,
      startedAt: null,
      isMuted: false,
      isSpeaker: true,
    });
  }, [callState.callId, callState.peerId]);

  const handleToggleMute = useCallback(() => {
    setCallState((prev) => {
      const nextMuted = !prev.isMuted;
      p2pRef.current?.setMicMuted(nextMuted);
      return { ...prev, isMuted: nextMuted };
    });
  }, []);

  const handleToggleSpeaker = useCallback(() => {
    setCallState((prev) => {
      const nextSpeaker = !prev.isSpeaker;
      if (remoteAudioRef.current) {
        remoteAudioRef.current.volume = nextSpeaker ? 1 : 0.35;
      }
      return { ...prev, isSpeaker: nextSpeaker };
    });
  }, []);

  const handleSaveProfileAndSecurity = async (payload: {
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
  }) => {
    const [updatedProfile, updatedSecurity] = await Promise.all([
      saveUserProfile(payload.profileUpdates),
      saveSecuritySettings(payload.securityUpdates),
    ]);
    setProfile(updatedProfile);
    setSecurity(updatedSecurity);
    p2pRef.current?.setForceTurnRelay(Boolean(updatedSecurity.forceTurnRelay));
    p2pRef.current?.broadcastProfileUpdate(updatedProfile);
    showToast("Profile & security saved (AES-256 synced)");
  };

  const handleResetIdentity = async () => {
    const { identity: freshId, profile: freshProfile } = await resetLocalIdentity();
    setIdentity(freshId);
    setProfile(freshProfile);
    p2pRef.current?.setLocalContext(freshProfile, freshId);
    p2pRef.current?.broadcastProfileUpdate(freshProfile);
    signalingRef.current?.disconnect();
    void reconnectSignalingRef.current?.(freshId, freshProfile);
    showToast(`New ECDH fingerprint: ${freshProfile.fingerprint}`);
  };

  const handlePanicUnlock = async () => {
    signalingRef.current?.disconnect();
    p2pRef.current?.destroy();
    blobUrlRegistry.revokeAll();
    groupKeyCacheRef.current.clear();
    seenGroupMessageIdsRef.current.clear();
    void wakeLockManager.releaseAll();

    const [{ identity: freshId, profile: freshProfile, security: freshSec }] =
      await Promise.all([panicShredAllData(), shredHybridStorage()]);

    setGhostMessagesMap(new Map());
    setDiskMessages([]);
    setPeers([]);
    setGroups([]);
    setActiveConversation(null);
    setConnectedPeerIds([]);
    setIdentity(freshId);
    setProfile(freshProfile);
    setSecurity(freshSec);
    p2pRef.current?.setLocalContext(freshProfile, freshId);
    void reconnectSignalingRef.current?.(freshId, freshProfile);
    setIsLocked(false);
  };

  const handleAddOnlineFriend = useCallback(
    async (invite: DecodedZirlaInvite) => {
      const now = Date.now();
      const existing = await getPeer(invite.zirlaId);
      const peerRecord: Peer = existing
        ? {
            ...existing,
            name: invite.name || existing.name,
            status: invite.status || existing.status,
            avatarPresetId: invite.avatarPresetId || existing.avatarPresetId,
            ecdhPublicKeyJwk: invite.ecdhPublicKeyJwk,
          }
        : {
            id: invite.zirlaId,
            fingerprint: invite.shortId,
            name: invite.name,
            status: invite.status,
            avatarPresetId: invite.avatarPresetId,
            profileVersion: 1,
            ecdhPublicKeyJwk: invite.ecdhPublicKeyJwk,
            isOnline: false,
            isArchived: false,
            isPinned: false,
            ephemeralMode: Boolean(securityRef.current?.defaultGhostMode),
            lastMessageText: "Added via online invite code",
            lastMessageAt: now,
            lastMessageSender: "peer",
            lastMessageDelivered: true,
            unreadCount: 0,
            createdAt: now,
          };

      await Promise.all([
        upsertPeer(peerRecord),
        upsertContact({
          zirlaId: invite.zirlaId,
          name: invite.name,
          status: invite.status,
          avatarPresetId: invite.avatarPresetId,
          publicKeyPem: invite.publicKeyPem,
          ecdhPublicKeyJwk: invite.ecdhPublicKeyJwk,
          sasVerified: false,
          lastSeenAt: now,
          createdAt: existing?.createdAt ?? now,
        }),
      ]);

      await refreshLists();
      await handleSelectPeer(peerRecord);
      showToast(`Added ${invite.name} (${invite.shortId})`);
    },
    [handleSelectPeer, refreshLists, showToast]
  );

  const handleCompleteOnboarding = useCallback(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem(ONBOARDING_COMPLETED_KEY, "true");
    }
    setOnboardingStage("done");
    const spotlightDone =
      typeof window !== "undefined" &&
      localStorage.getItem(SPOTLIGHT_TOUR_DONE_KEY) === "true";
    if (!spotlightDone) {
      setShowSpotlightTour(true);
    }
  }, []);

  const handleCompleteSpotlightTour = useCallback(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem(SPOTLIGHT_TOUR_DONE_KEY, "true");
    }
    setShowSpotlightTour(false);
  }, []);

  if (!profile || !identity || !security || onboardingStage === "checking") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zirla-grid">
        <ZirlaMascot size={104} />
      </div>
    );
  }

  if (isLocked) {
    return (
      <PinLockGate
        onVerifyPin={verifyPinAttempt}
        onUnlockNormal={() => {
          setIsLocked(false);
          const spotlightDone =
            typeof window !== "undefined" &&
            localStorage.getItem(SPOTLIGHT_TOUR_DONE_KEY) === "true";
          if (!spotlightDone && onboardingStage === "done") {
            setShowSpotlightTour(true);
          }
        }}
        onUnlockPanic={handlePanicUnlock}
      />
    );
  }

  if (onboardingStage === "welcome") {
    return <WelcomeSplash onStart={() => setOnboardingStage("tutorial")} />;
  }

  if (onboardingStage === "tutorial") {
    return <OnboardingTutorial onComplete={handleCompleteOnboarding} />;
  }

  const activeConvId = activeConversation?.id ?? "";
  const hasActiveConversation = Boolean(activePeer || activeGroup);

  return (
    <>
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[1680px] bg-zirla-grid lg:h-[100dvh] lg:overflow-hidden lg:shadow-[0_0_60px_rgba(15,23,42,0.08)]">
        {/* Sidebar / HomeView (full width on mobile/watch/flip, persistent left pane on laptop/desktop/TV) */}
        <aside
          className={`w-full shrink-0 lg:flex lg:h-[100dvh] lg:w-[360px] lg:flex-col lg:border-r lg:border-slate-200/70 xl:w-[400px] 2xl:w-[440px] ${
            hasActiveConversation ? "hidden lg:flex" : "flex flex-col"
          }`}
        >
          <HomeView
            profile={profile}
            zirlaId={identity?.zirlaId ?? identity?.fingerprint ?? profile.fingerprint}
            peers={peers}
            groups={groups}
            connectedPeerIds={connectedPeerIds}
            queuedCount={queuedCount}
            onOpenProfile={() => setShowProfileModal(true)}
            onOpenPairing={() => setShowPairingModal(true)}
            onOpenAddFriend={() => {
              setPendingInviteCode("");
              setShowAddFriendModal(true);
            }}
            onOpenNewGroup={() => setShowNewGroupModal(true)}
            onSelectPeer={handleSelectPeer}
            onSelectGroup={handleSelectGroup}
            onToggleArchive={handleToggleArchive}
            onToggleArchiveGroup={handleToggleArchiveGroup}
            onWipeMessages={handleWipeMessages}
            onWipeGroupMessages={handleWipeGroupMessages}
          />
        </aside>

        {/* Main Workspace / ChatRoomView (full screen on mobile when open, persistent right pane on desktop/TV) */}
        <section
          className={`min-w-0 flex-1 lg:flex lg:h-[100dvh] lg:flex-col ${
            hasActiveConversation ? "flex flex-col" : "hidden lg:flex"
          }`}
        >
          {activePeer || activeGroup ? (
            <ChatRoomView
              peer={activePeer}
              group={activeGroup}
              groupOnlineCount={activeGroupStats.onlineCount}
              groupTotalMembers={activeGroupStats.totalMembers}
              isGroupHost={
                Boolean(activeGroup && activeGroup.hostPeerId === profile.fingerprint)
              }
              activeGroupSpeakerName={
                activeGroup ? groupSpeakerByGroupId[activeGroup.id] ?? null : null
              }
              messages={displayedMessages}
              hasMoreMessages={hasMoreDiskMessages}
              isLiveConnected={
                activePeer ? connectedPeerIds.includes(activePeer.id) : false
              }
              isGhostActive={activeIsGhost}
              isPeerTyping={activePeer ? Boolean(typingPeers[activePeer.id]) : false}
              isPeerWalkieActive={
                activePeer ? Boolean(walkiePeers[activePeer.id]) : false
              }
              activeTransfers={transfersByPeer[activeConvId] ?? []}
              queuedCount={queuedCount}
              zirlaId={identity?.zirlaId ?? identity?.fingerprint ?? profile.fingerprint}
              isPeerSasVerified={activePeer ? Boolean(sasVerifiedMap[activePeer.id]) : false}
              onOpenSasVerify={
                activePeer ? () => setSasVerifyPeerId(activePeer.id) : undefined
              }
              onBack={() => setActiveConversation(null)}
              onLoadEarlier={handleLoadEarlierMessages}
              onStartVoiceCall={activePeer ? handleStartVoiceCall : undefined}
              onToggleGhost={handleToggleGhost}
              onSendMessage={handleSendMessage}
              onSendFile={handleSendFile}
              onSendVoiceNote={handleSendVoiceNote}
              onVoiceNotePlayed={handleVoiceNotePlayed}
              onTypingChange={handleTypingChange}
              onWalkieStart={handleWalkieStart}
              onWalkieStop={handleWalkieStop}
            />
          ) : (
            <div className="hidden h-full w-full flex-col items-center justify-center bg-zirla-grid p-10 text-center lg:flex">
              <div className="max-w-md rounded-[32px] border border-slate-200/70 bg-white/90 px-10 py-12 shadow-[0_20px_60px_rgba(15,23,42,0.06)] backdrop-blur-xs">
                <div className="mx-auto flex justify-center">
                  <ZirlaMascot size={92} />
                </div>
                <h2 className="mt-6 text-[24px] font-extrabold tracking-tight text-[#1E293B]">
                  Zirla Hybrid Messenger
                </h2>
                <p className="mt-2 text-[14px] leading-relaxed text-[#64748B]">
                  End-to-End Encrypted chat, walkie-talkie, and voice calls — works
                  seamlessly offline over local Wi-Fi or online via Zero-Knowledge
                  WebRTC &amp; Relay.
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPendingInviteCode("");
                      setShowAddFriendModal(true);
                    }}
                    className="inline-flex h-11 items-center justify-center rounded-2xl bg-[#6366F1] px-5 text-[13px] font-semibold text-white shadow-sm transition hover:bg-indigo-600 active:scale-95"
                  >
                    Add Friend Online
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPairingModal(true)}
                    className="inline-flex h-11 items-center justify-center rounded-2xl bg-[#1E293B] px-5 text-[13px] font-semibold text-white shadow-sm transition hover:bg-slate-800 active:scale-95"
                  >
                    Pair Device / QR
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNewGroupModal(true)}
                    className="inline-flex h-11 items-center justify-center rounded-2xl border border-slate-200 bg-white px-5 text-[13px] font-semibold text-[#1E293B] shadow-2xs transition hover:bg-slate-50 active:scale-95"
                  >
                    New Group
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {showSpotlightTour && !activePeer && !activeGroup && (
        <FeatureSpotlightTour onComplete={handleCompleteSpotlightTour} />
      )}

      <AnimatePresence>
        {showProfileModal && (
          <ProfileModal
            profile={profile}
            security={security}
            onClose={() => setShowProfileModal(false)}
            onSaveProfileAndSecurity={handleSaveProfileAndSecurity}
            onResetIdentity={handleResetIdentity}
            onLockAppNow={() => {
              setActiveConversation(null);
              setIsLocked(true);
            }}
            onReplayTutorial={() => {
              setActiveConversation(null);
              setOnboardingStage("welcome");
            }}
            onReplayUiTour={() => {
              setActiveConversation(null);
              setShowSpotlightTour(true);
            }}
          />
        )}

        {showNewGroupModal && (
          <NewGroupModal
            peers={peers}
            connectedPeerIds={connectedPeerIds}
            onClose={() => setShowNewGroupModal(false)}
            onCreateGroup={handleCreateGroup}
          />
        )}

        {showAddFriendModal && (
          <AddFriendOnlineModal
            profile={profile}
            identity={identity}
            initialTab={pendingInviteCode ? "add" : "share"}
            initialCode={pendingInviteCode}
            onClose={() => {
              setShowAddFriendModal(false);
              setPendingInviteCode("");
            }}
            onAddFriend={handleAddOnlineFriend}
          />
        )}

        {showPairingModal && p2pRef.current && (
          <QrHandshakeModal
            p2p={p2pRef.current}
            profile={profile}
            identity={identity}
            connectedPeerIds={connectedPeerIds}
            onClose={() => setShowPairingModal(false)}
            onConnectedPeer={async (peerId) => {
              setShowPairingModal(false);
              await refreshLists();
              const peer = await getPeer(peerId);
              if (peer) {
                await handleSelectPeer(peer);
              }
              showToast("Paired via Host-Only E2EE (AES-256)!");
            }}
          />
        )}

        {callState.status !== "idle" && callPeer && (
          <VoiceCallOverlay
            callState={callState}
            peer={callPeer}
            isPeerSasVerified={Boolean(sasVerifiedMap[callPeer.id])}
            onOpenSasVerify={() => setSasVerifyPeerId(callPeer.id)}
            onAccept={handleAcceptCall}
            onReject={handleRejectCall}
            onEnd={handleEndCall}
            onToggleMute={handleToggleMute}
            onToggleSpeaker={handleToggleSpeaker}
          />
        )}

        {sasVerifyPeer && identity && (
          <SasVerificationModal
            peer={sasVerifyPeer}
            localIdentity={identity}
            onClose={() => setSasVerifyPeerId(null)}
            onVerifiedChange={(pid, isVerified) => {
              setSasVerifiedMap((prev) => ({ ...prev, [pid]: isVerified }));
              showToast(
                isVerified
                  ? `${sasVerifyPeer.name} marked as Verified`
                  : `Verification revoked for ${sasVerifyPeer.name}`
              );
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <div className="pointer-events-none fixed inset-x-0 top-5 z-[60] flex justify-center px-4">
            <div className="max-w-md rounded-full bg-[#1E293B] px-4 py-2 text-center text-[12px] font-semibold text-white shadow-lg">
              {toast}
            </div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
