import { signWithIdentity } from "@/lib/crypto";
import { networkManager } from "@/lib/network-manager";
import {
  getAllOutboxItems,
  markOutboxItemSent,
  queueOfflineMessage,
  recordOutboxAttempt,
  updateStoredMessageStatus,
} from "@/lib/storage";
import type { HybridIdentityRecord } from "@/types";

/* ============================================================================
 * 1. EXISTING LOCAL LAN WEBSOCKET SIGNALER (Preserved for Local QR/WS Fallback)
 * ============================================================================ */

export interface LocalSignalMessage {
  type: "join" | "peer-joined" | "offer" | "answer" | "error";
  room: string;
  senderFingerprint?: string;
  senderName?: string;
  payload?: string;
  message?: string;
}

export class LocalWebSocketSignaler {
  private ws: WebSocket | null = null;
  private room = "";

  public connect(
    url: string,
    room: string,
    identity: { fingerprint: string; name: string },
    handlers: {
      onConnected: () => void;
      onPeerJoined: (info: { fingerprint?: string; name?: string }) => void;
      onOffer: (payload: string, senderName?: string) => void;
      onAnswer: (payload: string, senderName?: string) => void;
      onError: (err: string) => void;
      onClose: () => void;
    }
  ) {
    this.disconnect();
    this.room = room;

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: "join",
            room,
            senderFingerprint: identity.fingerprint,
            senderName: identity.name,
          } satisfies LocalSignalMessage)
        );
        handlers.onConnected();
      };

      ws.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        try {
          const msg = JSON.parse(event.data) as LocalSignalMessage;
          if (msg.type === "peer-joined") {
            handlers.onPeerJoined({
              fingerprint: msg.senderFingerprint,
              name: msg.senderName,
            });
          } else if (msg.type === "offer" && msg.payload) {
            handlers.onOffer(msg.payload, msg.senderName);
          } else if (msg.type === "answer" && msg.payload) {
            handlers.onAnswer(msg.payload, msg.senderName);
          } else if (msg.type === "error") {
            handlers.onError(msg.message ?? "Local signaling error");
          }
        } catch {
          // Ignore malformed signaling frame
        }
      };

      ws.onerror = () => {
        handlers.onError("Could not reach local WebSocket signaling node.");
      };

      ws.onclose = () => {
        handlers.onClose();
      };
    } catch (err) {
      handlers.onError(err instanceof Error ? err.message : "Invalid WebSocket URL");
    }
  }

  public sendSignal(
    type: "offer" | "answer",
    payload: string,
    identity: { fingerprint: string; name: string }
  ) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        type,
        room: this.room,
        senderFingerprint: identity.fingerprint,
        senderName: identity.name,
        payload,
      } satisfies LocalSignalMessage)
    );
  }

  public disconnect() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close error
      }
      this.ws = null;
    }
  }
}

/* ============================================================================
 * 2. HYBRID ONLINE SIGNALING CLIENT (Challenge-Response + WebRTC + Store-Forward)
 * ============================================================================ */

export interface StoreAndForwardPayload {
  messageId: string;
  ciphertext: string;
  iv: string;
  senderPubKey: JsonWebKey;
  signature?: string;
  timestamp: number;
}

export interface IncomingRelayMessage extends StoreAndForwardPayload {
  relayId: string;
  from: string;
}

export type HybridServerFrame =
  | { type: "auth:challenge"; nonce: string }
  | { type: "auth:ok"; zirlaId: string }
  | { type: "auth:error"; message: string }
  | { type: "pong"; sentAt: number }
  | { type: "peer:status"; peerId: string; online: boolean }
  | {
      type: "webrtc:offer";
      from: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: "webrtc:answer";
      from: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: "webrtc:ice-candidate";
      from: string;
      candidate: RTCIceCandidateInit;
    }
  | {
      type: "relay:deliver";
      relayId: string;
      from: string;
      messageId: string;
      ciphertext: string;
      iv: string;
      senderPubKey: JsonWebKey;
      signature?: string;
      timestamp: number;
    }
  | { type: "relay:stored-ack"; messageId: string }
  | { type: "relay:delivered-ack"; messageId: string }
  | { type: "error"; message: string };

export interface HybridSignalingHandlers {
  onAuthenticated?: (zirlaId: string) => void;
  onOffer?: (fromPeerId: string, sdp: RTCSessionDescriptionInit) => void;
  onAnswer?: (fromPeerId: string, sdp: RTCSessionDescriptionInit) => void;
  onIceCandidate?: (fromPeerId: string, candidate: RTCIceCandidateInit) => void;
  onPeerStatus?: (peerId: string, online: boolean) => void;
  onRelayDeliver?: (msg: IncomingRelayMessage) => Promise<void> | void;
  onError?: (message: string) => void;
}

const MAX_BACKOFF_MS = 30_000;
const BASE_BACKOFF_MS = 1_000;

export class HybridSignalingClient {
  private ws: WebSocket | null = null;
  private url: string;
  private identity: HybridIdentityRecord | null = null;
  private handlers: HybridSignalingHandlers = {};

  private shouldReconnect = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private authenticated = false;
  private flushingOutbox = false;

  private onlineListener: (() => void) | null = null;

  constructor(customUrl?: string) {
    this.url = (
      customUrl ??
      process.env.NEXT_PUBLIC_SIGNALING_URL ??
      ""
    ).trim();
  }

  public isConfigured(): boolean {
    return this.url.length > 0;
  }

  public isAuthenticated(): boolean {
    return (
      this.authenticated &&
      this.ws !== null &&
      this.ws.readyState === WebSocket.OPEN
    );
  }

  public connect(
    identity: HybridIdentityRecord,
    handlers: HybridSignalingHandlers = {}
  ) {
    this.identity = identity;
    this.handlers = handlers;

    if (!this.url) {
      networkManager.setSignalingState(false, false);
      return;
    }

    this.shouldReconnect = true;
    this.attachOnlineListener();
    this.openSocket();
  }

  public disconnect() {
    this.shouldReconnect = false;
    this.authenticated = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.detachOnlineListener();
    networkManager.setHeartbeatProbe(null);
    networkManager.setSignalingState(false, false);

    if (this.ws) {
      try {
        this.ws.close(1000, "client-disconnect");
      } catch {
        // Ignore close error
      }
      this.ws = null;
    }
  }

  public sendOffer(toPeerId: string, sdp: RTCSessionDescriptionInit): boolean {
    if (!this.isAuthenticated() || !this.identity) return false;
    return this.sendFrame({
      type: "webrtc:offer",
      to: toPeerId,
      from: this.identity.zirlaId,
      sdp,
    });
  }

  public sendAnswer(toPeerId: string, sdp: RTCSessionDescriptionInit): boolean {
    if (!this.isAuthenticated() || !this.identity) return false;
    return this.sendFrame({
      type: "webrtc:answer",
      to: toPeerId,
      from: this.identity.zirlaId,
      sdp,
    });
  }

  public sendIceCandidate(
    toPeerId: string,
    candidate: RTCIceCandidateInit
  ): boolean {
    if (!this.isAuthenticated() || !this.identity) return false;
    return this.sendFrame({
      type: "webrtc:ice-candidate",
      to: toPeerId,
      from: this.identity.zirlaId,
      candidate,
    });
  }

  /**
   * Store-and-Forward sender: transmits encrypted payload to the signaling server
   * for an offline peer, or queues locally into IndexedDB `outbox` if this device
   * is currently offline.
   */
  public async sendStoreAndForward(
    toPeerId: string,
    payload: StoreAndForwardPayload,
    localPlaintext?: string
  ): Promise<"sent-to-relay" | "queued-in-outbox"> {
    if (this.isAuthenticated() && this.identity) {
      const sent = this.sendFrame({
        type: "relay:store",
        to: toPeerId,
        from: this.identity.zirlaId,
        messageId: payload.messageId,
        ciphertext: payload.ciphertext,
        iv: payload.iv,
        senderPubKey: payload.senderPubKey,
        signature: payload.signature,
        timestamp: payload.timestamp,
      });
      if (sent) {
        return "sent-to-relay";
      }
    }

    const outboxId = `outbox-${payload.messageId}`;
    await queueOfflineMessage(
      {
        id: payload.messageId,
        peerId: toPeerId,
        sender: "me",
        ciphertext: payload.ciphertext,
        iv: payload.iv,
        plaintext: localPlaintext,
        timestamp: payload.timestamp,
      },
      {
        id: outboxId,
        peerId: toPeerId,
        messageId: payload.messageId,
        ciphertext: payload.ciphertext,
        iv: payload.iv,
        signature: payload.signature,
        timestamp: payload.timestamp,
        retryCount: 0,
      }
    );
    return "queued-in-outbox";
  }

  /**
   * Flushes all queued offline messages from IndexedDB `outbox` once the
   * authenticated WebSocket connection is back online.
   */
  public async flushOutbox(): Promise<number> {
    if (!this.isAuthenticated() || !this.identity || this.flushingOutbox) {
      return 0;
    }

    this.flushingOutbox = true;
    let flushedCount = 0;

    try {
      const pending = await getAllOutboxItems();
      for (const item of pending) {
        if (!this.isAuthenticated()) break;

        await recordOutboxAttempt(item.id);
        const ok = this.sendFrame({
          type: "relay:store",
          to: item.peerId,
          from: this.identity.zirlaId,
          messageId: item.messageId,
          ciphertext: item.ciphertext,
          iv: item.iv,
          senderPubKey: this.identity.keys.ecdhPublicKeyJwk,
          signature: item.signature,
          timestamp: item.timestamp,
        });

        if (ok) {
          await markOutboxItemSent(item.id, "sent");
          flushedCount += 1;
        }
      }
    } finally {
      this.flushingOutbox = false;
    }

    return flushedCount;
  }

  public sendPing() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.sendFrame({ type: "ping", sentAt: Date.now() });
  }

  private openSocket() {
    if (!this.url || !this.identity) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      networkManager.setSignalingState(false, false);
      return;
    }

    this.cleanupSocketOnly();

    try {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      this.authenticated = false;

      ws.onopen = () => {
        if (!this.identity) return;
        networkManager.setSignalingState(true, false);
        // Step 1 of Challenge-Response: advertise Zirla ID & public keys (no token/cookie)
        this.sendFrame({
          type: "auth:hello",
          zirlaId: this.identity.zirlaId,
          ecdsaPublicKeyJwk: this.identity.keys.ecdsaPublicKeyJwk,
          ecdhPublicKeyJwk: this.identity.keys.ecdhPublicKeyJwk,
        });
      };

      ws.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        try {
          const frame = JSON.parse(event.data) as HybridServerFrame;
          void this.handleServerFrame(frame);
        } catch {
          // Ignore malformed JSON frames
        }
      };

      ws.onerror = () => {
        this.handlers.onError?.("Signaling WebSocket error");
      };

      ws.onclose = () => {
        this.authenticated = false;
        networkManager.setHeartbeatProbe(null);
        networkManager.setSignalingState(false, false);
        this.ws = null;
        if (this.shouldReconnect) {
          this.scheduleReconnect();
        }
      };
    } catch (err) {
      networkManager.setSignalingState(false, false);
      this.handlers.onError?.(
        err instanceof Error ? err.message : "Failed to open signaling socket"
      );
      if (this.shouldReconnect) {
        this.scheduleReconnect();
      }
    }
  }

  private async handleServerFrame(frame: HybridServerFrame): Promise<void> {
    switch (frame.type) {
      case "auth:challenge": {
        if (!this.identity) return;
        const challengePayload = `zirla-auth:${frame.nonce}:${this.identity.zirlaId}`;
        const signature = await signWithIdentity(
          this.identity.keys.ecdsaPrivateKeyJwk,
          challengePayload
        );
        this.sendFrame({
          type: "auth:verify",
          zirlaId: this.identity.zirlaId,
          nonce: frame.nonce,
          signature,
        });
        break;
      }

      case "auth:ok": {
        this.authenticated = true;
        this.reconnectAttempt = 0;
        networkManager.setSignalingState(true, true);
        networkManager.setHeartbeatProbe(() => this.sendPing());
        this.sendPing();
        this.handlers.onAuthenticated?.(frame.zirlaId);
        void this.flushOutbox();
        break;
      }

      case "auth:error": {
        this.authenticated = false;
        networkManager.setSignalingState(true, false);
        this.handlers.onError?.(frame.message);
        break;
      }

      case "pong": {
        const rtt = Math.max(1, Date.now() - frame.sentAt);
        networkManager.reportHeartbeat(rtt);
        break;
      }

      case "peer:status": {
        networkManager.setPeerSignalingPresence(frame.peerId, frame.online);
        this.handlers.onPeerStatus?.(frame.peerId, frame.online);
        break;
      }

      case "webrtc:offer": {
        this.handlers.onOffer?.(frame.from, frame.sdp);
        break;
      }

      case "webrtc:answer": {
        this.handlers.onAnswer?.(frame.from, frame.sdp);
        break;
      }

      case "webrtc:ice-candidate": {
        this.handlers.onIceCandidate?.(frame.from, frame.candidate);
        break;
      }

      case "relay:deliver": {
        try {
          await this.handlers.onRelayDeliver?.({
            relayId: frame.relayId,
            from: frame.from,
            messageId: frame.messageId,
            ciphertext: frame.ciphertext,
            iv: frame.iv,
            senderPubKey: frame.senderPubKey,
            signature: frame.signature,
            timestamp: frame.timestamp,
          });
          // Confirm receipt so the server immediately deletes the stored payload
          this.sendFrame({
            type: "relay:ack",
            relayId: frame.relayId,
            messageId: frame.messageId,
          });
        } catch {
          // Do not ack if local persistence/decryption handler threw
        }
        break;
      }

      case "relay:stored-ack": {
        await updateStoredMessageStatus(frame.messageId, "sent");
        break;
      }

      case "relay:delivered-ack": {
        await updateStoredMessageStatus(frame.messageId, "delivered");
        break;
      }

      case "error": {
        this.handlers.onError?.(frame.message);
        break;
      }
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer || !this.shouldReconnect) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, this.reconnectAttempt));
    const jitter = Math.floor(Math.random() * 400);
    const delayMs = exp + jitter;
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.shouldReconnect) {
        this.openSocket();
      }
    }, delayMs);
  }

  private attachOnlineListener() {
    if (this.onlineListener || typeof window === "undefined") return;
    this.onlineListener = () => {
      if (this.shouldReconnect && !this.isAuthenticated()) {
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
        this.reconnectAttempt = 0;
        this.openSocket();
      }
    };
    window.addEventListener("online", this.onlineListener);
  }

  private detachOnlineListener() {
    if (this.onlineListener && typeof window !== "undefined") {
      window.removeEventListener("online", this.onlineListener);
      this.onlineListener = null;
    }
  }

  private cleanupSocketOnly() {
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      try {
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
  }

  private sendFrame(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }
}
