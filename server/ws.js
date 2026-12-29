// @ts-check
// A minimal WebSocket server (RFC 6455) for Twilio ConversationRelay: text frames,
// ping/pong and close. Zero dependencies. Messages are JSON text and small.
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_MESSAGE = 1 << 20; // 1 MB is far more than any ConversationRelay message

export function acceptKey(key) {
  return createHash("sha1").update(key + GUID).digest("base64");
}

/** Encode one unmasked server frame. */
export function encodeFrame(payload, opcode = 0x1) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), "utf8");
  const len = data.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, data]);
}

/**
 * Parse as many complete frames as the buffer holds.
 * @returns {{frames: {fin: boolean, opcode: number, payload: Buffer}[], rest: Buffer}}
 */
export function decodeFrames(buf) {
  const frames = [];
  let off = 0;
  while (buf.length - off >= 2) {
    const b0 = buf[off], b1 = buf[off + 1];
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f, pos = off + 2;
    if (len === 126) { if (buf.length - pos < 2) break; len = buf.readUInt16BE(pos); pos += 2; }
    else if (len === 127) { if (buf.length - pos < 8) break; const big = buf.readBigUInt64BE(pos); if (big > BigInt(MAX_MESSAGE)) throw new Error("frame too large"); len = Number(big); pos += 8; }
    if (len > MAX_MESSAGE) throw new Error("frame too large");
    const maskLen = masked ? 4 : 0;
    if (buf.length - pos < maskLen + len) break;
    const mask = masked ? buf.subarray(pos, pos + 4) : null;
    pos += maskLen;
    const payload = Buffer.from(buf.subarray(pos, pos + len));
    if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    frames.push({ fin: (b0 & 0x80) !== 0, opcode: b0 & 0x0f, payload });
    off = pos + len;
  }
  return { frames, rest: buf.subarray(off) };
}

/** One open connection. Emits "message" (string) and "close". */
export class Socket extends EventEmitter {
  constructor(sock) {
    super();
    this.sock = sock;
    this.open = true;
    let buf = Buffer.alloc(0);
    let parts = [];
    sock.on("data", chunk => {
      buf = Buffer.concat([buf, chunk]);
      let out;
      try { out = decodeFrames(buf); } catch { this.close(1009); return; }
      buf = out.rest;
      for (const f of out.frames) {
        if (f.opcode === 0x8) { this.close(1000); return; }
        if (f.opcode === 0x9) { sock.write(encodeFrame(f.payload, 0xA)); continue; }
        if (f.opcode === 0xA) continue;
        if (f.opcode === 0x1 || f.opcode === 0x0) {
          parts.push(f.payload);
          if (f.fin) { const msg = Buffer.concat(parts).toString("utf8"); parts = []; this.emit("message", msg); }
        }
      }
    });
    sock.on("close", () => { if (this.open) { this.open = false; this.emit("close"); } });
    sock.on("error", () => sock.destroy());
  }

  send(obj) {
    if (!this.open) return;
    this.sock.write(encodeFrame(typeof obj === "string" ? obj : JSON.stringify(obj)));
  }

  close(code = 1000) {
    if (!this.open) return;
    this.open = false;
    const b = Buffer.alloc(2); b.writeUInt16BE(code);
    try { this.sock.end(encodeFrame(b, 0x8)); } catch { /* already gone */ }
    this.emit("close");
  }
}

/**
 * Handle an HTTP "upgrade" event. Returns the Socket, or null if refused.
 * @param {import("node:http").IncomingMessage} req
 * @param {import("node:stream").Duplex} sock
 */
export function upgrade(req, sock) {
  const key = req.headers["sec-websocket-key"];
  if (!key || String(req.headers.upgrade).toLowerCase() !== "websocket") {
    sock.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    return null;
  }
  sock.write(["HTTP/1.1 101 Switching Protocols", "Upgrade: websocket", "Connection: Upgrade", `Sec-WebSocket-Accept: ${acceptKey(key)}`, "", ""].join("\r\n"));
  return new Socket(sock);
}
