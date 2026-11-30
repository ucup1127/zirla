/**
 * Reference-counted Screen Wake Lock API helper for active Voice Calls,
 * Walkie-Talkie PTT transmissions, and large P2P file transfers.
 */
type WakeLockReason = "call" | "walkie" | "transfer";

class ScreenWakeLockManager {
  private activeReasons = new Set<WakeLockReason>();
  private sentinel: WakeLockSentinel | null = null;
  private listenerAttached = false;

  public async acquire(reason: WakeLockReason): Promise<void> {
    this.activeReasons.add(reason);
    this.attachVisibilityListener();
    await this.syncLock();
  }

  public async release(reason: WakeLockReason): Promise<void> {
    this.activeReasons.delete(reason);
    if (this.activeReasons.size === 0) {
      await this.releaseSentinel();
    }
  }

  public async releaseAll(): Promise<void> {
    this.activeReasons.clear();
    await this.releaseSentinel();
  }

  private attachVisibilityListener() {
    if (this.listenerAttached || typeof document === "undefined") return;
    this.listenerAttached = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.activeReasons.size > 0) {
        void this.syncLock();
      }
    });
  }

  private async syncLock() {
    if (
      typeof navigator === "undefined" ||
      !("wakeLock" in navigator) ||
      this.activeReasons.size === 0 ||
      this.sentinel !== null
    ) {
      return;
    }
    try {
      const sentinel = await navigator.wakeLock.request("screen");
      this.sentinel = sentinel;
      sentinel.addEventListener("release", () => {
        if (this.sentinel === sentinel) {
          this.sentinel = null;
        }
      });
    } catch {
      // Ignore if battery saver / browser policy denies wake lock
    }
  }

  private async releaseSentinel() {
    if (!this.sentinel) return;
    try {
      await this.sentinel.release();
    } catch {
      // Ignore already released sentinel
    } finally {
      this.sentinel = null;
    }
  }
}

export const wakeLockManager = new ScreenWakeLockManager();
