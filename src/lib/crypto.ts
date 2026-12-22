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

export type SignatureFormat = "der" | "ieee-p1363";

export interface IdentityKeyPairs {
  ecdsa: CryptoKeyPair;
  ecdh: CryptoKeyPair;
  ecdsaPublicKeyPem: string;
  zirlaId: string;
}

const PEM_PUBLIC_HEADER = "-----BEGIN PUBLIC KEY-----";
const PEM_PUBLIC_FOOTER = "-----END PUBLIC KEY-----";
const PEM_LINE_LENGTH = 64;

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

function derToPem(derBytes: Uint8Array): string {
  const b64 = bytesToBase64(derBytes);
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += PEM_LINE_LENGTH) {
    lines.push(b64.slice(i, i + PEM_LINE_LENGTH));
  }
  return `${PEM_PUBLIC_HEADER}\n${lines.join("\n")}\n${PEM_PUBLIC_FOOTER}`;
}

function pemToDer(pem: string): Uint8Array {
  const stripped = pem
    .replace(PEM_PUBLIC_HEADER, "")
    .replace(PEM_PUBLIC_FOOTER, "")
    .replace(/\s+/g, "");
  if (!stripped) {
    throw new Error("Invalid SPKI PEM public key: empty body");
  }
  return base64ToBytes(stripped);
}

function isCryptoKey(value: unknown): value is CryptoKey {
  return (
    typeof CryptoKey !== "undefined" && value instanceof CryptoKey
  );
}

function encodeAsn1Integer(bytes: Uint8Array): Uint8Array {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0x00) {
    start += 1;
  }
  const trimmed = bytes.subarray(start);
  const needsZeroPad = (trimmed[0] & 0x80) !== 0;
  const out = new Uint8Array(2 + (needsZeroPad ? 1 : 0) + trimmed.length);
  out[0] = 0x02;
  out[1] = trimmed.length + (needsZeroPad ? 1 : 0);
  if (needsZeroPad) {
    out[2] = 0x00;
    out.set(trimmed, 3);
  } else {
    out.set(trimmed, 2);
  }
  return out;
}

/**
 * Converts a raw Web Crypto ECDSA P-256 IEEE P1363 signature (64 bytes: r || s)
 * into ASN.1 DER format accepted by Node.js `crypto.createVerify("SHA256")`.
 */
export function p1363ToDer(signature: Uint8Array): Uint8Array {
  if (signature.byteLength % 2 !== 0 || signature.byteLength === 0) {
    throw new Error("Invalid IEEE P1363 signature length");
  }
  const half = signature.byteLength / 2;
  const rDer = encodeAsn1Integer(signature.subarray(0, half));
  const sDer = encodeAsn1Integer(signature.subarray(half));
  const seqLen = rDer.length + sDer.length;
  if (seqLen >= 128) {
    throw new Error("DER signature sequence length exceeds short form");
  }
  const out = new Uint8Array(2 + seqLen);
  out[0] = 0x30;
  out[1] = seqLen;
  out.set(rDer, 2);
  out.set(sDer, 2 + rDer.length);
  return out;
}

/**
 * Converts an ASN.1 DER ECDSA P-256 signature back into 64-byte IEEE P1363 format
 * required by Web Crypto `crypto.subtle.verify`.
 */
export function derToP1363(der: Uint8Array, coordinateSize = 32): Uint8Array {
  if (der.length < 8 || der[0] !== 0x30) {
    throw new Error("Invalid ASN.1 DER signature header");
  }
  let offset = 1;
  let seqLen = der[offset++];
  if (seqLen & 0x80) {
    const lenBytes = seqLen & 0x7f;
    if (lenBytes === 0 || lenBytes > 2 || offset + lenBytes > der.length) {
      throw new Error("Invalid ASN.1 DER length");
    }
    seqLen = 0;
    for (let i = 0; i < lenBytes; i++) {
      seqLen = (seqLen << 8) | der[offset++];
    }
  }
  if (offset + seqLen !== der.length) {
    throw new Error("ASN.1 DER signature length mismatch");
  }

  const readInt = (): Uint8Array => {
    if (offset + 2 > der.length || der[offset++] !== 0x02) {
      throw new Error("Invalid ASN.1 DER integer tag");
    }
    const len = der[offset++];
    if (offset + len > der.length) {
      throw new Error("Truncated ASN.1 DER integer");
    }
    let slice = der.subarray(offset, offset + len);
    offset += len;
    while (slice.length > 0 && slice[0] === 0x00) {
      slice = slice.subarray(1);
    }
    if (slice.length > coordinateSize) {
      throw new Error("ASN.1 DER integer exceeds coordinate size");
    }
    const padded = new Uint8Array(coordinateSize);
    padded.set(slice, coordinateSize - slice.length);
    return padded;
  };

  const r = readInt();
  const s = readInt();
  if (offset !== der.length) {
    throw new Error("Unexpected trailing bytes in ASN.1 DER signature");
  }

  const raw = new Uint8Array(coordinateSize * 2);
  raw.set(r, 0);
  raw.set(s, coordinateSize);
  return raw;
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

async function canonicalizeSasInput(
  pubKey: CryptoKey | JsonWebKey | string
): Promise<string> {
  if (isCryptoKey(pubKey)) {
    const jwk = await requireSubtle().exportKey("jwk", pubKey);
    return canonicalizePublicKey(jwk);
  }
  return canonicalizePublicKey(pubKey);
}

function requireSubtle(): SubtleCrypto {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error("Web Crypto Subtle API is required for Zirla E2EE");
  }
  return crypto.subtle;
}

/**
 * Exports an ECDSA or ECDH P-256 public key in standard SPKI PEM format,
 * directly compatible with Node.js `crypto.createVerify("SHA256")`.
 */
export async function exportPublicKeyToPem(
  publicKey: CryptoKey | JsonWebKey,
  algorithm: "ECDSA" | "ECDH" = "ECDSA"
): Promise<string> {
  const subtle = requireSubtle();
  const key = isCryptoKey(publicKey)
    ? publicKey
    : await subtle.importKey(
        "jwk",
        {
          kty: "EC",
          crv: "P-256",
          x: publicKey.x,
          y: publicKey.y,
          ext: true,
        },
        { name: algorithm, namedCurve: "P-256" },
        true,
        algorithm === "ECDSA" ? ["verify"] : []
      );

  const spkiBuffer = await subtle.exportKey("spki", key);
  return derToPem(new Uint8Array(spkiBuffer));
}

/**
 * Imports a standard SPKI PEM public key back into a Web Crypto `CryptoKey`.
 */
export async function importPublicKeyFromPem(
  pem: string,
  algorithm: "ECDSA" | "ECDH" = "ECDSA"
): Promise<CryptoKey> {
  const subtle = requireSubtle();
  const der = pemToDer(pem);
  return subtle.importKey(
    "spki",
    toArrayBuffer(der),
    { name: algorithm, namedCurve: "P-256" },
    true,
    algorithm === "ECDSA" ? ["verify"] : []
  );
}

/**
 * Imports a stored JWK private key into a non-extractable Web Crypto `CryptoKey`.
 */
export async function importPrivateKeyFromJwk(
  privateKeyJwk: JsonWebKey,
  algorithm: "ECDSA" | "ECDH"
): Promise<CryptoKey> {
  const subtle = requireSubtle();
  return subtle.importKey(
    "jwk",
    privateKeyJwk,
    { name: algorithm, namedCurve: "P-256" },
    false,
    algorithm === "ECDSA" ? ["sign"] : ["deriveKey", "deriveBits"]
  );
}

async function exportSpkiDerBytes(
  publicKey: CryptoKey | JsonWebKey | string,
  algorithm: "ECDSA" | "ECDH" = "ECDSA"
): Promise<Uint8Array> {
  if (typeof publicKey === "string") {
    return pemToDer(publicKey);
  }
  const subtle = requireSubtle();
  const key = isCryptoKey(publicKey)
    ? publicKey
    : await subtle.importKey(
        "jwk",
        {
          kty: "EC",
          crv: "P-256",
          x: publicKey.x,
          y: publicKey.y,
          ext: true,
        },
        { name: algorithm, namedCurve: "P-256" },
        true,
        algorithm === "ECDSA" ? ["verify"] : []
      );
  return new Uint8Array(await subtle.exportKey("spki", key));
}

/**
 * Computes the canonical lowercase 64-character SHA-256 hex digest of an
 * ECDSA/ECDH public key's SPKI DER bytes (matches Node.js `crypto.createHash("sha256")`).
 */
export async function computePublicKeySha256(
  publicKey: CryptoKey | JsonWebKey | string,
  algorithm: "ECDSA" | "ECDH" = "ECDSA"
): Promise<string> {
  const subtle = requireSubtle();
  const der = await exportSpkiDerBytes(publicKey, algorithm);
  const digest = await subtle.digest("SHA-256", toArrayBuffer(der));
  return bytesToHex(new Uint8Array(digest)).toLowerCase();
}

/**
 * Derives a unique, collision-resistant `zirlaId` from the SHA-256 fingerprint
 * of the user's ECDSA SPKI public key (no phone number or email required).
 */
export async function deriveZirlaId(
  ecdsaPublicKey: CryptoKey | JsonWebKey | string
): Promise<string> {
  return computePublicKeySha256(ecdsaPublicKey, "ECDSA");
}

/**
 * Formats a SHA-256 `zirlaId` into a compact human-readable tag like "#8F2A-91C4".
 */
export function formatShortZirlaId(zirlaId: string): string {
  const clean = zirlaId.replace(/^#/, "").replace(/[^0-9a-fA-F]/g, "").toUpperCase();
  if (clean.length < 8) return zirlaId;
  return `#${clean.slice(0, 4)}-${clean.slice(4, 8)}`;
}

/**
 * Generates live ECDH (P-256) and ECDSA (P-256) `CryptoKeyPair`s along with
 * the exported ECDSA SPKI PEM public key and SHA-256 `zirlaId`.
 */
export async function generateIdentityKeyPairs(): Promise<IdentityKeyPairs> {
  const subtle = requireSubtle();
  const [ecdsa, ecdh] = await Promise.all([
    subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ]),
    subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveKey",
      "deriveBits",
    ]),
  ]);

  const spkiBytes = new Uint8Array(await subtle.exportKey("spki", ecdsa.publicKey));
  const ecdsaPublicKeyPem = derToPem(spkiBytes);
  const digest = await subtle.digest("SHA-256", toArrayBuffer(spkiBytes));
  const zirlaId = bytesToHex(new Uint8Array(digest)).toLowerCase();

  return { ecdsa, ecdh, ecdsaPublicKeyPem, zirlaId };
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
      ecdsaSpkiBuffer,
    ] = await Promise.all([
      crypto.subtle.exportKey("jwk", ecdsaPair.publicKey),
      crypto.subtle.exportKey("jwk", ecdsaPair.privateKey),
      crypto.subtle.exportKey("jwk", ecdhPair.publicKey),
      crypto.subtle.exportKey("jwk", ecdhPair.privateKey),
      crypto.subtle.exportKey("spki", ecdsaPair.publicKey),
    ]);

    const ecdsaSpkiBytes = new Uint8Array(ecdsaSpkiBuffer);
    const ecdsaPublicKeyPem = derToPem(ecdsaSpkiBytes);
    const [fingerprint, zirlaDigest] = await Promise.all([
      computeFingerprint(ecdhPublicKeyJwk),
      crypto.subtle.digest("SHA-256", toArrayBuffer(ecdsaSpkiBytes)),
    ]);
    const zirlaId = bytesToHex(new Uint8Array(zirlaDigest)).toLowerCase();

    return {
      id: "primary-identity",
      fingerprint,
      zirlaId,
      ecdsaPublicKeyPem,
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
 * Signs a server challenge nonce with the user's ECDSA P-256 private key and
 * returns a Base64-encoded signature.
 *
 * Defaults to ASN.1 `"der"` so it verifies directly in Node.js via:
 *   `crypto.createVerify("SHA256").update(nonce).verify(publicKeyPem, sig, "base64")`
 * Pass `"ieee-p1363"` if the verifier expects raw 64-byte `(r || s)` output.
 */
export async function signNonce(
  nonce: string,
  privateKey: CryptoKey | JsonWebKey,
  format: SignatureFormat = "der"
): Promise<string> {
  const subtle = requireSubtle();
  const key = isCryptoKey(privateKey)
    ? privateKey
    : await subtle.importKey(
        "jwk",
        privateKey,
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["sign"]
      );

  const rawBuffer = await subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    textEncoder.encode(nonce)
  );
  const rawBytes = new Uint8Array(rawBuffer);
  const outputBytes = format === "der" ? p1363ToDer(rawBytes) : rawBytes;
  return bytesToBase64(outputBytes);
}

/**
 * Signs arbitrary data with the user's ECDSA P-256 private identity key
 * (returns IEEE P1363 Base64 for backward compatibility with existing Web Crypto verifiers).
 */
export async function signWithIdentity(
  ecdsaPrivateKeyJwk: JsonWebKey,
  payload: string
): Promise<string> {
  return signNonce(payload, ecdsaPrivateKeyJwk, "ieee-p1363");
}

/**
 * Verifies an ECDSA P-256 signature against a peer's public identity key.
 * Accepts `CryptoKey`, `JsonWebKey`, or SPKI PEM string and handles both
 * ASN.1 DER and raw IEEE P1363 Base64 signatures.
 */
export async function verifyIdentitySignature(
  ecdsaPublicKey: CryptoKey | JsonWebKey | string,
  payload: string,
  signatureBase64: string
): Promise<boolean> {
  try {
    const subtle = requireSubtle();
    const publicKey = isCryptoKey(ecdsaPublicKey)
      ? ecdsaPublicKey
      : typeof ecdsaPublicKey === "string"
        ? await importPublicKeyFromPem(ecdsaPublicKey, "ECDSA")
        : await subtle.importKey(
            "jwk",
            {
              kty: "EC",
              crv: "P-256",
              x: ecdsaPublicKey.x,
              y: ecdsaPublicKey.y,
              ext: true,
            },
            { name: "ECDSA", namedCurve: "P-256" },
            false,
            ["verify"]
          );

    const sigBytes = base64ToBytes(signatureBase64);
    const p1363Bytes =
      sigBytes.byteLength !== 64 && sigBytes[0] === 0x30
        ? derToP1363(sigBytes)
        : sigBytes;

    return await subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      toArrayBuffer(p1363Bytes),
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
 * Accepts either stored `JsonWebKey` objects or live `CryptoKey` instances.
 */
export async function deriveSessionKey(
  localEcdhPrivateKey: CryptoKey | JsonWebKey,
  remoteEcdhPublicKey: CryptoKey | JsonWebKey,
  info: string = HKDF_INFO_DEFAULT,
  explicitSalt?: Uint8Array | string
): Promise<CryptoKey> {
  const subtle = requireSubtle();

  const [privateKey, publicKey] = await Promise.all([
    isCryptoKey(localEcdhPrivateKey)
      ? localEcdhPrivateKey
      : subtle.importKey(
          "jwk",
          localEcdhPrivateKey,
          { name: "ECDH", namedCurve: "P-256" },
          false,
          ["deriveBits"]
        ),
    isCryptoKey(remoteEcdhPublicKey)
      ? remoteEcdhPublicKey
      : subtle.importKey(
          "jwk",
          {
            kty: "EC",
            crv: "P-256",
            x: remoteEcdhPublicKey.x,
            y: remoteEcdhPublicKey.y,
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

  // Step 3: Symmetric HKDF salt bound to both public keys when JWKs are available
  let salt: ArrayBuffer;
  if (explicitSalt !== undefined) {
    const saltBytes =
      typeof explicitSalt === "string"
        ? textEncoder.encode(explicitSalt)
        : explicitSalt;
    salt = await subtle.digest("SHA-256", toArrayBuffer(saltBytes));
  } else {
    const localJwk = isCryptoKey(localEcdhPrivateKey) ? null : localEcdhPrivateKey;
    const remoteJwk = isCryptoKey(remoteEcdhPublicKey) ? null : remoteEcdhPublicKey;
    const saltSource =
      localJwk?.x && localJwk.y && remoteJwk?.x && remoteJwk.y
        ? [canonicalizePublicKey(localJwk), canonicalizePublicKey(remoteJwk)]
            .sort()
            .join("|")
        : "zirla-hkdf-salt-v1";
    salt = await subtle.digest("SHA-256", textEncoder.encode(saltSource));
  }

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
  if (ivBytes.byteLength !== 12) {
    throw new Error(`Invalid AES-GCM IV length: expected 12 bytes, got ${ivBytes.byteLength}`);
  }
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
  localPubKey: CryptoKey | JsonWebKey | string,
  remotePubKey: CryptoKey | JsonWebKey | string
): Promise<ShortAuthenticationString> {
  const subtle = requireSubtle();
  const [localCanonical, remoteCanonical] = await Promise.all([
    canonicalizeSasInput(localPubKey),
    canonicalizeSasInput(remotePubKey),
  ]);
  const sorted = [localCanonical, remoteCanonical].sort();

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
