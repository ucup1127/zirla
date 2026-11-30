import type { EncryptedPacketEnvelope, IdentityKeyRecord } from "@/types";

const HEX_CHARS = "0123456789ABCDEF";
const BINARY_MAGIC_AES_GCM = 0xf1;

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += HEX_CHARS[(bytes[i] >> 4) & 0xf] + HEX_CHARS[bytes[i] & 0xf];
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Derives a short human-readable cryptographic fingerprint like "#8F2A-91C4"
 * from the SHA-256 hash of the exported ECDH P-256 public key.
 */
export async function computeFingerprint(publicKeyJwk: JsonWebKey): Promise<string> {
  const canonical = JSON.stringify({
    crv: publicKeyJwk.crv,
    kty: publicKeyJwk.kty,
    x: publicKeyJwk.x,
    y: publicKeyJwk.y,
  });
  const encoded = new TextEncoder().encode(canonical);

  if (typeof crypto !== "undefined" && crypto.subtle) {
    const hashBuffer = await crypto.subtle.digest("SHA-256", encoded);
    const hex = bytesToHex(new Uint8Array(hashBuffer));
    return `#${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
  }

  let h = 0x811c9dc5;
  for (let i = 0; i < encoded.length; i++) {
    h ^= encoded[i];
    h = Math.imul(h, 0x01000193);
  }
  const hex = (h >>> 0).toString(16).toUpperCase().padStart(8, "0");
  return `#${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

/**
 * Generates persistent ECDH P-256 (for shared AES-256 session keys & fingerprint)
 * and ECDSA P-256 local identity keypairs using Web Crypto API.
 */
export async function generateIdentityKeys(): Promise<IdentityKeyRecord> {
  const now = Date.now();

  if (typeof crypto !== "undefined" && crypto.subtle) {
    const [ecdsaPair, ecdhPair] = await Promise.all([
      crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" },
        true,
        ["sign", "verify"]
      ),
      crypto.subtle.generateKey(
        { name: "ECDH", namedCurve: "P-256" },
        true,
        ["deriveKey", "deriveBits"]
      ),
    ]);

    const [
      ecdsaPublicKeyJwk,
      ecdsaPrivateKeyJwk,
      ecdhPublicKeyJwk,
      ecdhPrivateKeyJwk,
    ] = await Promise.all([
      crypto.subtle.exportKey("jwk", ecdsaPair.publicKey),
      crypto.subtle.exportKey("jwk", ecdsaPair.privateKey),
      crypto.subtle.exportKey("jwk", ecdhPair.publicKey),
      crypto.subtle.exportKey("jwk", ecdhPair.privateKey),
    ]);

    const fingerprint = await computeFingerprint(ecdhPublicKeyJwk);

    return {
      id: "primary-identity",
      fingerprint,
      ecdsaPublicKeyJwk,
      ecdsaPrivateKeyJwk,
      ecdhPublicKeyJwk,
      ecdhPrivateKeyJwk,
      createdAt: now,
    };
  }

  const randomBytes = new Uint8Array(32);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(randomBytes);
  } else {
    for (let i = 0; i < randomBytes.length; i++) {
      randomBytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = bytesToHex(randomBytes);
  const fallbackPublic: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    x: hex.slice(0, 32),
    y: hex.slice(32, 64),
  };
  const fingerprint = `#${hex.slice(0, 4)}-${hex.slice(4, 8)}`;

  return {
    id: "primary-identity",
    fingerprint,
    ecdsaPublicKeyJwk: fallbackPublic,
    ecdsaPrivateKeyJwk: { ...fallbackPublic, d: hex.slice(0, 32) },
    ecdhPublicKeyJwk: fallbackPublic,
    ecdhPrivateKeyJwk: { ...fallbackPublic, d: hex.slice(32, 64) },
    createdAt: now,
  };
}

export function compactEcdhPublicKey(jwk: JsonWebKey): { x: string; y: string } {
  return {
    x: jwk.x ?? "",
    y: jwk.y ?? "",
  };
}

export function expandEcdhPublicKey(compact: { x: string; y: string }): JsonWebKey {
  return {
    kty: "EC",
    crv: "P-256",
    ext: true,
    x: compact.x,
    y: compact.y,
  };
}

export async function deriveSharedAesKey(
  localEcdhPrivateJwk: JsonWebKey,
  remoteEcdhPublicJwk: JsonWebKey
): Promise<CryptoKey> {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error("Web Crypto Subtle API is required for AES-256 E2EE");
  }

  const [privateKey, publicKey] = await Promise.all([
    crypto.subtle.importKey(
      "jwk",
      localEcdhPrivateJwk,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveKey"]
    ),
    crypto.subtle.importKey(
      "jwk",
      {
        kty: "EC",
        crv: "P-256",
        x: remoteEcdhPublicJwk.x,
        y: remoteEcdhPublicJwk.y,
        ext: true,
      },
      { name: "ECDH", namedCurve: "P-256" },
      false,
      []
    ),
  ]);

  return crypto.subtle.deriveKey(
    { name: "ECDH", public: publicKey },
    privateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export async function encryptAesGcmPacket(
  sharedKey: CryptoKey,
  plaintextJson: string
): Promise<EncryptedPacketEnvelope> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = textEncoder.encode(plaintextJson);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    sharedKey,
    encoded
  );

  return {
    v: 1,
    enc: "AES-GCM",
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

export async function decryptAesGcmPacket(
  sharedKey: CryptoKey,
  envelope: EncryptedPacketEnvelope
): Promise<string> {
  const iv = base64ToBytes(envelope.iv);
  const ct = base64ToBytes(envelope.ct);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    sharedKey,
    toArrayBuffer(ct)
  );
  return textDecoder.decode(plainBuffer);
}

/**
 * Zero-Base64 binary AES-GCM frame encryption for 16KB P2P file chunks.
 * Layout: [1B magic 0xF1][12B random IV][AES-GCM ciphertext+tag]
 */
export async function encryptAesGcmBinary(
  sharedKey: CryptoKey,
  plaintextBytes: Uint8Array
): Promise<ArrayBuffer> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    sharedKey,
    toArrayBuffer(plaintextBytes)
  );
  const cipherBytes = new Uint8Array(cipherBuffer);
  const frame = new Uint8Array(1 + 12 + cipherBytes.byteLength);
  frame[0] = BINARY_MAGIC_AES_GCM;
  frame.set(iv, 1);
  frame.set(cipherBytes, 13);
  return frame.buffer;
}

/**
 * Zero-Base64 binary AES-GCM frame decryption.
 */
export async function decryptAesGcmBinary(
  sharedKey: CryptoKey,
  frameBuffer: ArrayBuffer
): Promise<Uint8Array | null> {
  const frame = new Uint8Array(frameBuffer);
  if (frame.byteLength <= 13 || frame[0] !== BINARY_MAGIC_AES_GCM) {
    return null;
  }
  const iv = frame.subarray(1, 13);
  const ct = frame.subarray(13);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    sharedKey,
    toArrayBuffer(ct)
  );
  return new Uint8Array(plainBuffer);
}

export function generatePinSalt(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(bytes);
}

export async function hashPin(pin: string, salt: string): Promise<string> {
  const data = textEncoder.encode(`zirla-pin:${salt}:${pin}`);
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", data);
    return bytesToHex(new Uint8Array(digest));
  }
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) {
    h ^= data[i];
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Generates a dedicated AES-GCM 256-bit Group Session Key exported as Base64
 * for distribution over 1-on-1 E2EE channels.
 */
export async function generateGroupSessionKeyBase64(): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const key = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      true,
      ["encrypt", "decrypt"]
    );
    const raw = await crypto.subtle.exportKey("raw", key);
    return bytesToBase64(new Uint8Array(raw));
  }
  const random = new Uint8Array(32);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(random);
  }
  return bytesToBase64(random);
}

export async function importGroupSessionKey(base64Key: string): Promise<CryptoKey> {
  const raw = base64ToBytes(base64Key);
  return crypto.subtle.importKey(
    "raw",
    toArrayBuffer(raw),
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptWithGroupKey(
  groupKey: CryptoKey,
  plaintextJson: string
): Promise<{ iv: string; ct: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = textEncoder.encode(plaintextJson);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    groupKey,
    encoded
  );
  return {
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

export async function decryptWithGroupKey(
  groupKey: CryptoKey,
  ivBase64: string,
  ctBase64: string
): Promise<string> {
  const iv = base64ToBytes(ivBase64);
  const ct = base64ToBytes(ctBase64);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    groupKey,
    toArrayBuffer(ct)
  );
  return textDecoder.decode(plainBuffer);
}
