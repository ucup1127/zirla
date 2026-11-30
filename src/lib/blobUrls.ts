/**
 * Manages URL.createObjectURL() lifecycles for received/stored file Blobs
 * and strictly revokes URLs when messages expire, wipe, or components unmount.
 */
class BlobUrlRegistry {
  private map = new Map<string, { blob: Blob; url: string }>();

  public getOrCreate(messageId: string, blob: Blob): string {
    const existing = this.map.get(messageId);
    if (existing && existing.blob === blob) {
      return existing.url;
    }
    if (existing) {
      URL.revokeObjectURL(existing.url);
    }
    const url = URL.createObjectURL(blob);
    this.map.set(messageId, { blob, url });
    return url;
  }

  public revoke(messageId: string) {
    const existing = this.map.get(messageId);
    if (existing) {
      URL.revokeObjectURL(existing.url);
      this.map.delete(messageId);
    }
  }

  public revokeMany(messageIds: string[]) {
    for (const id of messageIds) {
      this.revoke(id);
    }
  }

  public revokeAll() {
    for (const entry of this.map.values()) {
      URL.revokeObjectURL(entry.url);
    }
    this.map.clear();
  }
}

export const blobUrlRegistry = new BlobUrlRegistry();
