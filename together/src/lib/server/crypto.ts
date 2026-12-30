import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { must } from "./env";

// AES-256-GCM. The connection id is bound as additional data, so a ciphertext copied to another row will not decrypt.
// TOKEN_ENCRYPTION_KEY is "<id>:<base64 32 bytes>", optionally followed by ",<old id>:<old key>" while rotating.
function keys() {
  return must("TOKEN_ENCRYPTION_KEY").split(",").map((p) => {
    const i = p.indexOf(":"), id = p.slice(0, i).trim(), key = Buffer.from(p.slice(i + 1).trim(), "base64");
    if (i < 1 || key.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must look like k1:<base64 of 32 bytes>");
    return { id, key };
  });
}
export function encrypt(plain: string, context: string) {
  const { id, key } = keys()[0], iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", id, iv.toString("base64"), c.getAuthTag().toString("base64"), body.toString("base64")].join(".");
}
export function decrypt(token: string, context: string) {
  const [v, id, iv, tag, body] = token.split("."), k = keys().find((x) => x.id === id);
  if (v !== "v1" || !k) throw new Error("Unknown encryption key");
  const d = createDecipheriv("aes-256-gcm", k.key, Buffer.from(iv, "base64"), { authTagLength: 16 });
  d.setAAD(Buffer.from(context)); d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
}
export const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
export const randomToken = () => randomBytes(32).toString("base64url");
export function safeEqual(a: string, b: string) { const x = createHash("sha256").update(a).digest(), y = createHash("sha256").update(b).digest(); return timingSafeEqual(x, y); }
