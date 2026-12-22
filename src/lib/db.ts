import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import {
  generateIdentityKeys,
  generatePinSalt,
  hashPin,
} from "@/lib/crypto";
import type {
  ChatMessage,
  GroupChat,
  IdentityKeyRecord,
  Peer,
  SecuritySettings,
  UserProfile,
} from "@/types";

interface ZirlaDBSchema extends DBSchema {
  identity: {
    key: string;
    value: IdentityKeyRecord;
  };
  profile: {
    key: string;
    value: UserProfile;
  };
  peers: {
    key: string;
    value: Peer;
  };
  groups: {
    key: string;
    value: GroupChat;
  };
  messages: {
    key: string;
    value: ChatMessage;
    indexes: {
      "by-peer": string;
      "by-peer-ts": [string, number];
    };
  };
  security: {
    key: string;
    value: SecuritySettings;
  };
}

const DB_NAME = "zirla-offline-db";
const DB_VERSION = 4;

let dbPromise: Promise<IDBPDatabase<ZirlaDBSchema>> | null = null;

// Debounced batching queue for rapid peer metadata updates (e.g. latency ticks)
const pendingPeerUpdates = new Map<string, Partial<Peer>>();
let peerFlushTimer: ReturnType<typeof setTimeout> | null = null;
let peerFlushResolvers: Array<() => void> = [];

function getDB(): Promise<IDBPDatabase<ZirlaDBSchema>> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("IndexedDB is only available in the browser"));
  }
  if (!dbPromise) {
    dbPromise = openDB<ZirlaDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db, _oldVersion, _newVersion, tx) {
        if (!db.objectStoreNames.contains("identity")) {
          db.createObjectStore("identity", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("profile")) {
          db.createObjectStore("profile", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("peers")) {
          db.createObjectStore("peers", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("groups")) {
          db.createObjectStore("groups", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("messages")) {
          const msgStore = db.createObjectStore("messages", { keyPath: "id" });
          msgStore.createIndex("by-peer", "peerId", { unique: false });
          msgStore.createIndex("by-peer-ts", ["peerId", "timestamp"], {
            unique: false,
          });
        } else {
          const msgStore = tx.objectStore("messages");
          if (!msgStore.indexNames.contains("by-peer-ts")) {
            msgStore.createIndex("by-peer-ts", ["peerId", "timestamp"], {
              unique: false,
            });
          }
        }
        if (!db.objectStoreNames.contains("security")) {
          db.createObjectStore("security", { keyPath: "id" });
        }
      },
    });
  }
  return dbPromise;
}

export async function getSecuritySettings(): Promise<SecuritySettings> {
  const db = await getDB();
  let sec = await db.get("security", "security-config");
  if (!sec) {
    sec = {
      id: "security-config",
      pinSalt: generatePinSalt(),
      defaultGhostMode: false,
      updatedAt: Date.now(),
    };
    await db.put("security", sec);
  }
  return sec;
}

export async function saveSecuritySettings(options: {
  normalPin?: string | null;
  panicPin?: string | null;
  defaultGhostMode?: boolean;
  forceTurnRelay?: boolean;
}): Promise<SecuritySettings> {
  const db = await getDB();
  const current = await getSecuritySettings();
  const salt = current.pinSalt || generatePinSalt();

  let normalPinHash = current.normalPinHash;
  if (options.normalPin === null) {
    normalPinHash = undefined;
  } else if (typeof options.normalPin === "string" && /^\d{4}$/.test(options.normalPin)) {
    normalPinHash = await hashPin(options.normalPin, salt);
  }

  let panicPinHash = current.panicPinHash;
  if (options.panicPin === null) {
    panicPinHash = undefined;
  } else if (typeof options.panicPin === "string" && /^\d{4}$/.test(options.panicPin)) {
    panicPinHash = await hashPin(options.panicPin, salt);
  }

  const updated: SecuritySettings = {
    id: "security-config",
    pinSalt: salt,
    normalPinHash,
    panicPinHash,
    defaultGhostMode:
      options.defaultGhostMode !== undefined
        ? options.defaultGhostMode
        : current.defaultGhostMode,
    forceTurnRelay:
      options.forceTurnRelay !== undefined
        ? options.forceTurnRelay
        : current.forceTurnRelay,
    updatedAt: Date.now(),
  };

  await db.put("security", updated);
  return updated;
}

export async function verifyPinAttempt(
  pin: string
): Promise<"normal" | "panic" | "invalid"> {
  const sec = await getSecuritySettings();
  const attemptHash = await hashPin(pin, sec.pinSalt);
  if (sec.panicPinHash && attemptHash === sec.panicPinHash) {
    return "panic";
  }
  if (sec.normalPinHash && attemptHash === sec.normalPinHash) {
    return "normal";
  }
  return "invalid";
}

export async function initLocalIdentityAndProfile(): Promise<{
  identity: IdentityKeyRecord;
  profile: UserProfile;
  security: SecuritySettings;
}> {
  const db = await getDB();

  let identity = await db.get("identity", "primary-identity");
  if (!identity) {
    identity = await generateIdentityKeys();
    await db.put("identity", identity);
  }

  let profile = await db.get("profile", "local-user");
  if (!profile) {
    profile = {
      id: "local-user",
      fingerprint: identity.fingerprint,
      name: "Alex Morgan",
      status: "Available",
      avatarPresetId: "pastel-indigo",
      profileVersion: 1,
      publicKeyJwk: identity.ecdsaPublicKeyJwk,
      ecdhPublicKeyJwk: identity.ecdhPublicKeyJwk,
      updatedAt: Date.now(),
    };
    await db.put("profile", profile);
  } else if (!profile.ecdhPublicKeyJwk) {
    profile = {
      ...profile,
      ecdhPublicKeyJwk: identity.ecdhPublicKeyJwk,
    };
    await db.put("profile", profile);
  }

  const security = await getSecuritySettings();

  // Remove any legacy pre-release demo peers/messages if present
  const existingPeers = await db.getAll("peers");
  const legacyDemoPeers = existingPeers.filter((p) => p.id.startsWith("demo-"));
  if (legacyDemoPeers.length > 0) {
    for (const dp of legacyDemoPeers) {
      await wipePeerMessages(dp.id);
      await db.delete("peers", dp.id);
    }
  }

  return { identity, profile, security };
}

export async function panicShredAllData(): Promise<{
  identity: IdentityKeyRecord;
  profile: UserProfile;
  security: SecuritySettings;
}> {
  pendingPeerUpdates.clear();
  if (peerFlushTimer) {
    clearTimeout(peerFlushTimer);
    peerFlushTimer = null;
  }

  const db = await getDB();
  const tx = db.transaction(
    ["identity", "profile", "peers", "groups", "messages", "security"],
    "readwrite"
  );
  await Promise.all([
    tx.objectStore("identity").clear(),
    tx.objectStore("profile").clear(),
    tx.objectStore("peers").clear(),
    tx.objectStore("groups").clear(),
    tx.objectStore("messages").clear(),
    tx.objectStore("security").clear(),
  ]);
  await tx.done;

  const identity = await generateIdentityKeys();
  const profile: UserProfile = {
    id: "local-user",
    fingerprint: identity.fingerprint,
    name: "User",
    status: "Available",
    avatarPresetId: "pastel-slate",
    profileVersion: 1,
    publicKeyJwk: identity.ecdsaPublicKeyJwk,
    ecdhPublicKeyJwk: identity.ecdhPublicKeyJwk,
    updatedAt: Date.now(),
  };
  const security: SecuritySettings = {
    id: "security-config",
    pinSalt: generatePinSalt(),
    defaultGhostMode: false,
    updatedAt: Date.now(),
  };

  const writeTx = db.transaction(["identity", "profile", "security"], "readwrite");
  await Promise.all([
    writeTx.objectStore("identity").put(identity),
    writeTx.objectStore("profile").put(profile),
    writeTx.objectStore("security").put(security),
  ]);
  await writeTx.done;

  return { identity, profile, security };
}

export async function getUserProfile(): Promise<UserProfile | undefined> {
  const db = await getDB();
  return db.get("profile", "local-user");
}

export async function saveUserProfile(
  updates: Partial<Pick<UserProfile, "name" | "status" | "avatarBase64" | "avatarPresetId">>
): Promise<UserProfile> {
  const db = await getDB();
  const current = await db.get("profile", "local-user");
  if (!current) {
    await initLocalIdentityAndProfile();
    return saveUserProfile(updates);
  }

  const nextProfile: UserProfile = {
    ...current,
    ...updates,
    profileVersion: current.profileVersion + 1,
    updatedAt: Date.now(),
  };
  await db.put("profile", nextProfile);
  return nextProfile;
}

export async function resetLocalIdentity(): Promise<{
  identity: IdentityKeyRecord;
  profile: UserProfile;
}> {
  const db = await getDB();
  const identity = await generateIdentityKeys();
  await db.put("identity", identity);

  const current = await db.get("profile", "local-user");
  const nextProfile: UserProfile = {
    id: "local-user",
    fingerprint: identity.fingerprint,
    name: current?.name ?? "Alex Morgan",
    status: current?.status ?? "Available",
    avatarBase64: current?.avatarBase64,
    avatarPresetId: current?.avatarPresetId ?? "pastel-indigo",
    profileVersion: (current?.profileVersion ?? 0) + 1,
    publicKeyJwk: identity.ecdsaPublicKeyJwk,
    ecdhPublicKeyJwk: identity.ecdhPublicKeyJwk,
    updatedAt: Date.now(),
  };
  await db.put("profile", nextProfile);
  return { identity, profile: nextProfile };
}

export async function getGroups(): Promise<GroupChat[]> {
  const db = await getDB();
  const groups = await db.getAll("groups");
  return groups.sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    return b.lastMessageAt - a.lastMessageAt;
  });
}

export async function getGroup(groupId: string): Promise<GroupChat | undefined> {
  const db = await getDB();
  return db.get("groups", groupId);
}

export async function upsertGroup(group: GroupChat): Promise<GroupChat> {
  const db = await getDB();
  await db.put("groups", group);
  return group;
}

export async function updateGroup(
  groupId: string,
  updates: Partial<GroupChat>
): Promise<GroupChat | undefined> {
  const db = await getDB();
  const existing = await db.get("groups", groupId);
  if (!existing) return undefined;
  const updated: GroupChat = { ...existing, ...updates };
  await db.put("groups", updated);
  return updated;
}

export async function getPeers(): Promise<Peer[]> {
  const db = await getDB();
  const peers = await db.getAll("peers");
  return peers.sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    return b.lastMessageAt - a.lastMessageAt;
  });
}

export async function getPeer(peerId: string): Promise<Peer | undefined> {
  const db = await getDB();
  return db.get("peers", peerId);
}

export async function upsertPeer(peer: Peer): Promise<Peer> {
  const db = await getDB();
  await db.put("peers", peer);
  return peer;
}

export async function updatePeer(
  peerId: string,
  updates: Partial<Peer>
): Promise<Peer | undefined> {
  const db = await getDB();
  const existing = await db.get("peers", peerId);
  if (!existing) return undefined;
  const updated: Peer = { ...existing, ...updates };
  await db.put("peers", updated);
  return updated;
}

/**
 * Debounced batched peer metadata write for high-frequency updates like latency pings.
 */
export function schedulePeerUpdate(
  peerId: string,
  updates: Partial<Peer>
): Promise<void> {
  const existing = pendingPeerUpdates.get(peerId) ?? {};
  pendingPeerUpdates.set(peerId, { ...existing, ...updates });

  return new Promise((resolve) => {
    peerFlushResolvers.push(resolve);
    if (peerFlushTimer) return;
    peerFlushTimer = setTimeout(async () => {
      peerFlushTimer = null;
      const entries = Array.from(pendingPeerUpdates.entries());
      pendingPeerUpdates.clear();
      const resolvers = peerFlushResolvers;
      peerFlushResolvers = [];

      try {
        const db = await getDB();
        const tx = db.transaction("peers", "readwrite");
        for (const [pid, patch] of entries) {
          const current = await tx.store.get(pid);
          if (current) {
            await tx.store.put({ ...current, ...patch });
          }
        }
        await tx.done;
      } finally {
        for (const r of resolvers) r();
      }
    }, 200);
  });
}

export async function wipePeerMessages(peerId: string): Promise<string[]> {
  const db = await getDB();
  const tx = db.transaction(["messages", "peers", "groups"], "readwrite");
  const index = tx.objectStore("messages").index("by-peer");
  let cursor = await index.openCursor(peerId);
  const wipedIds: string[] = [];
  while (cursor) {
    wipedIds.push(cursor.value.id);
    await cursor.delete();
    cursor = await cursor.continue();
  }
  const peer = await tx.objectStore("peers").get(peerId);
  if (peer) {
    await tx.objectStore("peers").put({
      ...peer,
      lastMessageText: "No messages yet",
      unreadCount: 0,
      lastMessageDelivered: true,
    });
  }
  const group = await tx.objectStore("groups").get(peerId);
  if (group) {
    await tx.objectStore("groups").put({
      ...group,
      lastMessageText: "No messages yet",
      lastMessageSenderName: undefined,
      unreadCount: 0,
      lastMessageDelivered: true,
    });
  }
  await tx.done;
  return wipedIds;
}

/**
 * Fetches a page of up to `limit` (default 50) messages using the compound
 * [peerId, timestamp] index in reverse cursor order (< 5ms even for large histories).
 */
export async function getMessagesPage(
  peerId: string,
  limit = 50,
  beforeTimestamp?: number
): Promise<{ messages: ChatMessage[]; hasMore: boolean }> {
  const db = await getDB();
  const tx = db.transaction("messages", "readonly");
  const index = tx.store.index("by-peer-ts");
  const upperBound = beforeTimestamp ?? Number.MAX_SAFE_INTEGER;
  const range = IDBKeyRange.bound(
    [peerId, 0],
    [peerId, upperBound],
    false,
    Boolean(beforeTimestamp)
  );

  const collected: ChatMessage[] = [];
  let cursor = await index.openCursor(range, "prev");
  let hasMore = false;

  while (cursor) {
    if (collected.length >= limit) {
      hasMore = true;
      break;
    }
    collected.push(cursor.value);
    cursor = await cursor.continue();
  }

  await tx.done;
  collected.reverse();
  return { messages: collected, hasMore };
}

export async function getMessages(peerId: string): Promise<ChatMessage[]> {
  const { messages } = await getMessagesPage(peerId, 50);
  return messages;
}

export async function addMessage(message: ChatMessage): Promise<ChatMessage> {
  const db = await getDB();
  const tx = db.transaction(["messages", "peers", "groups"], "readwrite");
  await tx.objectStore("messages").put(message);

  const preview =
    message.type === "image"
      ? "Sent a photo"
      : message.type === "file"
        ? `File: ${message.fileName ?? "Attachment"}`
        : message.type === "walkie-talkie"
          ? "Walkie-Talkie voice clip"
          : message.text ?? "";

  const peer = await tx.objectStore("peers").get(message.peerId);
  if (peer) {
    await tx.objectStore("peers").put({
      ...peer,
      lastMessageText: preview,
      lastMessageAt: message.timestamp,
      lastMessageSender: message.sender,
      lastMessageDelivered: message.delivered,
      unreadCount:
        message.sender === "peer" && !message.read
          ? peer.unreadCount + 1
          : peer.unreadCount,
    });
  }

  const group = await tx.objectStore("groups").get(message.peerId);
  if (group) {
    await tx.objectStore("groups").put({
      ...group,
      lastMessageText: preview,
      lastMessageSenderName: message.sender === "me" ? "You" : message.senderName,
      lastMessageAt: message.timestamp,
      lastMessageSender: message.sender,
      lastMessageDelivered: message.delivered,
      unreadCount:
        message.sender === "peer" && !message.read
          ? group.unreadCount + 1
          : group.unreadCount,
    });
  }

  await tx.done;
  return message;
}

/**
 * Batches multiple message status updates (read receipts, delivery ACKs)
 * into a single IndexedDB readwrite transaction.
 */
export async function batchUpdateMessages(
  updates: Array<{ id: string; changes: Partial<ChatMessage> }>
): Promise<void> {
  if (updates.length === 0) return;
  const db = await getDB();
  const tx = db.transaction("messages", "readwrite");
  for (const item of updates) {
    const existing = await tx.store.get(item.id);
    if (existing) {
      await tx.store.put({ ...existing, ...item.changes });
    }
  }
  await tx.done;
}

export async function updateMessage(
  messageId: string,
  updates: Partial<ChatMessage>
): Promise<ChatMessage | undefined> {
  const db = await getDB();
  const existing = await db.get("messages", messageId);
  if (!existing) return undefined;
  const updated: ChatMessage = { ...existing, ...updates };
  await db.put("messages", updated);
  return updated;
}

export async function deleteMessage(messageId: string): Promise<void> {
  const db = await getDB();
  const existing = await db.get("messages", messageId);
  if (!existing) return;

  await db.delete("messages", messageId);

  const { messages: latest } = await getMessagesPage(existing.peerId, 1);
  const last = latest[0];
  const preview = last
    ? last.type === "image"
      ? "Sent a photo"
      : last.type === "file"
        ? `File: ${last.fileName ?? "Attachment"}`
        : last.type === "walkie-talkie"
          ? "Walkie-Talkie voice clip"
          : last.text ?? ""
    : "Message self-destructed";

  const peer = await db.get("peers", existing.peerId);
  if (peer) {
    await db.put("peers", {
      ...peer,
      lastMessageText: preview,
      ...(last
        ? {
            lastMessageAt: last.timestamp,
            lastMessageSender: last.sender,
            lastMessageDelivered: last.delivered,
          }
        : {}),
    });
  }

  const group = await db.get("groups", existing.peerId);
  if (group) {
    await db.put("groups", {
      ...group,
      lastMessageText: preview,
      lastMessageSenderName: last
        ? last.sender === "me"
          ? "You"
          : last.senderName
        : undefined,
      ...(last
        ? {
            lastMessageAt: last.timestamp,
            lastMessageSender: last.sender,
            lastMessageDelivered: last.delivered,
          }
        : {}),
    });
  }
}

export async function markPeerMessagesRead(peerId: string): Promise<string[]> {
  const db = await getDB();
  const tx = db.transaction(["messages", "peers", "groups"], "readwrite");
  const index = tx.objectStore("messages").index("by-peer-ts");
  const range = IDBKeyRange.bound([peerId, 0], [peerId, Number.MAX_SAFE_INTEGER]);
  let cursor = await index.openCursor(range, "prev");
  const newlyReadIds: string[] = [];
  const now = Date.now();

  while (cursor) {
    const msg = cursor.value;
    if (msg.sender === "peer" && !msg.read) {
      await cursor.update({
        ...msg,
        read: true,
        readAt: msg.readAt ?? now,
      });
      newlyReadIds.push(msg.id);
    } else if (msg.sender === "peer" && msg.read) {
      break;
    }
    cursor = await cursor.continue();
  }

  const peer = await tx.objectStore("peers").get(peerId);
  if (peer && peer.unreadCount > 0) {
    await tx.objectStore("peers").put({ ...peer, unreadCount: 0 });
  }

  const group = await tx.objectStore("groups").get(peerId);
  if (group && group.unreadCount > 0) {
    await tx.objectStore("groups").put({ ...group, unreadCount: 0 });
  }

  await tx.done;
  return newlyReadIds;
}
