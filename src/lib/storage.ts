import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import {
  deriveZirlaId,
  exportPublicKeyToPem,
  generateIdentityKeys,
} from "@/lib/crypto";
import type {
  ContactRecord,
  HybridIdentityRecord,
  MessageDeliveryStatus,
  OutboxQueueItem,
  StoredHybridMessage,
} from "@/types";

interface ZirlaHybridStorageSchema extends DBSchema {
  identity: {
    key: string;
    value: HybridIdentityRecord;
  };
  contacts: {
    key: string;
    value: ContactRecord;
    indexes: {
      "by-last-seen": number;
    };
  };
  messages: {
    key: string;
    value: StoredHybridMessage;
    indexes: {
      "by-peer": string;
      "by-peer-ts": [string, number];
      "by-status": MessageDeliveryStatus;
    };
  };
  outbox: {
    key: string;
    value: OutboxQueueItem;
    indexes: {
      "by-peer": string;
      "by-timestamp": number;
      "by-message": string;
    };
  };
}

const HYBRID_DB_NAME = "zirla-hybrid-vault";
const HYBRID_DB_VERSION = 1;
const PRIMARY_IDENTITY_KEY = "local-identity";

let storageDbPromise: Promise<IDBPDatabase<ZirlaHybridStorageSchema>> | null = null;

function getStorageDB(): Promise<IDBPDatabase<ZirlaHybridStorageSchema>> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("IndexedDB is only available in the browser"));
  }
  if (!storageDbPromise) {
    storageDbPromise = openDB<ZirlaHybridStorageSchema>(
      HYBRID_DB_NAME,
      HYBRID_DB_VERSION,
      {
        upgrade(db) {
          if (!db.objectStoreNames.contains("identity")) {
            db.createObjectStore("identity", { keyPath: "id" });
          }

          if (!db.objectStoreNames.contains("contacts")) {
            const contacts = db.createObjectStore("contacts", {
              keyPath: "zirlaId",
            });
            contacts.createIndex("by-last-seen", "lastSeenAt", {
              unique: false,
            });
          }

          if (!db.objectStoreNames.contains("messages")) {
            const messages = db.createObjectStore("messages", { keyPath: "id" });
            messages.createIndex("by-peer", "peerId", { unique: false });
            messages.createIndex("by-peer-ts", ["peerId", "timestamp"], {
              unique: false,
            });
            messages.createIndex("by-status", "status", { unique: false });
          }

          if (!db.objectStoreNames.contains("outbox")) {
            const outbox = db.createObjectStore("outbox", { keyPath: "id" });
            outbox.createIndex("by-peer", "peerId", { unique: false });
            outbox.createIndex("by-timestamp", "timestamp", { unique: false });
            outbox.createIndex("by-message", "messageId", { unique: false });
          }
        },
      }
    );
  }
  return storageDbPromise;
}

/* ============================================================================
 * 1. IDENTITY STORE (Local ECDH + ECDSA Keypair & Profile)
 * ============================================================================ */

export async function getStoredIdentity(): Promise<HybridIdentityRecord | undefined> {
  const db = await getStorageDB();
  return db.get("identity", PRIMARY_IDENTITY_KEY);
}

export async function saveStoredIdentity(
  record: HybridIdentityRecord
): Promise<HybridIdentityRecord> {
  const db = await getStorageDB();
  await db.put("identity", record);
  return record;
}

export async function initHybridIdentity(initialProfile?: {
  name?: string;
  status?: string;
  avatarBase64?: string;
  avatarPresetId?: string;
}): Promise<HybridIdentityRecord> {
  const existing = await getStoredIdentity();
  if (existing) {
    if (!existing.keys.ecdsaPublicKeyPem || !existing.keys.zirlaId) {
      const ecdsaPublicKeyPem =
        existing.keys.ecdsaPublicKeyPem ??
        (await exportPublicKeyToPem(existing.keys.ecdsaPublicKeyJwk, "ECDSA"));
      const zirlaId =
        existing.keys.zirlaId ?? (await deriveZirlaId(ecdsaPublicKeyPem));
      const upgraded: HybridIdentityRecord = {
        ...existing,
        keys: {
          ...existing.keys,
          ecdsaPublicKeyPem,
          zirlaId,
        },
        updatedAt: Date.now(),
      };
      return saveStoredIdentity(upgraded);
    }
    return existing;
  }

  const keys = await generateIdentityKeys();
  const record: HybridIdentityRecord = {
    id: PRIMARY_IDENTITY_KEY,
    zirlaId: keys.zirlaId ?? keys.fingerprint,
    keys,
    profile: {
      name: initialProfile?.name ?? "Zirla User",
      status: initialProfile?.status ?? "Available",
      avatarBase64: initialProfile?.avatarBase64,
      avatarPresetId: initialProfile?.avatarPresetId ?? "pastel-indigo",
      profileVersion: 1,
    },
    updatedAt: Date.now(),
  };
  return saveStoredIdentity(record);
}

export async function updateStoredIdentityProfile(
  updates: Partial<HybridIdentityRecord["profile"]>
): Promise<HybridIdentityRecord> {
  const current = await initHybridIdentity();
  const next: HybridIdentityRecord = {
    ...current,
    profile: {
      ...current.profile,
      ...updates,
      profileVersion: current.profile.profileVersion + 1,
    },
    updatedAt: Date.now(),
  };
  return saveStoredIdentity(next);
}

/* ============================================================================
 * 2. CONTACTS STORE (Zirla ID, Public Keys, SAS Verification Status)
 * ============================================================================ */

export async function upsertContact(
  contact: ContactRecord
): Promise<ContactRecord> {
  const db = await getStorageDB();
  await db.put("contacts", contact);
  return contact;
}

export async function getContact(
  zirlaId: string
): Promise<ContactRecord | undefined> {
  const db = await getStorageDB();
  return db.get("contacts", zirlaId);
}

export async function getAllContacts(): Promise<ContactRecord[]> {
  const db = await getStorageDB();
  const list = await db.getAllFromIndex("contacts", "by-last-seen");
  return list.reverse();
}

export async function getVerifiedContacts(): Promise<ContactRecord[]> {
  const contacts = await getAllContacts();
  return contacts.filter((c) => c.sasVerified);
}

/**
 * Updates a contact's public keys (`publicKeyPem` and/or `ecdhPublicKeyJwk`).
 * Automatically revokes SAS verification if either key changes (anti-MitM safeguard).
 */
export async function updateContactPublicKeys(
  zirlaId: string,
  keys: {
    publicKeyPem?: string;
    ecdhPublicKeyJwk?: JsonWebKey;
    ecdsaPublicKeyJwk?: JsonWebKey;
  }
): Promise<ContactRecord | undefined> {
  const db = await getStorageDB();
  const existing = await db.get("contacts", zirlaId);
  if (!existing) return undefined;

  const pemChanged =
    keys.publicKeyPem !== undefined &&
    existing.publicKeyPem !== undefined &&
    keys.publicKeyPem.trim() !== existing.publicKeyPem.trim();
  const ecdhChanged =
    keys.ecdhPublicKeyJwk !== undefined &&
    (existing.ecdhPublicKeyJwk.x !== keys.ecdhPublicKeyJwk.x ||
      existing.ecdhPublicKeyJwk.y !== keys.ecdhPublicKeyJwk.y);
  const keyChanged = pemChanged || ecdhChanged;

  const updated: ContactRecord = {
    ...existing,
    publicKeyPem: keys.publicKeyPem ?? existing.publicKeyPem,
    ecdhPublicKeyJwk: keys.ecdhPublicKeyJwk ?? existing.ecdhPublicKeyJwk,
    ecdsaPublicKeyJwk: keys.ecdsaPublicKeyJwk ?? existing.ecdsaPublicKeyJwk,
    ...(keyChanged
      ? {
          sasVerified: false,
          sasDigits: undefined,
          sasEmojis: undefined,
          verifiedAt: undefined,
        }
      : {}),
    lastSeenAt: Date.now(),
  };

  await db.put("contacts", updated);
  return updated;
}

export async function markContactSasVerified(
  zirlaId: string,
  sasDigits: string,
  sasEmojis: [string, string, string, string]
): Promise<ContactRecord | undefined> {
  const db = await getStorageDB();
  const existing = await db.get("contacts", zirlaId);
  if (!existing) return undefined;

  const updated: ContactRecord = {
    ...existing,
    sasVerified: true,
    sasDigits,
    sasEmojis,
    verifiedAt: Date.now(),
  };
  await db.put("contacts", updated);
  return updated;
}

export async function revokeContactSas(
  zirlaId: string
): Promise<ContactRecord | undefined> {
  const db = await getStorageDB();
  const existing = await db.get("contacts", zirlaId);
  if (!existing) return undefined;

  const updated: ContactRecord = {
    ...existing,
    sasVerified: false,
    sasDigits: undefined,
    sasEmojis: undefined,
    verifiedAt: undefined,
  };
  await db.put("contacts", updated);
  return updated;
}

export async function removeContact(zirlaId: string): Promise<void> {
  const db = await getStorageDB();
  await db.delete("contacts", zirlaId);
}

/* ============================================================================
 * 3. MESSAGES STORE (Ciphertext / Local Plaintext, Delivery Status, Timestamp)
 * ============================================================================ */

export async function saveStoredMessage(
  msg: StoredHybridMessage
): Promise<StoredHybridMessage> {
  const db = await getStorageDB();
  await db.put("messages", msg);
  return msg;
}

export async function getStoredMessages(
  peerId: string,
  limit = 50,
  beforeTimestamp?: number
): Promise<{ messages: StoredHybridMessage[]; hasMore: boolean }> {
  const db = await getStorageDB();
  const tx = db.transaction("messages", "readonly");
  const index = tx.store.index("by-peer-ts");
  const upper = beforeTimestamp ?? Number.MAX_SAFE_INTEGER;
  const range = IDBKeyRange.bound(
    [peerId, 0],
    [peerId, upper],
    false,
    Boolean(beforeTimestamp)
  );

  const collected: StoredHybridMessage[] = [];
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

export async function updateStoredMessageStatus(
  messageId: string,
  status: MessageDeliveryStatus
): Promise<StoredHybridMessage | undefined> {
  const db = await getStorageDB();
  const existing = await db.get("messages", messageId);
  if (!existing) return undefined;
  const updated: StoredHybridMessage = { ...existing, status };
  await db.put("messages", updated);
  return updated;
}

export async function batchUpdateStoredMessageStatuses(
  updates: Array<{ id: string; status: MessageDeliveryStatus }>
): Promise<void> {
  if (updates.length === 0) return;
  const db = await getStorageDB();
  const tx = db.transaction("messages", "readwrite");
  for (const item of updates) {
    const existing = await tx.store.get(item.id);
    if (existing) {
      await tx.store.put({ ...existing, status: item.status });
    }
  }
  await tx.done;
}

export async function deleteStoredMessage(messageId: string): Promise<void> {
  const db = await getStorageDB();
  await db.delete("messages", messageId);
}

export async function getMessagesByStatus(
  status: MessageDeliveryStatus
): Promise<StoredHybridMessage[]> {
  const db = await getStorageDB();
  return db.getAllFromIndex("messages", "by-status", status);
}

export async function clearStoredMessagesForPeer(peerId: string): Promise<void> {
  const db = await getStorageDB();
  const tx = db.transaction(["messages", "outbox"], "readwrite");
  const msgIdx = tx.objectStore("messages").index("by-peer");
  let msgCursor = await msgIdx.openCursor(peerId);
  while (msgCursor) {
    await msgCursor.delete();
    msgCursor = await msgCursor.continue();
  }
  const outboxIdx = tx.objectStore("outbox").index("by-peer");
  let outboxCursor = await outboxIdx.openCursor(peerId);
  while (outboxCursor) {
    await outboxCursor.delete();
    outboxCursor = await outboxCursor.continue();
  }
  await tx.done;
}

/* ============================================================================
 * 4. OUTBOX STORE (Offline Encrypted Message Queue)
 * ============================================================================ */

/**
 * Atomically stores a 'queued' message in `messages` and appends its encrypted
 * payload to `outbox` so zero messages are lost when sending offline.
 */
export async function queueOfflineMessage(
  msg: Omit<StoredHybridMessage, "status">,
  outboxItem: OutboxQueueItem
): Promise<void> {
  const db = await getStorageDB();
  const tx = db.transaction(["messages", "outbox"], "readwrite");
  await tx.objectStore("messages").put({ ...msg, status: "queued" });
  await tx.objectStore("outbox").put(outboxItem);
  await tx.done;
}

export async function enqueueOutboxItem(
  item: OutboxQueueItem
): Promise<OutboxQueueItem> {
  const db = await getStorageDB();
  await db.put("outbox", item);
  return item;
}

export async function getOutboxItemsForPeer(
  peerId: string
): Promise<OutboxQueueItem[]> {
  const db = await getStorageDB();
  const items = await db.getAllFromIndex("outbox", "by-peer", peerId);
  return items.sort((a, b) => a.timestamp - b.timestamp);
}

export async function getAllOutboxItems(): Promise<OutboxQueueItem[]> {
  const db = await getStorageDB();
  return db.getAllFromIndex("outbox", "by-timestamp");
}

export async function getOutboxCount(): Promise<number> {
  const db = await getStorageDB();
  return db.count("outbox");
}

export async function recordOutboxAttempt(
  outboxId: string
): Promise<OutboxQueueItem | undefined> {
  const db = await getStorageDB();
  const existing = await db.get("outbox", outboxId);
  if (!existing) return undefined;
  const updated: OutboxQueueItem = {
    ...existing,
    retryCount: existing.retryCount + 1,
    lastAttemptAt: Date.now(),
  };
  await db.put("outbox", updated);
  return updated;
}

/**
 * Atomically removes an outbox item after relay/P2P transmission and promotes
 * the corresponding stored message status from 'queued' to 'sent' (or 'delivered').
 */
export async function markOutboxItemSent(
  outboxId: string,
  nextStatus: Extract<MessageDeliveryStatus, "sent" | "delivered"> = "sent"
): Promise<void> {
  const db = await getStorageDB();
  const tx = db.transaction(["outbox", "messages"], "readwrite");
  const item = await tx.objectStore("outbox").get(outboxId);
  if (item) {
    const msg = await tx.objectStore("messages").get(item.messageId);
    if (msg) {
      await tx.objectStore("messages").put({ ...msg, status: nextStatus });
    }
    await tx.objectStore("outbox").delete(outboxId);
  }
  await tx.done;
}

export async function removeOutboxItem(outboxId: string): Promise<void> {
  const db = await getStorageDB();
  await db.delete("outbox", outboxId);
}

export async function shredHybridStorage(): Promise<void> {
  const db = await getStorageDB();
  const tx = db.transaction(
    ["identity", "contacts", "messages", "outbox"],
    "readwrite"
  );
  await Promise.all([
    tx.objectStore("identity").clear(),
    tx.objectStore("contacts").clear(),
    tx.objectStore("messages").clear(),
    tx.objectStore("outbox").clear(),
  ]);
  await tx.done;
}
