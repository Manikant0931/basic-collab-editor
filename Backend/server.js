import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { YSocketIO } from "y-socket.io/dist/server";
import { createRoomAccessService } from "./roomAccess.js";

const roomAuthSecret = process.env.ROOM_AUTH_SECRET;
if (!roomAuthSecret) {
  throw new Error(
    "ROOM_AUTH_SECRET is required to start the collaboration server.",
  );
}
const roomAccess = createRoomAccessService(roomAuthSecret);

const app = express();
app.use(express.json({ limit: "4kb" }));
if (!process.env.VERCEL) {
  app.use(express.static("public"));
}

const httpServer = createServer(app);

const io = new Server(httpServer, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
});

const yjsNamespace = io.of(/^\/yjs\|.*$/);
yjsNamespace.use((socket, next) => {
  try {
    const requestedRoom = socket.handshake.auth?.roomId;
    const namespaceRoom = socket.nsp.name.replace(/^\/yjs\|/, "");
    roomAccess.verifyAccess(socket.handshake.auth?.token, requestedRoom);
    if (namespaceRoom !== requestedRoom) {
      throw new Error("Token does not match the requested room.");
    }
    next();
  } catch {
    next(new Error("Room credentials are invalid."));
  }
});

const ySocketIO = new YSocketIO(io);
ySocketIO.initialize();

const ROOM_ACCESS_WINDOW_MS = 60_000;
const ROOM_ACCESS_MAX_ATTEMPTS = 20;
const roomAccessAttempts = new Map();

function checkRoomAccessRateLimit(req, res, next) {
  const now = Date.now();
  const key = req.ip || req.socket?.remoteAddress || "unknown";
  if (roomAccessAttempts.size > 1000) {
    for (const [entryKey, entry] of roomAccessAttempts) {
      if (entry.resetAt <= now) roomAccessAttempts.delete(entryKey);
    }
  }
  const current = roomAccessAttempts.get(key);
  if (!current || current.resetAt <= now) {
    roomAccessAttempts.set(key, {
      count: 1,
      resetAt: now + ROOM_ACCESS_WINDOW_MS,
    });
    return next();
  }
  if (current.count >= ROOM_ACCESS_MAX_ATTEMPTS) {
    return res
      .status(429)
      .json({ error: "Too many room join attempts. Please try again shortly." });
  }
  current.count += 1;
  return next();
}

app.post("/api/room-access", checkRoomAccessRateLimit, (req, res) => {
  try {
    res.status(200).json(roomAccess.createAccess(req.body));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get("/health", (req, res) => {
  res.status(200).json({
    message: "ok",
    success: true,
  });
});

const PORT =
  process.env.PORT || (process.env.NODE_ENV === "production" ? 80 : 3000);

if (!process.env.VERCEL) {
  httpServer.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
  });
}

export { httpServer, io };
export default httpServer;
