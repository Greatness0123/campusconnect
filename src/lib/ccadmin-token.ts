import { createHmac, timingSafeEqual } from "node:crypto";

const TOKEN_SECRET = process.env.CCADMIN_TOKEN_SECRET || "campusprints-ccadmin-hmac-salt-v1";

function safeEqual(a: string, b: string) {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}

export function verifyCcAdminToken(token: string | null | undefined): boolean {
  if (!token) return false;
  const separator = token.indexOf(".");
  if (separator <= 0) return false;
  const expiry = token.slice(0, separator);
  const signature = token.slice(separator + 1);
  if (!/^\d+$/.test(expiry)) return false;
  const expected = createHmac("sha256", TOKEN_SECRET).update(`ccadmin:${expiry}`).digest("hex");
  return safeEqual(signature, expected) && Number(expiry) > Date.now();
}