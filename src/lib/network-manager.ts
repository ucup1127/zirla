import { NetworkMode } from "@/lib/webrtc-config";

export { NetworkMode };

export interface NetworkStatusSnapshot {
  mode: NetworkMode;
  isBrowserOnline: boolean;
  isSignalingConnected: boolean;
  isAuthenticated: boolean;
  signalingLatencyMs: number | null;
  lastHeartbeatAt: number | null;
}

export type NetworkListener = (snapshot: NetworkStatusSnapshot) => void;

const HEARTBEAT_VISIBLE_MS = 10_000;
const HEARTBEAT_HIDDEN_MS = 25_000;
const HEARTBEAT_STALE_MS = 30_000;

export class NetworkManager {
  private isBrowserOnline = true;
  private isSignalingConnected = false;
  private isAuthenticated = false;
  private signalingLatencyMs: number | null = null;
  private lastHeartbeatAt: number | null = null;
  private forcedOfflineLocal = false;

  private peerDirectP2P = new Map<string, boolean>();
  private peerSignalingOnline = new Map<string, boolean>();
  private listeners = new Set<NetworkListener>();

  private heartbeatProbe: (() => void) | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private onlineHandler: (() => void) | null = null;
  private offlineHandler: (() => void) | null = null;
  private visibilityHandler: (() => void) | null = null;

  constructor() {
    if (typeof window !== "undefined") {
      this.isBrowserOnline =
        typeof navigator !== "undefined" ? navigator.onLine : true;

      this.onlineHandler = () => {
        this.isBrowserOnline = true;
        this.heartbeatProbe?.();
        this.emit();
      };

      this.offlineHandler = () => {
        this.isBrowserOnline = false;
        this.isSignalingConnected = false;
        this.isAuthenticated = false;
        this.signalingLatencyMs = null;
        this.emit();
      };

      this.visibilityHandler = () => {
        this.restartHeartbeatLoop();
        if (document.visibilityState === "visible" && this.isBrowserOnline) {
          this.heartbeatProbe?.();
        }
      };

      window.addEventListener("online", this.onlineHandler);
      window.addEventListener("offline", this.offlineHandler);
      document.addEventListener("visibilitychange", this.visibilityHandler);
    }
  }

  public getMode(): NetworkMode {
    if (
      this.forcedOfflineLocal ||
      !this.isBrowserOnline ||
      !this.isSignalingConnected ||
      !this.isAuthenticated
    ) {
      return NetworkMode.OFFLINE_LOCAL;
    }
    return NetworkMode.ONLINE_P2P;
  }

  /**
   * Resolves the optimal transport mode for a specific peer:
   * - OFFLINE_LOCAL: browser/signaling offline, forced local, or peer connected on local LAN without signaling
   * - ONLINE_P2P: signaling online & peer is reachable (or direct WebRTC DataChannel already open)
   * - ONLINE_RELAY: signaling online, direct P2P closed, and peer is offline -> Store-and-Forward fallback
   */
  public resolveModeForPeer(peerId: string): NetworkMode {
    if (this.forcedOfflineLocal) {
      return NetworkMode.OFFLINE_LOCAL;
    }

    const hasDirectP2P = Boolean(this.peerDirectP2P.get(peerId));
    if (!this.isBrowserOnline || !this.isSignalingConnected || !this.isAuthenticated) {
      return NetworkMode.OFFLINE_LOCAL;
    }

    if (hasDirectP2P) {
      return NetworkMode.ONLINE_P2P;
    }

    const peerOnline = this.peerSignalingOnline.get(peerId);
    if (peerOnline === false) {
      return NetworkMode.ONLINE_RELAY;
    }

    return NetworkMode.ONLINE_P2P;
  }

  public getSnapshot(): NetworkStatusSnapshot {
    return {
      mode: this.getMode(),
      isBrowserOnline: this.isBrowserOnline,
      isSignalingConnected: this.isSignalingConnected,
      isAuthenticated: this.isAuthenticated,
      signalingLatencyMs: this.signalingLatencyMs,
      lastHeartbeatAt: this.lastHeartbeatAt,
    };
  }

  public subscribe(listener: NetworkListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public isForcedOfflineLocal(): boolean {
    return this.forcedOfflineLocal;
  }

  public setForcedOfflineLocal(enabled: boolean) {
    this.forcedOfflineLocal = enabled;
    this.emit();
  }

  public setSignalingState(connected: boolean, authenticated: boolean) {
    this.isSignalingConnected = connected;
    this.isAuthenticated = authenticated;
    if (!connected) {
      this.signalingLatencyMs = null;
      this.peerSignalingOnline.clear();
    } else if (authenticated) {
      this.lastHeartbeatAt = Date.now();
    }
    this.restartHeartbeatLoop();
    this.emit();
  }

  public setPeerDirectP2P(peerId: string, connected: boolean) {
    this.peerDirectP2P.set(peerId, connected);
    this.emit();
  }

  public setPeerSignalingPresence(peerId: string, online: boolean) {
    this.peerSignalingOnline.set(peerId, online);
    this.emit();
  }

  public setHeartbeatProbe(probe: (() => void) | null) {
    this.heartbeatProbe = probe;
    this.restartHeartbeatLoop();
  }

  public reportHeartbeat(latencyMs: number) {
    this.signalingLatencyMs = Math.max(1, Math.round(latencyMs));
    this.lastHeartbeatAt = Date.now();
    this.emit();
  }

  public isHeartbeatHealthy(): boolean {
    if (!this.isSignalingConnected || !this.lastHeartbeatAt) return false;
    return Date.now() - this.lastHeartbeatAt < HEARTBEAT_STALE_MS;
  }

  public destroy() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (typeof window !== "undefined") {
      if (this.onlineHandler) {
        window.removeEventListener("online", this.onlineHandler);
      }
      if (this.offlineHandler) {
        window.removeEventListener("offline", this.offlineHandler);
      }
      if (this.visibilityHandler) {
        document.removeEventListener("visibilitychange", this.visibilityHandler);
      }
    }
    this.listeners.clear();
    this.heartbeatProbe = null;
  }

  private restartHeartbeatLoop() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (
      typeof document === "undefined" ||
      !this.heartbeatProbe ||
      !this.isSignalingConnected
    ) {
      return;
    }

    const intervalMs =
      document.visibilityState === "hidden"
        ? HEARTBEAT_HIDDEN_MS
        : HEARTBEAT_VISIBLE_MS;

    this.heartbeatTimer = setInterval(() => {
      if (!this.isBrowserOnline || !this.isSignalingConnected) return;
      this.heartbeatProbe?.();
    }, intervalMs);
  }

  private emit() {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }
}

export const networkManager = new NetworkManager();
