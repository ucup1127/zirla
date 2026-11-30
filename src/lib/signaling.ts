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
