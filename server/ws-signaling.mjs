/**
 * Optional zero-dependency Local LAN WebSocket Signaling Server for Zirla.
 * Run on any laptop or local router node on the same Wi-Fi/Hotspot:
 *   node server/ws-signaling.mjs
 */
import http from "node:http";
import crypto from "node:crypto";

const PORT = Number(process.env.SIGNALING_PORT || 8787);
const rooms = new Map(); // room -> Set<socket>

function sendFrame(socket, text) {
  const payload = Buffer.from(text, "utf8");
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  socket.write(Buffer.concat([header, payload]));
}

function decodeFrames(buffer) {
  const messages = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const firstByte = buffer[offset];
    const secondByte = buffer[offset + 1];
    const opcode = firstByte & 0x0f;
    const isMasked = (secondByte & 0x80) !== 0;
    let payloadLen = secondByte & 0x7f;
    let cursor = offset + 2;

    if (payloadLen === 126) {
      if (cursor + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      if (cursor + 8 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(cursor));
      cursor += 8;
    }

    const maskLen = isMasked ? 4 : 0;
    if (cursor + maskLen + payloadLen > buffer.length) break;

    let payload = buffer.subarray(cursor + maskLen, cursor + maskLen + payloadLen);
    if (isMasked) {
      const mask = buffer.subarray(cursor, cursor + 4);
      const unmasked = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        unmasked[i] = payload[i] ^ mask[i % 4];
      }
      payload = unmasked;
    }

    offset = cursor + maskLen + payloadLen;

    if (opcode === 0x8) {
      messages.push({ close: true });
    } else if (opcode === 0x1) {
      messages.push({ text: payload.toString("utf8") });
    }
  }

  return { messages, remaining: buffer.subarray(offset) };
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ service: "zirla-local-signaling", status: "ok" }));
});

server.on("upgrade", (req, socket) => {
  const key = req.headers["sec-websocket-key"];
  if (!key) {
    socket.destroy();
    return;
  }

  const accept = crypto
    .createHash("sha1")
    .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
    .digest("base64");

  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "\r\n",
    ].join("\r\n")
  );

  let currentRoom = null;
  let pending = Buffer.alloc(0);

  const cleanup = () => {
    if (currentRoom && rooms.has(currentRoom)) {
      const set = rooms.get(currentRoom);
      set.delete(socket);
      if (set.size === 0) rooms.delete(currentRoom);
    }
  };

  socket.on("data", (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    const { messages, remaining } = decodeFrames(pending);
    pending = remaining;

    for (const frame of messages) {
      if (frame.close) {
        cleanup();
        socket.end();
        return;
      }
      if (!frame.text) continue;
      try {
        const msg = JSON.parse(frame.text);
        if (msg.type === "join" && msg.room) {
          cleanup();
          currentRoom = String(msg.room).trim();
          if (!rooms.has(currentRoom)) rooms.set(currentRoom, new Set());
          const set = rooms.get(currentRoom);
          set.add(socket);

          for (const peer of set) {
            if (peer !== socket) {
              sendFrame(
                peer,
                JSON.stringify({
                  type: "peer-joined",
                  room: currentRoom,
                  senderFingerprint: msg.senderFingerprint,
                  senderName: msg.senderName,
                })
              );
            }
          }
        } else if (currentRoom && rooms.has(currentRoom)) {
          for (const peer of rooms.get(currentRoom)) {
            if (peer !== socket) {
              sendFrame(peer, frame.text);
            }
          }
        }
      } catch {
        // Ignore non-JSON frames
      }
    }
  });

  socket.on("close", cleanup);
  socket.on("error", cleanup);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Zirla Local Signaling Node listening on ws://0.0.0.0:${PORT}`);
});
