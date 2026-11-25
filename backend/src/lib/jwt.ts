import { SignJWT, jwtVerify } from "jose";
import { nowSec } from "../env";

export interface AccessClaims {
  sub: string;
  sid: string;
}

function key(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function signAccessToken(
  secret: string,
  claims: AccessClaims,
  ttlSeconds: number,
): Promise<string> {
  return new SignJWT({ sid: claims.sid })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(claims.sub)
    .setIssuedAt()
    .setExpirationTime(nowSec() + ttlSeconds)
    .sign(key(secret));
}

export async function verifyAccessToken(
  secret: string,
  token: string,
): Promise<AccessClaims | null> {
  try {
    const { payload } = await jwtVerify(token, key(secret), { algorithms: ["HS256"] });
    const sid = payload["sid"];
    if (typeof payload.sub !== "string" || typeof sid !== "string") return null;
    return { sub: payload.sub, sid };
  } catch {
    return null;
  }
}
