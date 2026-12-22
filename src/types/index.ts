export type AvatarPreset = {
  id: string;
  label: string;
  bgClass: string;
  bgHex: string;
  accentHex: string;
  initialsColor: string;
  pattern: "waves" | "dots" | "orbit" | "prism" | "bloom" | "grid" | "halo" | "leaf";
};

export interface IdentityKeyRecord {
  id: string;
  fingerprint: string;
  zirlaId?: string;
  ecdsaPublicKeyPem?: string;
  ecdsaPublicKeyJwk: JsonWebKey;
  ecdsaPrivateKeyJwk: JsonWebKey;
  ecdhPublicKeyJwk: JsonWebKey;
  ecdhPrivateKeyJwk: JsonWebKey;
  createdAt: number;
}

export interface SecuritySettings {
  id: string;
  pinSalt: string;
  normalPinHash?: string;
  panicPinHash?: string;
  defaultGhostMode: boolean;
  forceTurnRelay?: boolean;
  updatedAt: number;
}

export interface UserProfile {
  id: string;
  fingerprint: string;
  name: string;
  status: string;
  avatarBase64?: string;
  avatarPresetId: string;
  profileVersion: number;
  publicKeyJwk: JsonWebKey;
  ecdhPublicKeyJwk: JsonWebKey;
  updatedAt: number;
}

export interface Peer {
  id: string;
  fingerprint: string;
  name: string;
  status: string;
  avatarBase64?: string;
  avatarPresetId: string;
  profileVersion: number;
  ecdhPublicKeyJwk?: JsonWebKey;
  isOnline: boolean;
  isArchived: boolean;
  isPinned: boolean;
  ephemeralMode: boolean; // Ghost RAM-Only mode
  lastMessageText: string;
  lastMessageAt: number;
  lastMessageSender: "me" | "peer";
  lastMessageDelivered: boolean;
  unreadCount: number;
  latencyMs?: number;
  createdAt: number;
}

export type GroupIconId =
  | "users"
  | "radio"
  | "compass"
  | "flame"
  | "shield"
  | "mountain"
  | "zap"
  | "tent";

export interface GroupChat {
  id: string;
  name: string;
  iconId: GroupIconId;
  avatarPresetId: string;
  hostPeerId: string;
  memberIds: string[];
  groupKeyBase64: string;
  ephemeralMode: boolean;
  isArchived: boolean;
  isPinned: boolean;
  lastMessageText: string;
  lastMessageSenderName?: string;
  lastMessageSender: "me" | "peer";
  lastMessageDelivered: boolean;
  lastMessageAt: number;
  unreadCount: number;
  createdAt: number;
}

export type SelfDestructTtl = 0 | 10 | 60;

export interface ChatMessage {
  id: string;
  peerId: string; // peerId or groupId
  sender: "me" | "peer";
  senderPeerId?: string;
  senderName?: string;
  type: "text" | "file" | "image" | "video" | "voice-note" | "walkie-talkie" | "system";
  text?: string;
  fileName?: string;
  fileSize?: number;
  fileMime?: string;
  fileDataUrl?: string;
  fileBlob?: Blob;
  transferProgress?: number;
  durationMs?: number;
  playOnce?: boolean;
  played?: boolean;
  timestamp: number;
  delivered: boolean;
  read: boolean;
  deliveryStatus?: MessageDeliveryStatus;
  readAt?: number;
  ttlSeconds?: SelfDestructTtl;
  ephemeral?: boolean; // Ghost RAM-Only flag
}

export interface EncryptedPacketEnvelope {
  v: 1;
  enc: "AES-GCM";
  iv: string;
  ct: string;
}

export type DataChannelPacket =
  | {
      type: "PROFILE_HELLO";
      fingerprint: string;
      name: string;
      status: string;
      avatarBase64?: string;
      avatarPresetId: string;
      version: number;
      publicKeyJwk?: JsonWebKey;
      ecdhPublicKeyJwk?: JsonWebKey;
    }
  | {
      type: "PROFILE_UPDATE";
      fingerprint: string;
      name: string;
      status: string;
      avatarBase64?: string;
      avatarPresetId: string;
      version: number;
    }
  | {
      type: "CHAT_MESSAGE";
      id: string;
      text: string;
      timestamp: number;
      ephemeral?: boolean;
      ttlSeconds?: SelfDestructTtl;
    }
  | {
      type: "TYPING";
      isTyping: boolean;
    }
  | {
      type: "READ_RECEIPT";
      messageIds: string[];
    }
  | {
      type: "DELIVERY_ACK";
      messageId: string;
    }
  | {
      type: "WALKIE_TALKIE_START";
      timestamp: number;
    }
  | {
      type: "WALKIE_TALKIE_STOP";
      durationMs: number;
      ttlSeconds?: SelfDestructTtl;
    }
  | {
      type: "FILE_META";
      fileId: string;
      name: string;
      size: number;
      mime: string;
      totalChunks: number;
      timestamp: number;
      ttlSeconds?: SelfDestructTtl;
      playOnce?: boolean;
      durationMs?: number;
    }
  | {
      type: "FILE_CHUNK";
      fileId: string;
      index: number;
      data: string;
    }
  | {
      type: "FILE_COMPLETE";
      fileId: string;
    }
  | {
      type: "CALL_INVITE";
      callId: string;
      timestamp: number;
    }
  | {
      type: "CALL_ACCEPT";
      callId: string;
    }
  | {
      type: "CALL_REJECT";
      callId: string;
    }
  | {
      type: "CALL_END";
      callId: string;
    }
  | {
      type: "PING";
      sentAt: number;
    }
  | {
      type: "PONG";
      sentAt: number;
    }
  | {
      type: "GROUP_INVITE";
      groupId: string;
      name: string;
      iconId: GroupIconId;
      avatarPresetId: string;
      hostPeerId: string;
      memberIds: string[];
      groupKeyBase64: string;
      ephemeralMode?: boolean;
      createdAt: number;
    }
  | {
      type: "GROUP_RELAY_ENVELOPE";
      groupId: string;
      messageId: string;
      originPeerId: string;
      originName: string;
      iv: string;
      ct: string;
    }
  | {
      type: "GROUP_PTT_STATE";
      groupId: string;
      speakerPeerId: string;
      speakerName: string;
      active: boolean;
      durationMs?: number;
      ttlSeconds?: SelfDestructTtl;
    };

export type GroupInnerPayload =
  | {
      kind: "text";
      id: string;
      text: string;
      timestamp: number;
      ephemeral?: boolean;
      ttlSeconds?: SelfDestructTtl;
    }
  | {
      kind: "file-meta";
      fileId: string;
      name: string;
      size: number;
      mime: string;
      totalChunks: number;
      timestamp: number;
      ttlSeconds?: SelfDestructTtl;
      playOnce?: boolean;
      durationMs?: number;
    }
  | {
      kind: "file-chunk";
      fileId: string;
      index: number;
      data: string;
    }
  | {
      kind: "file-complete";
      fileId: string;
    };

export type ConnectionState =
  | "disconnected"
  | "creating-offer"
  | "awaiting-answer"
  | "creating-answer"
  | "connecting"
  | "connected"
  | "failed";

export interface CallState {
  status: "idle" | "outgoing" | "incoming" | "active";
  peerId: string | null;
  callId: string | null;
  startedAt: number | null;
  isMuted: boolean;
  isSpeaker: boolean;
}

export type MessageDeliveryStatus = "queued" | "sent" | "delivered";

export interface HybridIdentityRecord {
  id: string;
  zirlaId: string;
  keys: IdentityKeyRecord;
  profile: {
    name: string;
    status: string;
    avatarBase64?: string;
    avatarPresetId: string;
    profileVersion: number;
  };
  updatedAt: number;
}

export interface ContactRecord {
  zirlaId: string;
  name: string;
  status?: string;
  avatarBase64?: string;
  avatarPresetId?: string;
  publicKeyPem?: string;
  ecdhPublicKeyJwk: JsonWebKey;
  ecdsaPublicKeyJwk?: JsonWebKey;
  sasVerified: boolean;
  sasDigits?: string;
  sasEmojis?: [string, string, string, string];
  verifiedAt?: number;
  lastSeenAt: number;
  createdAt: number;
}

export interface StoredHybridMessage {
  id: string;
  peerId: string;
  sender: "me" | "peer";
  content?: string;
  ciphertext?: string;
  iv?: string;
  plaintext?: string;
  status: MessageDeliveryStatus;
  timestamp: number;
}

export interface OutboxQueueItem {
  id: string;
  peerId: string;
  messageId: string;
  ciphertext: string;
  iv: string;
  signature?: string;
  timestamp: number;
  retryCount: number;
  lastAttemptAt?: number;
}
