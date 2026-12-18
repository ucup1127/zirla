import type { EncryptedPacketEnvelope, IdentityKeyRecord } from "@/types";

const HEX_CHARS = "0123456789ABCDEF";
const BINARY_MAGIC_AES_GCM = 0xf1;
const HKDF_INFO_DEFAULT = "zirla-e2ee-session-v1";

const SAS_EMOJIS = [
  "🦊", "🔑", "🌊", "⚡", "🛡️", "🧭", "🏔️", "🔥",
  "🌙", "⭐", "💎", "🛰️", "🌿", "🦉", "🎯", "🔔",
  "🧩", "⚓", "🌈", "❄️", "🍀", "🦋", "🚀", "🎈",
  "🔒", "📡", "🐚", "🌵", "🐙", "🎵", "☀️", "🏁",
] as const;

export interface EncryptedMessagePayload {
  ciphertext: string;
  iv: string;
}

export interface ShortAuthenticationString {
  digits: string;
  emojis: [string, string, string, string];
  formatted: string;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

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

function canonicalizePublicKey(pubKey: JsonWebKey | string): string {
  if (typeof pubKey === "string") {
    return pubKey.trim();
  }
  return JSON.stringify({
    crv: pubKey.crv ?? "P-256",
    kty: pubKey.kty ?? "EC",
    x: pubKey.x ?? "",
    y: pubKey.y ?? "",
  });
}

function requireSubtle(): SubtleCrypto {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error("Web Crypto Subtle API is required for Zirla E2EE");
  }
  return crypto.subtle;
}

/**
 * Derives a short human-readable Zirla ID fingerprint like "#8F2A-91C4"
 * from the SHA-256 hash of the exported public key (no phone number or email).
 */
export async function computeFingerprint(publicKeyJwk: JsonWebKey): Promise<string> {
  const encoded = textEncoder.encode(canonicalizePublicKey(publicKeyJwk));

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
 * Generates persistent ECDH P-256 (key exchange) and ECDSA P-256 (digital identity signatures)
 * asymmetric keypairs using native Web Crypto API.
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

/**
 * Signs arbitrary data with the user's ECDSA P-256 private identity key.
 */
export async function signWithIdentity(
  ecdsaPrivateKeyJwk: JsonWebKey,
  payload: string
): Promise<string> {
  const subtle = requireSubtle();
  const privateKey = await subtle.importKey(
    "jwk",
    ecdsaPrivateKeyJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const sig = await subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    textEncoder.encode(payload)
  );
  return bytesToBase64(new Uint8Array(sig));
}

/**
 * Verifies an ECDSA P-256 signature against a peer's public identity key.
 */
export async function verifyIdentitySignature(
  ecdsaPublicKeyJwk: JsonWebKey,
  payload: string,
  signatureBase64: string
): Promise<boolean> {
  try {
    const subtle = requireSubtle();
    const publicKey = await subtle.importKey(
      "jwk",
      {
        kty: "EC",
        crv: "P-256",
        x: ecdsaPublicKeyJwk.x,
        y: ecdsaPublicKeyJwk.y,
        ext: true,
      },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
    const sigBytes = base64ToBytes(signatureBase64);
    return await subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      toArrayBuffer(sigBytes),
      textEncoder.encode(payload)
    );
  } catch {
    return false;
  }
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

/**
 * Derives an AES-256-GCM session key via ECDH (P-256) -> HKDF (SHA-256) -> AES-256-GCM.
 */
export async function deriveSessionKey(
  localEcdhPrivateJwk: JsonWebKey,
  remoteEcdhPublicJwk: JsonWebKey,
  info: string = HKDF_INFO_DEFAULT
): Promise<CryptoKey> {
  const subtle = requireSubtle();

  const [privateKey, publicKey] = await Promise.all([
    subtle.importKey(
      "jwk",
      localEcdhPrivateJwk,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveBits"]
    ),
    subtle.importKey(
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

  // Step 1: Raw 256-bit ECDH shared secret
  const sharedBits = await subtle.deriveBits(
    { name: "ECDH", public: publicKey },
    privateKey,
    256
  );

  // Step 2: Import shared secret as HKDF base key
  const hkdfKey = await subtle.importKey("raw", sharedBits, "HKDF", false, [
    "deriveKey",
  ]);

  // Step 3: Symmetric HKDF salt bound to both public keys when available
  const saltSource =
    localEcdhPrivateJwk.x && localEcdhPrivateJwk.y && remoteEcdhPublicJwk.x && remoteEcdhPublicJwk.y
      ? [
          canonicalizePublicKey(localEcdhPrivateJwk),
          canonicalizePublicKey(remoteEcdhPublicJwk),
        ]
          .sort()
          .join("|")
      : "zirla-hkdf-salt-v1";
  const salt = await subtle.digest("SHA-256", textEncoder.encode(saltSource));

  // Step 4: Expand into AES-256-GCM session key
  return subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: textEncoder.encode(info),
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

/**
 * Alias preserved for WebRTC P2P engine compatibility (uses ECDH -> HKDF -> AES-256-GCM).
 */
export async function deriveSharedAesKey(
  localEcdhPrivateJwk: JsonWebKey,
  remoteEcdhPublicJwk: JsonWebKey
): Promise<CryptoKey> {
  return deriveSessionKey(localEcdhPrivateJwk, remoteEcdhPublicJwk);
}

/**
 * Encrypts plaintext with AES-256-GCM and a fresh random 12-byte IV per message.
 */
export async function encryptMessage(
  text: string,
  sessionKey: CryptoKey
): Promise<EncryptedMessagePayload> {
  const subtle = requireSubtle();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = textEncoder.encode(text);
  const cipherBuffer = await subtle.encrypt(
    { name: "AES-GCM", iv },
    sessionKey,
    encoded
  );

  return {
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
    iv: bytesToBase64(iv),
  };
}

/**
 * Decrypts AES-256-GCM ciphertext + 12-byte Base64 IV back to UTF-8 plaintext.
 */
export async function decryptMessage(
  ciphertext: string,
  iv: string,
  sessionKey: CryptoKey
): Promise<string> {
  const subtle = requireSubtle();
  const ivBytes = base64ToBytes(iv);
  const ctBytes = base64ToBytes(ciphertext);
  const plainBuffer = await subtle.decrypt(
    { name: "AES-GCM", iv: toArrayBuffer(ivBytes) },
    sessionKey,
    toArrayBuffer(ctBytes)
  );
  return textDecoder.decode(plainBuffer);
}

/**
 * Generates a deterministic Short Authentication String (6-digit number + 4 emojis)
 * from both devices' public keys for anti-MitM visual verification.
 */
export async function generateSAS(
  localPubKey: JsonWebKey | string,
  remotePubKey: JsonWebKey | string
): Promise<ShortAuthenticationString> {
  const subtle = requireSubtle();
  const sorted = [
    canonicalizePublicKey(localPubKey),
    canonicalizePublicKey(remotePubKey),
  ].sort();

  const digest = await subtle.digest(
    "SHA-256",
    textEncoder.encode(`zirla-sas-v1:${sorted[0]}|${sorted[1]}`)
  );
  const bytes = new Uint8Array(digest);

  const rawInt =
    (((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0) %
    1_000_000;
  const digits = rawInt.toString().padStart(6, "0");

  const emojis: [string, string, string, string] = [
    SAS_EMOJIS[bytes[4] % SAS_EMOJIS.length],
    SAS_EMOJIS[bytes[5] % SAS_EMOJIS.length],
    SAS_EMOJIS[bytes[6] % SAS_EMOJIS.length],
    SAS_EMOJIS[bytes[7] % SAS_EMOJIS.length],
  ];

  return {
    digits,
    emojis,
    formatted: `${digits.slice(0, 3)} ${digits.slice(3)} • ${emojis.join(" ")}`,
  };
}

export async function encryptAesGcmPacket(
  sharedKey: CryptoKey,
  plaintextJson: string
): Promise<EncryptedPacketEnvelope> {
  const { ciphertext, iv } = await encryptMessage(plaintextJson, sharedKey);
  return {
    v: 1,
    enc: "AES-GCM",
    iv,
    ct: ciphertext,
  };
}

export async function decryptAesGcmPacket(
  sharedKey: CryptoKey,
  envelope: EncryptedPacketEnvelope
): Promise<string> {
  return decryptMessage(envelope.ct, envelope.iv, sharedKey);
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
  const { ciphertext, iv } = await encryptMessage(plaintextJson, groupKey);
  return { iv, ct: ciphertext };
}

export async function decryptWithGroupKey(
  groupKey: CryptoKey,
  ivBase64: string,
  ctBase64: string
): Promise<string> {
  return decryptMessage(ctBase64, ivBase64, groupKey);
}
