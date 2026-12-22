export enum NetworkMode {
  OFFLINE_LOCAL = "OFFLINE_LOCAL",
  ONLINE_P2P = "ONLINE_P2P",
  ONLINE_RELAY = "ONLINE_RELAY",
}

export const PUBLIC_STUN_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];

/**
 * Builds optional TURN server configuration from environment variables:
 * - NEXT_PUBLIC_TURN_URL (single URL or comma-separated list)
 * - NEXT_PUBLIC_TURN_USER
 * - NEXT_PUBLIC_TURN_CREDENTIAL
 */
export function getTurnIceServers(): RTCIceServer[] {
  const rawUrls = process.env.NEXT_PUBLIC_TURN_URL?.trim();
  if (!rawUrls) return [];

  const urls = rawUrls
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);

  if (urls.length === 0) return [];

  const username = process.env.NEXT_PUBLIC_TURN_USER?.trim();
  const credential = process.env.NEXT_PUBLIC_TURN_CREDENTIAL?.trim();

  const server: RTCIceServer = {
    urls: urls.length === 1 ? urls[0] : urls,
  };

  if (username) server.username = username;
  if (credential) server.credential = credential;

  return [server];
}

export function isTurnConfigured(): boolean {
  return getTurnIceServers().length > 0;
}

/**
 * Returns ICE servers tailored to the active NetworkMode:
 * - OFFLINE_LOCAL: strictly empty [] (host-only local LAN/Hotspot, zero STUN/TURN)
 * - ONLINE_P2P / ONLINE_RELAY: public STUN + optional TURN from env
 */
export function getIceServers(
  mode: NetworkMode = NetworkMode.ONLINE_P2P
): RTCIceServer[] {
  if (mode === NetworkMode.OFFLINE_LOCAL) {
    return [];
  }
  return [...PUBLIC_STUN_SERVERS, ...getTurnIceServers()];
}

export function getRtcConfiguration(
  mode: NetworkMode = NetworkMode.ONLINE_P2P,
  options?: { forceTurnRelay?: boolean }
): RTCConfiguration {
  if (mode === NetworkMode.OFFLINE_LOCAL) {
    return {
      iceServers: [],
      iceCandidatePoolSize: 0,
    };
  }

  // Hide My IP mode: only emit TURN relay candidates so peers never see your direct IP.
  // Requires NEXT_PUBLIC_TURN_URL to be configured so calls are never silently broken.
  if (options?.forceTurnRelay && isTurnConfigured()) {
    return {
      iceServers: getTurnIceServers(),
      iceTransportPolicy: "relay",
      iceCandidatePoolSize: 2,
    };
  }

  return {
    iceServers: getIceServers(mode),
    iceCandidatePoolSize: 2,
  };
}
