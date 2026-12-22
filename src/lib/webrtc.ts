import { compressToBase64, decompressFromBase64 } from "lz-string";
import {
  compactEcdhPublicKey,
  computeFingerprint,
  decryptAesGcmBinary,
  decryptAesGcmPacket,
  deriveSharedAesKey,
  encryptAesGcmBinary,
  encryptAesGcmPacket,
  expandEcdhPublicKey,
} from "@/lib/crypto";
import { getRtcConfiguration, NetworkMode } from "@/lib/webrtc-config";
import type {
  DataChannelPacket,
  EncryptedPacketEnvelope,
  IdentityKeyRecord,
  SelfDestructTtl,
  UserProfile,
} from "@/types";

export interface CompactSignalPayload {
  v: 2;
  t: "offer" | "answer";
  s: string; // Host-only sanitized + Opus-tuned SDP
  f: string; // sender ECDH fingerprint
  n: string; // sender display name
  a: string; // sender avatarPresetId
  st: string; // sender status
  pv: number; // profileVersion
  k: { x: string; y: string }; // sender ECDH P-256 public key coordinates
}

const BINARY_CHUNK_SIZE = 16384; // 16KB binary file chunk
const BUFFERED_AMOUNT_LOW_THRESHOLD = 65536; // 64KB backpressure threshold
const PING_BYTE = 0x01;
const PONG_BYTE = 0x02;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Removes any non-host ICE candidates (srflx, relay, prflx) from an SDP string
 * so zero public IP or STUN/TURN metadata can ever be emitted or accepted.
 */
export function sanitizeHostOnlySdp(sdp: string): string {
  return sdp
    .split(/\r?\n/)
    .filter((line) => {
      if (!line.startsWith("a=candidate:")) return true;
      return /\btyp host\b/i.test(line);
    })
    .join("\r\n");
}

/**
 * Tunes SDP to prioritize Opus with low-bitrate, low-latency settings
 * (maxaveragebitrate=24000, usedtx=1) so silence uses near-zero CPU/bandwidth.
 */
export function tuneOpusSdp(sdp: string): string {
  const lines = sdp.split(/\r?\n/);
  let opusPt: string | null = null;

  for (const line of lines) {
    const match = line.match(/^a=rtpmap:(\d+)\s+opus\/48000/i);
    if (match) {
      opusPt = match[1];
      break;
    }
  }
  if (!opusPt) return sdp;

  const opusParams = ["maxaveragebitrate=24000", "usedtx=1", "useinbandfec=1", "ptime=20"];
  let fmtpUpdated = false;
  let fmtpInsertIdx = -1;

  const updatedLines = lines.map((line, idx) => {
    if (line.startsWith(`a=rtpmap:${opusPt} `)) {
      fmtpInsertIdx = idx;
    }
    if (line.startsWith(`a=fmtp:${opusPt} `)) {
      fmtpUpdated = true;
      let next = line;
      for (const param of opusParams) {
        const key = param.split("=")[0];
        const re = new RegExp(`${key}=[^;\\s]+`, "i");
        if (re.test(next)) {
          next = next.replace(re, param);
        } else {
          next = `${next};${param}`;
        }
      }
      return next;
    }
    if (line.startsWith("m=audio ")) {
      const parts = line.split(" ");
      if (parts.length > 3 && parts.includes(opusPt)) {
        const header = parts.slice(0, 3);
        const pts = parts.slice(3).filter((pt) => pt !== opusPt);
        return [...header, opusPt, ...pts].join(" ");
      }
    }
    return line;
  });

  if (!fmtpUpdated && fmtpInsertIdx !== -1) {
    updatedLines.splice(
      fmtpInsertIdx + 1,
      0,
      `a=fmtp:${opusPt} minptime=10;${opusParams.join(";")}`
    );
  }

  return updatedLines.join("\r\n");
}

export function encodeSignalPayload(payload: CompactSignalPayload): string {
  return `ZL2:${compressToBase64(JSON.stringify(payload))}`;
}

export function decodeSignalPayload(raw: string): CompactSignalPayload | null {
  try {
    const trimmed = raw.trim();
    const body =
      trimmed.startsWith("ZL2:") ||
      trimmed.startsWith("AL2:") ||
      trimmed.startsWith("AL1:")
        ? trimmed.slice(4)
        : trimmed;
    const json = decompressFromBase64(body);
    if (!json) return null;
    const parsed = JSON.parse(json) as CompactSignalPayload;
    if (
      parsed &&
      parsed.v === 2 &&
      (parsed.t === "offer" || parsed.t === "answer") &&
      typeof parsed.s === "string" &&
      typeof parsed.f === "string" &&
      parsed.k &&
      typeof parsed.k.x === "string" &&
      typeof parsed.k.y === "string"
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export interface PeerConnectionCallbacks {
  onPeerIdentified: (
    sessionId: string,
    info: {
      fingerprint: string;
      name: string;
      status: string;
      avatarBase64?: string;
      avatarPresetId: string;
      version: number;
      publicKeyJwk?: JsonWebKey;
      ecdhPublicKeyJwk?: JsonWebKey;
    }
  ) => void;
  onPacket: (peerId: string, packet: DataChannelPacket) => void;
  onConnectionStateChange: (
    peerId: string,
    connected: boolean,
    iceState: RTCIceConnectionState
  ) => void;
  onLatencyUpdate: (peerId: string, latencyMs: number) => void;
  onRemoteStream: (peerId: string, stream: MediaStream) => void;
  onIceCandidate?: (peerId: string, candidate: RTCIceCandidateInit) => void;
  onFileProgress: (
    peerId: string,
    fileId: string,
    progress: number,
    direction: "send" | "receive",
    fileName?: string
  ) => void;
  onFileReceived: (
    peerId: string,
    file: {
      fileId: string;
      name: string;
      size: number;
      mime: string;
      blob: Blob;
      timestamp: number;
      ttlSeconds?: SelfDestructTtl;
      playOnce?: boolean;
      durationMs?: number;
    }
  ) => void;
}

interface IncomingFileBuffer {
  fileId: string;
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

interface PeerSession {
  id: string;
  peerId: string;
  mode: NetworkMode;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  aesKey: CryptoKey | null;
  pendingIceCandidates: RTCIceCandidateInit[];
  sendQueue: Promise<void>;
  audioSender: RTCRtpSender | null;
  pingTimer: ReturnType<typeof setInterval> | null;
  lastPingSentAt: number;
  lastPongAt: number;
  incomingFiles: Map<string, IncomingFileBuffer>;
  remoteStream: MediaStream;
}

async function waitForIceGatheringComplete(
  pc: RTCPeerConnection,
  timeoutMs = 2200
): Promise<void> {
  if (pc.iceGatheringState === "complete") return;

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      pc.removeEventListener("icegatheringstatechange", onStateChange);
      clearTimeout(timer);
      resolve();
    };
    const onStateChange = () => {
      if (pc.iceGatheringState === "complete") {
        finish();
      }
    };
    const timer = setTimeout(finish, timeoutMs);
    pc.addEventListener("icegatheringstatechange", onStateChange);
  });
}

async function waitForBufferedAmountLow(dc: RTCDataChannel): Promise<void> {
  if (dc.readyState !== "open" || dc.bufferedAmount <= BUFFERED_AMOUNT_LOW_THRESHOLD) {
    return;
  }

  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      dc.removeEventListener("bufferedamountlow", finish);
      dc.removeEventListener("close", finish);
      clearTimeout(guardTimer);
      resolve();
    };
    dc.addEventListener("bufferedamountlow", finish);
    dc.addEventListener("close", finish);
    const guardTimer = setTimeout(finish, 4000);
  });
}

function packBinaryChunkPayload(
  fileId: string,
  index: number,
  chunkBytes: Uint8Array
): Uint8Array {
  const fileIdBytes = textEncoder.encode(fileId);
  const out = new Uint8Array(2 + fileIdBytes.byteLength + 4 + chunkBytes.byteLength);
  const view = new DataView(out.buffer);
  view.setUint16(0, fileIdBytes.byteLength, false);
  out.set(fileIdBytes, 2);
  view.setUint32(2 + fileIdBytes.byteLength, index, false);
  out.set(chunkBytes, 2 + fileIdBytes.byteLength + 4);
  return out;
}

function unpackBinaryChunkPayload(plain: Uint8Array): {
  fileId: string;
  index: number;
  data: Uint8Array<ArrayBuffer>;
} | null {
  if (plain.byteLength < 6) return null;
  const view = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
  const fileIdLen = view.getUint16(0, false);
  if (plain.byteLength < 2 + fileIdLen + 4) return null;
  const fileId = textDecoder.decode(plain.subarray(2, 2 + fileIdLen));
  const index = view.getUint32(2 + fileIdLen, false);
  const slice = plain.subarray(2 + fileIdLen + 4);
  const data = new Uint8Array(slice.byteLength);
  data.set(slice);
  return { fileId, index, data };
}

export class LocalP2PManager {
  private sessions = new Map<string, PeerSession>();
  private localProfile: UserProfile | null = null;
  private localIdentity: IdentityKeyRecord | null = null;
  private forceTurnRelay = false;
  private callbacks: PeerConnectionCallbacks;
  private localMicStream: MediaStream | null = null;
  private visibilityListener: (() => void) | null = null;

  constructor(callbacks: PeerConnectionCallbacks) {
    this.callbacks = callbacks;
    if (typeof document !== "undefined") {
      this.visibilityListener = () => {
        for (const session of this.sessions.values()) {
          if (session.dc && session.dc.readyState === "open") {
            this.restartHeartbeatTimer(session);
          }
        }
      };
      document.addEventListener("visibilitychange", this.visibilityListener);
    }
  }

  public setLocalContext(profile: UserProfile, identity: IdentityKeyRecord) {
    this.localProfile = profile;
    this.localIdentity = identity;
  }

  public setLocalProfile(profile: UserProfile) {
    this.localProfile = profile;
  }

  public broadcastProfileUpdate(profile: UserProfile) {
    this.localProfile = profile;
    const packet: DataChannelPacket = {
      type: "PROFILE_UPDATE",
      fingerprint: profile.fingerprint,
      name: profile.name,
      status: profile.status,
      avatarBase64: profile.avatarBase64,
      avatarPresetId: profile.avatarPresetId,
      version: profile.profileVersion,
    };

    for (const session of this.sessions.values()) {
      this.enqueueEncryptedPacket(session, packet);
    }
  }

  public isPeerConnected(peerId: string): boolean {
    const session = this.findSessionByPeerId(peerId);
    return Boolean(
      session &&
        session.dc &&
        session.dc.readyState === "open" &&
        session.aesKey !== null
    );
  }

  public getConnectedPeerIds(): string[] {
    const ids: string[] = [];
    for (const session of this.sessions.values()) {
      if (session.dc && session.dc.readyState === "open" && session.aesKey) {
        ids.push(session.peerId);
      }
    }
    return ids;
  }

  public async createOffer(
    profile: UserProfile,
    identity: IdentityKeyRecord
  ): Promise<{
    sessionId: string;
    encodedOffer: string;
  }> {
    this.localProfile = profile;
    this.localIdentity = identity;
    const sessionId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const session = this.createSession(sessionId, sessionId);

    const transceiver = session.pc.addTransceiver("audio", {
      direction: "sendrecv",
    });
    session.audioSender = transceiver.sender;

    const dc = session.pc.createDataChannel("zirla-e2ee-data", {
      ordered: true,
    });
    this.attachDataChannel(session, dc);

    const offer = await session.pc.createOffer();
    const tunedOfferSdp = tuneOpusSdp(offer.sdp ?? "");
    await session.pc.setLocalDescription({ type: "offer", sdp: tunedOfferSdp });
    await waitForIceGatheringComplete(session.pc);

    const localDesc = session.pc.localDescription;
    if (!localDesc) {
      throw new Error("Failed to generate local SDP offer");
    }

    const hostOnlySdp = tuneOpusSdp(sanitizeHostOnlySdp(localDesc.sdp));

    const payload: CompactSignalPayload = {
      v: 2,
      t: "offer",
      s: hostOnlySdp,
      f: profile.fingerprint,
      n: profile.name,
      a: profile.avatarPresetId,
      st: profile.status,
      pv: profile.profileVersion,
      k: compactEcdhPublicKey(identity.ecdhPublicKeyJwk),
    };

    return {
      sessionId,
      encodedOffer: encodeSignalPayload(payload),
    };
  }

  public async acceptOfferAndCreateAnswer(
    encodedOffer: string,
    profile: UserProfile,
    identity: IdentityKeyRecord
  ): Promise<{
    peerId: string;
    encodedAnswer: string;
    remoteMeta: CompactSignalPayload;
  }> {
    this.localProfile = profile;
    this.localIdentity = identity;

    const decoded = decodeSignalPayload(encodedOffer);
    if (!decoded || decoded.t !== "offer") {
      throw new Error("Invalid Zirla offer code");
    }

    const remoteEcdhJwk = expandEcdhPublicKey(decoded.k);
    const verifiedFp = await computeFingerprint(remoteEcdhJwk);
    if (verifiedFp !== decoded.f) {
      throw new Error("QR cryptographic fingerprint verification failed (possible tampering)");
    }

    const sharedAesKey = await deriveSharedAesKey(
      identity.ecdhPrivateKeyJwk,
      remoteEcdhJwk
    );

    const peerId = decoded.f;
    this.closePeer(peerId);

    const session = this.createSession(peerId, peerId);
    session.aesKey = sharedAesKey;

    this.callbacks.onPeerIdentified(peerId, {
      fingerprint: decoded.f,
      name: decoded.n,
      status: decoded.st,
      avatarPresetId: decoded.a,
      version: decoded.pv,
      ecdhPublicKeyJwk: remoteEcdhJwk,
    });

    await session.pc.setRemoteDescription({
      type: "offer",
      sdp: tuneOpusSdp(sanitizeHostOnlySdp(decoded.s)),
    });

    const transceivers = session.pc.getTransceivers();
    const audioTransceiver = transceivers.find(
      (t) => t.receiver.track.kind === "audio"
    );
    if (audioTransceiver) {
      audioTransceiver.direction = "sendrecv";
      session.audioSender = audioTransceiver.sender;
    }

    const answer = await session.pc.createAnswer();
    const tunedAnswerSdp = tuneOpusSdp(answer.sdp ?? "");
    await session.pc.setLocalDescription({ type: "answer", sdp: tunedAnswerSdp });
    await waitForIceGatheringComplete(session.pc);

    const localDesc = session.pc.localDescription;
    if (!localDesc) {
      throw new Error("Failed to generate local SDP answer");
    }

    const payload: CompactSignalPayload = {
      v: 2,
      t: "answer",
      s: tuneOpusSdp(sanitizeHostOnlySdp(localDesc.sdp)),
      f: profile.fingerprint,
      n: profile.name,
      a: profile.avatarPresetId,
      st: profile.status,
      pv: profile.profileVersion,
      k: compactEcdhPublicKey(identity.ecdhPublicKeyJwk),
    };

    return {
      peerId,
      encodedAnswer: encodeSignalPayload(payload),
      remoteMeta: decoded,
    };
  }

  public async completeOfferWithAnswer(
    sessionId: string,
    encodedAnswer: string
  ): Promise<{ peerId: string; remoteMeta: CompactSignalPayload }> {
    if (!this.localIdentity) {
      throw new Error("Local cryptographic identity not initialized");
    }

    const decoded = decodeSignalPayload(encodedAnswer);
    if (!decoded || decoded.t !== "answer") {
      throw new Error("Invalid Zirla answer code");
    }

    const remoteEcdhJwk = expandEcdhPublicKey(decoded.k);
    const verifiedFp = await computeFingerprint(remoteEcdhJwk);
    if (verifiedFp !== decoded.f) {
      throw new Error("Answer QR fingerprint mismatch (MITM protection triggered)");
    }

    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error("Pairing session expired. Please generate a new Offer QR.");
    }

    session.aesKey = await deriveSharedAesKey(
      this.localIdentity.ecdhPrivateKeyJwk,
      remoteEcdhJwk
    );

    const oldId = session.peerId;
    session.peerId = decoded.f;
    this.sessions.delete(oldId);
    this.sessions.set(decoded.f, session);

    this.callbacks.onPeerIdentified(decoded.f, {
      fingerprint: decoded.f,
      name: decoded.n,
      status: decoded.st,
      avatarPresetId: decoded.a,
      version: decoded.pv,
      ecdhPublicKeyJwk: remoteEcdhJwk,
    });

    await session.pc.setRemoteDescription({
      type: "answer",
      sdp: tuneOpusSdp(sanitizeHostOnlySdp(decoded.s)),
    });

    return {
      peerId: decoded.f,
      remoteMeta: decoded,
    };
  }

  public sendPacket(peerId: string, packet: DataChannelPacket): boolean {
    const session = this.findSessionByPeerId(peerId);
    if (!session || !session.dc || session.dc.readyState !== "open" || !session.aesKey) {
      return false;
    }
    this.enqueueEncryptedPacket(session, packet);
    return true;
  }

  /**
   * Backpressure-controlled 16KB binary AES-GCM file transfer without Base64 overhead.
   */
  public async sendFile(
    peerId: string,
    file: File,
    fileId: string,
    ttlSeconds?: SelfDestructTtl,
    meta?: { playOnce?: boolean; durationMs?: number }
  ): Promise<void> {
    const session = this.findSessionByPeerId(peerId);
    if (!session || !session.dc || session.dc.readyState !== "open" || !session.aesKey) {
      throw new Error("Peer is not connected over encrypted local P2P");
    }

    const dc = session.dc;
    const aesKey = session.aesKey;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const totalChunks = Math.max(1, Math.ceil(bytes.byteLength / BINARY_CHUNK_SIZE));
    const timestamp = Date.now();

    this.enqueueEncryptedPacket(session, {
      type: "FILE_META",
      fileId,
      name: file.name,
      size: file.size,
      mime: file.type || "application/octet-stream",
      totalChunks,
      timestamp,
      ttlSeconds,
      playOnce: meta?.playOnce,
      durationMs: meta?.durationMs,
    });

    // Wait for FILE_META to flush before streaming binary chunks
    await session.sendQueue;

    for (let i = 0; i < totalChunks; i++) {
      if (dc.readyState !== "open") {
        throw new Error("DataChannel closed during file transfer");
      }
      if (dc.bufferedAmount > BUFFERED_AMOUNT_LOW_THRESHOLD) {
        await waitForBufferedAmountLow(dc);
      }
      const start = i * BINARY_CHUNK_SIZE;
      const end = Math.min(bytes.byteLength, start + BINARY_CHUNK_SIZE);
      const chunkSlice = bytes.subarray(start, end);
      const packed = packBinaryChunkPayload(fileId, i, chunkSlice);
      const encryptedFrame = await encryptAesGcmBinary(aesKey, packed);

      if (dc.readyState !== "open") {
        throw new Error("DataChannel closed during file transfer");
      }
      dc.send(encryptedFrame);

      const progress = Math.round(((i + 1) / totalChunks) * 100);
      this.callbacks.onFileProgress(peerId, fileId, progress, "send", file.name);
    }

    this.enqueueEncryptedPacket(session, {
      type: "FILE_COMPLETE",
      fileId,
    });
  }

  public async startAudioTransmit(peerId: string): Promise<boolean> {
    const session = this.findSessionByPeerId(peerId);
    if (!session) return false;

    if (!this.localMicStream) {
      this.localMicStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });
    }

    const audioTrack = this.localMicStream.getAudioTracks()[0];
    if (!audioTrack) return false;
    audioTrack.enabled = true;

    if (session.audioSender) {
      await session.audioSender.replaceTrack(audioTrack);
    } else {
      session.audioSender = session.pc.addTrack(audioTrack, this.localMicStream);
    }

    // Apply low-bitrate Opus cap via RTCRtpSender parameters when supported
    try {
      const params = session.audioSender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = 24000;
      await session.audioSender.setParameters(params);
    } catch {
      // Some browsers enforce bitrate via SDP fmtp only
    }

    return true;
  }

  public setMicMuted(muted: boolean) {
    if (!this.localMicStream) return;
    for (const track of this.localMicStream.getAudioTracks()) {
      track.enabled = !muted;
    }
  }

  public async stopAudioTransmit(peerId: string): Promise<void> {
    const session = this.findSessionByPeerId(peerId);
    if (session?.audioSender) {
      try {
        await session.audioSender.replaceTrack(null);
      } catch {
        // Ignore if peer connection closed
      }
    }
    if (this.localMicStream) {
      for (const track of this.localMicStream.getTracks()) {
        track.stop();
      }
      this.localMicStream = null;
    }
  }

  /**
   * Multi-channel Group Walkie-Talkie: broadcasts local microphone track
   * to all connected group members simultaneously.
   */
  public async startGroupAudioTransmit(peerIds: string[]): Promise<boolean> {
    const activeSessions = peerIds
      .map((id) => this.findSessionByPeerId(id))
      .filter((s): s is PeerSession => Boolean(s));

    if (activeSessions.length === 0) return false;

    if (!this.localMicStream) {
      this.localMicStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });
    }

    const audioTrack = this.localMicStream.getAudioTracks()[0];
    if (!audioTrack) return false;
    audioTrack.enabled = true;

    await Promise.all(
      activeSessions.map(async (session) => {
        if (session.audioSender) {
          await session.audioSender.replaceTrack(audioTrack);
        } else {
          session.audioSender = session.pc.addTrack(audioTrack, this.localMicStream!);
        }
        try {
          const params = session.audioSender.getParameters();
          if (!params.encodings || params.encodings.length === 0) {
            params.encodings = [{}];
          }
          params.encodings[0].maxBitrate = 24000;
          await session.audioSender.setParameters(params);
        } catch {
          // Ignore if browser sets bitrate via SDP only
        }
      })
    );

    return true;
  }

  public async stopGroupAudioTransmit(peerIds: string[]): Promise<void> {
    await Promise.all(
      peerIds.map(async (id) => {
        const session = this.findSessionByPeerId(id);
        if (session?.audioSender) {
          try {
            await session.audioSender.replaceTrack(null);
          } catch {
            // Ignore closed sender
          }
        }
      })
    );
    if (this.localMicStream) {
      for (const track of this.localMicStream.getTracks()) {
        track.stop();
      }
      this.localMicStream = null;
    }
  }

  /**
   * Host-Relay Audio Forwarding: forwards an incoming member's audio track
   * to all other connected group members in real time.
   */
  public async relayRemoteAudioTrack(
    sourcePeerId: string,
    targetPeerIds: string[]
  ): Promise<void> {
    const sourceSession = this.findSessionByPeerId(sourcePeerId);
    const remoteTrack = sourceSession?.remoteStream.getAudioTracks()[0];
    if (!remoteTrack) return;

    await Promise.all(
      targetPeerIds
        .filter((id) => id !== sourcePeerId)
        .map(async (targetId) => {
          const targetSession = this.findSessionByPeerId(targetId);
          if (!targetSession) return;
          if (targetSession.audioSender) {
            try {
              await targetSession.audioSender.replaceTrack(remoteTrack);
            } catch {
              // Ignore closed channel
            }
          }
        })
    );
  }

  public async stopRelayAudioTrack(targetPeerIds: string[]): Promise<void> {
    await Promise.all(
      targetPeerIds.map(async (targetId) => {
        const targetSession = this.findSessionByPeerId(targetId);
        if (targetSession?.audioSender) {
          try {
            await targetSession.audioSender.replaceTrack(null);
          } catch {
            // Ignore
          }
        }
      })
    );
  }

  public closePeer(peerId: string) {
    const session = this.findSessionByPeerId(peerId);
    if (!session) return;
    if (session.pingTimer) {
      clearInterval(session.pingTimer);
      session.pingTimer = null;
    }
    try {
      session.dc?.close();
      session.pc.close();
    } catch {
      // Ignore cleanup errors
    }
    this.sessions.delete(session.id);
    this.sessions.delete(session.peerId);
  }

  public destroy() {
    if (this.visibilityListener && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.visibilityListener);
      this.visibilityListener = null;
    }
    for (const key of Array.from(this.sessions.keys())) {
      this.closePeer(key);
    }
    if (this.localMicStream) {
      for (const track of this.localMicStream.getTracks()) {
        track.stop();
      }
      this.localMicStream = null;
    }
  }

  private findSessionByPeerId(peerId: string): PeerSession | undefined {
    const direct = this.sessions.get(peerId);
    if (direct) return direct;
    for (const s of this.sessions.values()) {
      if (s.peerId === peerId) return s;
    }
    return undefined;
  }

  /**
   * Starts an ONLINE_P2P WebRTC offer via the Hybrid signaling server (STUN/TURN enabled).
   */
  public async createOnlineOffer(
    peerId: string,
    remoteEcdhPublicKeyJwk?: JsonWebKey
  ): Promise<RTCSessionDescriptionInit> {
    this.closePeer(peerId);
    const session = this.createSession(peerId, peerId, NetworkMode.ONLINE_P2P);

    if (
      remoteEcdhPublicKeyJwk?.x &&
      remoteEcdhPublicKeyJwk?.y &&
      this.localIdentity
    ) {
      session.aesKey = await deriveSharedAesKey(
        this.localIdentity.ecdhPrivateKeyJwk,
        remoteEcdhPublicKeyJwk
      );
    }

    const transceiver = session.pc.addTransceiver("audio", {
      direction: "sendrecv",
    });
    session.audioSender = transceiver.sender;

    const dc = session.pc.createDataChannel("zirla-e2ee-data", {
      ordered: true,
    });
    this.attachDataChannel(session, dc);

    const offer = await session.pc.createOffer();
    const tunedOfferSdp = tuneOpusSdp(offer.sdp ?? "");
    const localOffer: RTCSessionDescriptionInit = {
      type: "offer",
      sdp: tunedOfferSdp,
    };
    await session.pc.setLocalDescription(localOffer);
    return localOffer;
  }

  /**
   * Handles an incoming ONLINE_P2P WebRTC offer from the Hybrid signaling server
   * and returns the Opus-tuned SDP answer.
   */
  public async handleOnlineOffer(
    peerId: string,
    sdp: RTCSessionDescriptionInit,
    remoteEcdhPublicKeyJwk?: JsonWebKey
  ): Promise<RTCSessionDescriptionInit> {
    this.closePeer(peerId);
    const session = this.createSession(peerId, peerId, NetworkMode.ONLINE_P2P);

    if (
      remoteEcdhPublicKeyJwk?.x &&
      remoteEcdhPublicKeyJwk?.y &&
      this.localIdentity
    ) {
      session.aesKey = await deriveSharedAesKey(
        this.localIdentity.ecdhPrivateKeyJwk,
        remoteEcdhPublicKeyJwk
      );
    }

    await session.pc.setRemoteDescription(sdp);
    await this.flushPendingIceCandidates(session);

    const answer = await session.pc.createAnswer();
    const tunedAnswerSdp = tuneOpusSdp(answer.sdp ?? "");
    const localAnswer: RTCSessionDescriptionInit = {
      type: "answer",
      sdp: tunedAnswerSdp,
    };
    await session.pc.setLocalDescription(localAnswer);
    return localAnswer;
  }

  /**
   * Applies an incoming ONLINE_P2P WebRTC answer for a pending offer.
   */
  public async handleOnlineAnswer(
    peerId: string,
    sdp: RTCSessionDescriptionInit
  ): Promise<void> {
    const session = this.findSessionByPeerId(peerId);
    if (!session || session.mode === NetworkMode.OFFLINE_LOCAL) return;
    if (session.pc.signalingState !== "have-local-offer") return;
    await session.pc.setRemoteDescription(sdp);
    await this.flushPendingIceCandidates(session);
  }

  /**
   * Adds (or queues until remote description is set) a trickle ICE candidate
   * received via the Hybrid signaling server.
   */
  public async addOnlineIceCandidate(
    peerId: string,
    candidate: RTCIceCandidateInit
  ): Promise<void> {
    const session = this.findSessionByPeerId(peerId);
    if (!session || session.mode === NetworkMode.OFFLINE_LOCAL) return;
    if (!session.pc.remoteDescription) {
      session.pendingIceCandidates.push(candidate);
      return;
    }
    try {
      await session.pc.addIceCandidate(candidate);
    } catch {
      // Ignore benign stale/duplicate candidates during ICE restart
    }
  }

  private async flushPendingIceCandidates(session: PeerSession): Promise<void> {
    if (session.pendingIceCandidates.length === 0) return;
    const queued = session.pendingIceCandidates.splice(0);
    for (const candidate of queued) {
      try {
        await session.pc.addIceCandidate(candidate);
      } catch {
        // Ignore stale candidate
      }
    }
  }

  public setForceTurnRelay(enabled: boolean) {
    this.forceTurnRelay = enabled;
  }

  private createSession(
    id: string,
    peerId: string,
    mode: NetworkMode = NetworkMode.OFFLINE_LOCAL
  ): PeerSession {
    const pc = new RTCPeerConnection(
      getRtcConfiguration(mode, { forceTurnRelay: this.forceTurnRelay })
    );

    const remoteStream = new MediaStream();

    const session: PeerSession = {
      id,
      peerId,
      mode,
      pc,
      dc: null,
      aesKey: null,
      pendingIceCandidates: [],
      sendQueue: Promise.resolve(),
      audioSender: null,
      pingTimer: null,
      lastPingSentAt: 0,
      lastPongAt: Date.now(),
      incomingFiles: new Map(),
      remoteStream,
    };

    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      if (mode === NetworkMode.OFFLINE_LOCAL) {
        // Strict host-only isolation in offline local LAN/Hotspot mode
        if (event.candidate.type !== "host") {
          return;
        }
        return;
      }
      this.callbacks.onIceCandidate?.(session.peerId, event.candidate.toJSON());
    };

    pc.ondatachannel = (event) => {
      this.attachDataChannel(session, event.channel);
    };

    pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        event.streams[0].getTracks().forEach((track) => {
          if (!session.remoteStream.getTracks().includes(track)) {
            session.remoteStream.addTrack(track);
          }
        });
      } else if (event.track) {
        if (!session.remoteStream.getTracks().includes(event.track)) {
          session.remoteStream.addTrack(event.track);
        }
      }
      this.callbacks.onRemoteStream(session.peerId, session.remoteStream);
    };

    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      const connected =
        (state === "connected" || state === "completed") &&
        session.dc?.readyState === "open";
      this.callbacks.onConnectionStateChange(session.peerId, connected, state);

      if (state === "disconnected") {
        try {
          pc.restartIce();
        } catch {
          // Ignore if unsupported
        }
      } else if (state === "failed" || state === "closed") {
        if (session.pingTimer) {
          clearInterval(session.pingTimer);
          session.pingTimer = null;
        }
      }
    };

    this.sessions.set(id, session);
    return session;
  }

  private sendOneBytePing(session: PeerSession) {
    if (!session.dc || session.dc.readyState !== "open") return;
    try {
      session.lastPingSentAt = performance.now();
      session.dc.send(new Uint8Array([PING_BYTE]));
    } catch {
      // Ignore send errors
    }
  }

  private restartHeartbeatTimer(session: PeerSession) {
    if (session.pingTimer) {
      clearInterval(session.pingTimer);
      session.pingTimer = null;
    }
    const isHidden =
      typeof document !== "undefined" && document.visibilityState === "hidden";
    const intervalMs = isHidden ? 15000 : 5000;

    session.pingTimer = setInterval(() => {
      if (!session.dc || session.dc.readyState !== "open") return;
      const hiddenNow =
        typeof document !== "undefined" && document.visibilityState === "hidden";
      if (!hiddenNow && Date.now() - session.lastPongAt > 13000) {
        try {
          session.pc.restartIce();
        } catch {
          // Ignore restartIce errors
        }
      }
      this.sendOneBytePing(session);
    }, intervalMs);
  }

  private attachDataChannel(session: PeerSession, dc: RTCDataChannel) {
    dc.binaryType = "arraybuffer";
    dc.bufferedAmountLowThreshold = BUFFERED_AMOUNT_LOW_THRESHOLD;
    session.dc = dc;

    dc.onopen = () => {
      session.lastPongAt = Date.now();
      this.callbacks.onConnectionStateChange(
        session.peerId,
        true,
        session.pc.iceConnectionState
      );

      if (this.localProfile) {
        this.enqueueEncryptedPacket(session, {
          type: "PROFILE_HELLO",
          fingerprint: this.localProfile.fingerprint,
          name: this.localProfile.name,
          status: this.localProfile.status,
          avatarBase64: this.localProfile.avatarBase64,
          avatarPresetId: this.localProfile.avatarPresetId,
          version: this.localProfile.profileVersion,
          publicKeyJwk: this.localProfile.publicKeyJwk,
          ecdhPublicKeyJwk: this.localProfile.ecdhPublicKeyJwk,
        });
      }

      this.sendOneBytePing(session);
      this.restartHeartbeatTimer(session);
    };

    dc.onclose = () => {
      if (session.pingTimer) {
        clearInterval(session.pingTimer);
        session.pingTimer = null;
      }
      this.callbacks.onConnectionStateChange(
        session.peerId,
        false,
        session.pc.iceConnectionState
      );
    };

    dc.onmessage = async (event) => {
      if (!session.aesKey) return;

      // Handle binary frames: 1-byte heartbeat OR AES-GCM encrypted 16KB file chunk
      if (event.data instanceof ArrayBuffer) {
        const bytes = new Uint8Array(event.data);
        if (bytes.byteLength === 1) {
          if (bytes[0] === PING_BYTE) {
            try {
              dc.send(new Uint8Array([PONG_BYTE]));
            } catch {
              // Ignore
            }
          } else if (bytes[0] === PONG_BYTE) {
            session.lastPongAt = Date.now();
            if (session.lastPingSentAt > 0) {
              const halfRtt = Math.max(
                1,
                Math.round((performance.now() - session.lastPingSentAt) / 2)
              );
              this.callbacks.onLatencyUpdate(session.peerId, halfRtt);
            }
          }
          return;
        }

        try {
          const decrypted = await decryptAesGcmBinary(session.aesKey, event.data);
          if (!decrypted) return;
          const chunk = unpackBinaryChunkPayload(decrypted);
          if (!chunk) return;
          const buf = session.incomingFiles.get(chunk.fileId);
          if (!buf) return;
          buf.chunks[chunk.index] = chunk.data;
          buf.receivedCount += 1;
          const progress = Math.min(
            99,
            Math.round((buf.receivedCount / buf.totalChunks) * 100)
          );
          this.callbacks.onFileProgress(
            session.peerId,
            chunk.fileId,
            progress,
            "receive",
            buf.name
          );
        } catch {
          // Drop tampered binary frame
        }
        return;
      }

      if (typeof event.data !== "string") return;
      try {
        const envelope = JSON.parse(event.data) as EncryptedPacketEnvelope;
        if (
          !envelope ||
          envelope.v !== 1 ||
          envelope.enc !== "AES-GCM" ||
          typeof envelope.iv !== "string" ||
          typeof envelope.ct !== "string"
        ) {
          return;
        }
        const plaintext = await decryptAesGcmPacket(session.aesKey, envelope);
        const packet = JSON.parse(plaintext) as DataChannelPacket;
        this.handleIncomingPacket(session, packet);
      } catch {
        // Drop packets that fail AES-GCM authentication tag verification
      }
    };
  }

  private handleIncomingPacket(session: PeerSession, packet: DataChannelPacket) {
    switch (packet.type) {
      case "PING": {
        this.enqueueEncryptedPacket(session, { type: "PONG", sentAt: packet.sentAt });
        break;
      }
      case "PONG": {
        session.lastPongAt = Date.now();
        const rtt = Math.max(1, Date.now() - packet.sentAt);
        this.callbacks.onLatencyUpdate(session.peerId, Math.round(rtt / 2));
        break;
      }
      case "PROFILE_HELLO":
      case "PROFILE_UPDATE": {
        const prevId = session.peerId;
        if (packet.fingerprint && prevId !== packet.fingerprint) {
          session.peerId = packet.fingerprint;
          this.sessions.delete(prevId);
          this.sessions.set(packet.fingerprint, session);
        }
        this.callbacks.onPeerIdentified(session.peerId, {
          fingerprint: packet.fingerprint,
          name: packet.name,
          status: packet.status,
          avatarBase64: packet.avatarBase64,
          avatarPresetId: packet.avatarPresetId,
          version: packet.version,
          publicKeyJwk:
            packet.type === "PROFILE_HELLO" ? packet.publicKeyJwk : undefined,
          ecdhPublicKeyJwk:
            packet.type === "PROFILE_HELLO" ? packet.ecdhPublicKeyJwk : undefined,
        });
        break;
      }
      case "FILE_META": {
        session.incomingFiles.set(packet.fileId, {
          fileId: packet.fileId,
          name: packet.name,
          size: packet.size,
          mime: packet.mime,
          totalChunks: packet.totalChunks,
          timestamp: packet.timestamp,
          ttlSeconds: packet.ttlSeconds,
          playOnce: packet.playOnce,
          durationMs: packet.durationMs,
          chunks: new Array<Uint8Array<ArrayBuffer> | null>(packet.totalChunks).fill(
            null
          ),
          receivedCount: 0,
        });
        this.callbacks.onFileProgress(
          session.peerId,
          packet.fileId,
          0,
          "receive",
          packet.name
        );
        break;
      }
      case "FILE_COMPLETE": {
        const buf = session.incomingFiles.get(packet.fileId);
        if (!buf) return;
        const validChunks = buf.chunks.filter(
          (c): c is Uint8Array<ArrayBuffer> => c !== null
        );
        const blob = new Blob(validChunks, { type: buf.mime });
        session.incomingFiles.delete(packet.fileId);
        this.callbacks.onFileProgress(
          session.peerId,
          packet.fileId,
          100,
          "receive",
          buf.name
        );
        this.callbacks.onFileReceived(session.peerId, {
          fileId: buf.fileId,
          name: buf.name,
          size: buf.size,
          mime: buf.mime,
          blob,
          timestamp: buf.timestamp,
          ttlSeconds: buf.ttlSeconds,
          playOnce: buf.playOnce,
          durationMs: buf.durationMs,
        });
        break;
      }
      default: {
        this.callbacks.onPacket(session.peerId, packet);
      }
    }
  }

  private enqueueEncryptedPacket(session: PeerSession, packet: DataChannelPacket) {
    session.sendQueue = session.sendQueue.then(async () => {
      if (!session.dc || session.dc.readyState !== "open" || !session.aesKey) {
        return;
      }
      try {
        const envelope = await encryptAesGcmPacket(
          session.aesKey,
          JSON.stringify(packet)
        );
        session.dc.send(JSON.stringify(envelope));
      } catch {
        // Ignore send errors if channel closed mid-flight
      }
    });
  }
}
