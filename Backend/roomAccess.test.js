import assert from "node:assert/strict";
import test from "node:test";
import { createRoomAccessService } from "./roomAccess.js";

const SECRET = "test-secret-that-is-at-least-thirty-two-bytes";

test("same credentials produce the same identity and room across sessions", () => {
  let session = 0;
  const access = createRoomAccessService(SECRET, {
    createSessionId: () => `session-${++session}`,
  });

  const first = access.createAccess({
    room: "Monaco",
    username: " Alice ",
    password: "shared passphrase",
  });
  const second = access.createAccess({
    room: "monaco",
    username: "alice",
    password: "shared passphrase",
  });

  assert.equal(first.roomId, second.roomId);
  assert.equal(first.identityId, second.identityId);
  assert.notEqual(first.sessionId, second.sessionId);
  assert.notEqual(first.token, second.token);
});

test("different passwords derive isolated rooms", () => {
  const access = createRoomAccessService(SECRET);
  const correct = access.createAccess({
    room: "monaco",
    username: "alice",
    password: "first password",
  });
  const different = access.createAccess({
    room: "monaco",
    username: "alice",
    password: "different password",
  });

  assert.notEqual(correct.roomId, different.roomId);
  assert.notEqual(correct.identityId, different.identityId);
});

test("different usernames with the same room and password share the room with distinct identities", () => {
  const access = createRoomAccessService(SECRET);
  const alice = access.createAccess({
    room: "monaco",
    username: "alice",
    password: "shared passphrase",
  });
  const bob = access.createAccess({
    room: "Monaco",
    username: "Bob",
    password: "shared passphrase",
  });

  assert.equal(alice.roomId, bob.roomId);
  assert.notEqual(alice.identityId, bob.identityId);
  assert.notEqual(alice.sessionId, bob.sessionId);
});

test("validates tokens against their requested room and expiry", () => {
  let currentTime = 1_000;
  const access = createRoomAccessService(SECRET, { now: () => currentTime });
  const credentials = access.createAccess({
    room: "monaco",
    username: "alice",
    password: "shared passphrase",
  });

  assert.equal(
    access.verifyAccess(credentials.token, credentials.roomId).identityId,
    credentials.identityId,
  );
  assert.throws(
    () => access.verifyAccess(credentials.token, "another-room"),
    /Invalid room access token/,
  );
  assert.throws(
    () => access.verifyAccess(`${credentials.token}x`, credentials.roomId),
    /Invalid room access token/,
  );

  currentTime = credentials.expiresAt;
  assert.throws(
    () => access.verifyAccess(credentials.token, credentials.roomId),
    /Invalid room access token/,
  );
});

test("rejects incomplete credentials and weak server secrets", () => {
  assert.throws(() => createRoomAccessService("short"), /at least 32 bytes/);
  const access = createRoomAccessService(SECRET);
  assert.throws(
    () =>
      access.createAccess({ room: "monaco", username: "alice", password: " " }),
    /Password must be/,
  );
});
