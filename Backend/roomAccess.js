import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

const TOKEN_LIFETIME_MS = 8 * 60 * 60 * 1000;

export function createRoomAccessService(
  secret,
  { now = Date.now, createSessionId = randomUUID } = {},
) {
  if (typeof secret !== "string" || Buffer.byteLength(secret) < 32) {
    throw new Error("ROOM_AUTH_SECRET must be at least 32 bytes.");
  }

  function createAccess({ room, username, password }) {
    if (typeof room !== "string" || !room.trim() || room.trim().length > 64) {
      throw new Error("Room name must be between 1 and 64 characters.");
    }
    if (
      typeof username !== "string" ||
      !username.trim() ||
      username.trim().length > 32
    ) {
      throw new Error("Username must be between 1 and 32 characters.");
    }
    if (
      typeof password !== "string" ||
      !password.trim() ||
      password.length > 256
    ) {
      throw new Error("Password must be between 1 and 256 characters.");
    }

    const displayName = username.trim().normalize("NFKC");
    const canonicalName = displayName.toLowerCase();
    const canonicalRoom = room.trim().normalize("NFKC").toLowerCase();
    const roomId = digest(
      secret,
      `room-v1\0${canonicalRoom}\0${password}`,
    );
    const identityId = digest(
      secret,
      `identity-v1\0${roomId}\0${canonicalName}`,
    );
    const sessionId = createSessionId();
    const expiresAt = now() + TOKEN_LIFETIME_MS;
    const payload = encode({
      roomId,
      identityId,
      username: displayName,
      sessionId,
      expiresAt,
    });
    const token = `${payload}.${sign(secret, payload)}`;

    return {
      roomId,
      identityId,
      sessionId,
      username: displayName,
      token,
      expiresAt,
    };
  }

  function verifyAccess(token, requestedRoomId) {
    if (typeof token !== "string" || typeof requestedRoomId !== "string") {
      throw new Error("Invalid room access token.");
    }
    const parts = token.split(".");
    if (parts.length !== 2) throw new Error("Invalid room access token.");

    const [payload, signature] = parts;
    const expected = Buffer.from(sign(secret, payload));
    const supplied = Buffer.from(signature);
    if (
      expected.length !== supplied.length ||
      !timingSafeEqual(expected, supplied)
    ) {
      throw new Error("Invalid room access token.");
    }

    let claims;
    try {
      claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    } catch {
      throw new Error("Invalid room access token.");
    }
    if (
      claims.roomId !== requestedRoomId ||
      typeof claims.identityId !== "string" ||
      typeof claims.username !== "string" ||
      typeof claims.sessionId !== "string" ||
      !Number.isSafeInteger(claims.expiresAt) ||
      claims.expiresAt <= now()
    ) {
      throw new Error("Invalid room access token.");
    }
    return claims;
  }

  return { createAccess, verifyAccess };
}

function digest(secret, value) {
  return createHmac("sha256", secret).update(value).digest("base64url");
}

function sign(secret, payload) {
  return createHmac("sha256", secret)
    .update(`token-v1\0${payload}`)
    .digest("base64url");
}

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}
