import {
  compressToEncodedURIComponent,
  decompressFromEncodedURIComponent,
} from "lz-string";
import {
  compactEcdhPublicKey,
  deriveZirlaId,
  expandEcdhPublicKey,
  exportPublicKeyToPem,
  formatShortZirlaId,
} from "@/lib/crypto";
import type { IdentityKeyRecord, UserProfile } from "@/types";

export const INVITE_PREFIX = "ZRL1:";

export interface ZirlaInvitePayload {
  v: 1;
  /** Canonical SHA-256 hex Zirla ID derived from ECDSA SPKI public key. */
  z: string;
  /** Display name. */
  n: string;
  /** Optional status text. */
  s?: string;
  /** Optional avatar preset id. */
  a?: string;
  /** Compact ECDH P-256 public key coordinates for E2EE session derivation. */
  k: { x: string; y: string };
  /** ECDSA P-256 public key in SPKI PEM format for anti-spoofing verification. */
  p?: string;
}

export interface DecodedZirlaInvite {
  zirlaId: string;
  shortId: string;
  name: string;
  status: string;
  avatarPresetId: string;
  ecdhPublicKeyJwk: JsonWebKey;
  publicKeyPem?: string;
  /** True when SHA-256(publicKeyPem SPKI DER) strictly matches `zirlaId`. */
  identityHashVerified: boolean;
}

export type InviteDecodeResult =
  | { ok: true; invite: DecodedZirlaInvite }
  | { ok: false; error: string };

/**
 * Extracts a raw `ZRL1:...` invite token from either a plain code or a full invite URL.
 */
export function extractInviteCode(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith(INVITE_PREFIX)) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const param = parsed.searchParams.get("add");
    if (param && param.startsWith(INVITE_PREFIX)) {
      return param.trim();
    }
  } catch {
    // Not a URL; try matching embedded ZRL1 token
  }

  const match = trimmed.match(/ZRL1:[A-Za-z0-9+\-_$]+/);
  return match ? match[0] : null;
}

/**
 * Compresses a structured invite payload into a URL-safe `ZRL1:` code.
 */
export function encodeInviteCode(payload: ZirlaInvitePayload): string {
  const compressed = compressToEncodedURIComponent(JSON.stringify(payload));
  return `${INVITE_PREFIX}${compressed}`;
}

/**
 * Builds a shareable HTTPS invite link containing the `ZRL1:` code in `?add=`.
 */
export function buildInviteUrl(code: string): string {
  if (typeof window === "undefined") {
    return `/?add=${encodeURIComponent(code)}`;
  }
  return `${window.location.origin}/?add=${encodeURIComponent(code)}`;
}

/**
 * Builds the local user's signed-ready Zero-Knowledge invite code from profile & identity.
 */
export async function buildOwnInviteCode(
  profile: UserProfile,
  identity: IdentityKeyRecord
): Promise<{
  code: string;
  url: string;
  zirlaId: string;
  shortId: string;
  publicKeyPem: string;
}> {
  const publicKeyPem =
    identity.ecdsaPublicKeyPem ??
    (await exportPublicKeyToPem(identity.ecdsaPublicKeyJwk, "ECDSA"));
  const zirlaId = identity.zirlaId ?? (await deriveZirlaId(publicKeyPem));

  const payload: ZirlaInvitePayload = {
    v: 1,
    z: zirlaId,
    n: profile.name.trim() || "Zirla User",
    s: profile.status.trim() || "Available",
    a: profile.avatarPresetId || "pastel-indigo",
    k: compactEcdhPublicKey(identity.ecdhPublicKeyJwk),
    p: publicKeyPem,
  };

  const code = encodeInviteCode(payload);
  return {
    code,
    url: buildInviteUrl(code),
    zirlaId,
    shortId: formatShortZirlaId(zirlaId),
    publicKeyPem,
  };
}

/**
 * Decodes and cryptographically verifies an incoming Zirla invite code or URL.
 * Rejects tampered invites where `SHA-256(publicKeyPem) !== zirlaId`.
 */
export async function decodeAndVerifyInvite(
  rawInput: string
): Promise<InviteDecodeResult> {
  const token = extractInviteCode(rawInput);
  if (!token) {
    return {
      ok: false,
      error: "Paste a valid Zirla invite code (starts with ZRL1:) or invite link.",
    };
  }

  let parsed: unknown;
  try {
    const json = decompressFromEncodedURIComponent(
      token.slice(INVITE_PREFIX.length)
    );
    if (!json) {
      return { ok: false, error: "Could not decode invite code. Check if it is truncated." };
    }
    parsed = JSON.parse(json);
  } catch {
    return { ok: false, error: "Malformed invite code." };
  }

  if (!parsed || typeof parsed !== "object") {
    return { ok: false, error: "Invalid invite payload." };
  }

  const p = parsed as Partial<ZirlaInvitePayload>;
  if (p.v !== 1 || typeof p.z !== "string" || !p.z.trim()) {
    return { ok: false, error: "Unsupported or incomplete invite version." };
  }

  if (
    !p.k ||
    typeof p.k.x !== "string" ||
    typeof p.k.y !== "string" ||
    !p.k.x.trim() ||
    !p.k.y.trim()
  ) {
    return { ok: false, error: "Invite is missing a valid ECDH P-256 public key." };
  }

  const zirlaId = p.z.trim();
  let identityHashVerified = false;
  let publicKeyPem: string | undefined;

  if (typeof p.p === "string" && p.p.includes("BEGIN PUBLIC KEY")) {
    publicKeyPem = p.p.trim();
    try {
      const expectedId = await deriveZirlaId(publicKeyPem);
      if (expectedId.toLowerCase() !== zirlaId.toLowerCase()) {
        return {
          ok: false,
          error:
            "Security alert: invite Zirla ID does not match the embedded public key hash.",
        };
      }
      identityHashVerified = true;
    } catch {
      return { ok: false, error: "Embedded ECDSA SPKI public key is invalid." };
    }
  }

  return {
    ok: true,
    invite: {
      zirlaId,
      shortId: formatShortZirlaId(zirlaId),
      name: (typeof p.n === "string" && p.n.trim()) || `Peer ${formatShortZirlaId(zirlaId)}`,
      status: (typeof p.s === "string" && p.s.trim()) || "Connected online",
      avatarPresetId:
        (typeof p.a === "string" && p.a.trim()) || "pastel-indigo",
      ecdhPublicKeyJwk: expandEcdhPublicKey({ x: p.k.x.trim(), y: p.k.y.trim() }),
      publicKeyPem,
      identityHashVerified,
    },
  };
}
