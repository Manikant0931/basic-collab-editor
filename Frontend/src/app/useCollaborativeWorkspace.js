import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SocketIOProvider } from "y-socket.io";
import * as Y from "yjs";

export const ROOT_FILE_ID = "main";
const FILES_MAP = "ideFiles";

export function languageForFilename(name) {
  const extension = name.split(".").pop()?.toLowerCase();
  const languages = {
    c: "c",
    cpp: "cpp",
    cs: "csharp",
    css: "css",
    go: "go",
    html: "html",
    java: "java",
    js: "javascript",
    jsx: "javascript",
    json: "json",
    md: "markdown",
    php: "php",
    py: "python",
    rs: "rust",
    sh: "shell",
    sql: "sql",
    ts: "typescript",
    tsx: "typescript",
    txt: "plaintext",
    xml: "xml",
    yaml: "yaml",
    yml: "yaml",
  };
  return languages[extension] || "plaintext";
}

function makeId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
}

function readFiles(fileMap) {
  return Array.from(fileMap.entries(), ([id, item]) => ({ ...item, id })).sort(
    (left, right) => left.name.localeCompare(right.name),
  );
}

function encodeUpdate(update) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < update.length; i += chunkSize) {
    binary += String.fromCharCode(...update.subarray(i, i + chunkSize));
  }
  return `b64:${btoa(binary)}`;
}

function decodeUpdate(raw) {
  if (raw.startsWith("b64:")) {
    const binary = atob(raw.slice(4));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  return Uint8Array.from(JSON.parse(raw));
}

export function useCollaborativeWorkspace(
  access,
  room,
  onSameIdentityJoin,
  onConnectionError,
) {
  const roomKey = access?.roomId || "";
  const ydoc = useMemo(() => new Y.Doc(), [roomKey]);
  const [files, setFiles] = useState([]);
  const [users, setUsers] = useState([]);
  const [connection, setConnection] = useState("connecting");
  const [synced, setSynced] = useState(false);
  const [saveState, setSaveState] = useState("saved");
  const saveTimer = useRef(null);
  const identityJoinHandler = useRef(onSameIdentityJoin);
  identityJoinHandler.current = onSameIdentityJoin;
  const connectionErrorHandler = useRef(onConnectionError);
  connectionErrorHandler.current = onConnectionError;

  useEffect(() => {
    if (!roomKey) return undefined;
    const storageKey = `browser-ide:${room}:${roomKey}`;
    try {
      const cached = window.localStorage.getItem(storageKey);
      if (cached) Y.applyUpdate(ydoc, decodeUpdate(cached));
    } catch {
      window.localStorage.removeItem(storageKey);
    }

    const persist = () => {
      setSaveState("saving");
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        try {
          window.localStorage.setItem(
            storageKey,
            encodeUpdate(Y.encodeStateAsUpdate(ydoc)),
          );
          setSaveState("saved");
        } catch {
          setSaveState("error");
        }
      }, 350);
    };

    ydoc.on("update", persist);
    return () => {
      ydoc.off("update", persist);
      window.clearTimeout(saveTimer.current);
    };
  }, [roomKey, room, ydoc]);

  useEffect(() => {
    if (!access?.username || !access.roomId || !access.token) return undefined;

    const fileMap = ydoc.getMap(FILES_MAP);
    const updateFiles = () => setFiles(readFiles(fileMap));
    if (!fileMap.has(ROOT_FILE_ID)) {
      fileMap.set(ROOT_FILE_ID, {
        name: "main.js",
        type: "file",
        parentId: null,
        language: "javascript",
      });
    }
    updateFiles();
    fileMap.observe(updateFiles);

    const provider = new SocketIOProvider("/", access.roomId, ydoc, {
      autoConnect: true,
      resyncInterval: 5000,
      auth: { token: access.token, roomId: access.roomId },
    });
    const seenSessions = new Set([access.sessionId]);
    let initialPresenceReceived = false;
    const updateUsers = () => {
      const nextUsers = Array.from(provider.awareness.getStates().entries())
        .filter(([, state]) => state.user?.username?.trim())
        .map(([clientId, state]) => ({
          username: state.user.username.trim(),
          identityId: state.user.identityId,
          sessionId: state.user.sessionId,
          clientId,
          isLocal: state.user.sessionId === access.sessionId,
        }));
      if (initialPresenceReceived) {
        nextUsers.forEach((user) => {
          if (seenSessions.has(user.sessionId)) return;
          seenSessions.add(user.sessionId);
          if (
            user.identityId === access.identityId &&
            user.sessionId !== access.sessionId
          ) {
            identityJoinHandler.current?.(user.username);
          }
        });
      } else {
        nextUsers.forEach((user) => seenSessions.add(user.sessionId));
        initialPresenceReceived = true;
      }
      setUsers(nextUsers);
    };
    const handleStatus = ({ status }) => setConnection(status);
    const handleSynced = (nextSynced) => setSynced(nextSynced);
    const handleConnectError = (error) => {
      setConnection("disconnected");
      if (/credentials|token/i.test(error?.message || "")) {
        connectionErrorHandler.current?.(
          "Session expired or credentials rejected. Reload to rejoin the room.",
        );
      }
    };

    provider.awareness.setLocalStateField("user", {
      username: access.username,
      identityId: access.identityId,
      sessionId: access.sessionId,
    });
    provider.awareness.on("change", updateUsers);
    provider.on("status", handleStatus);
    provider.on("synced", handleSynced);
    provider.socket?.on("connect_error", handleConnectError);
    setConnection("connecting");
    setSynced(Boolean(provider.synced));
    updateUsers();

    const handleBeforeUnload = () => {
      provider.awareness.setLocalStateField("user", null);
    };
    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      fileMap.unobserve(updateFiles);
      provider.awareness.off("change", updateUsers);
      provider.off("status", handleStatus);
      provider.off("synced", handleSynced);
      provider.socket?.off("connect_error", handleConnectError);
      provider.destroy();
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [access, room, ydoc]);

  const getText = useCallback(
    (fileId) =>
      ydoc.getText(fileId === ROOT_FILE_ID ? "monaco" : `ide-file:${fileId}`),
    [ydoc],
  );

  const createFile = useCallback(
    (name, parentId = null) => {
      const id = makeId();
      ydoc.getMap(FILES_MAP).set(id, {
        name,
        type: "file",
        parentId,
        language: languageForFilename(name),
      });
      return id;
    },
    [ydoc],
  );

  const createFolder = useCallback(
    (name, parentId = null) => {
      const id = makeId();
      ydoc.getMap(FILES_MAP).set(id, { name, type: "folder", parentId });
      return id;
    },
    [ydoc],
  );

  const renameItem = useCallback(
    (item, name) => {
      const next = { ...item, name };
      if (item.type === "file") next.language = languageForFilename(name);
      ydoc.getMap(FILES_MAP).set(item.id, next);
    },
    [ydoc],
  );

  const deleteItem = useCallback(
    (itemId) => {
      const fileMap = ydoc.getMap(FILES_MAP);
      const removeBranch = (id) => {
        const descendants = readFiles(fileMap).filter(
          (item) => item.parentId === id,
        );
        descendants.forEach((item) => removeBranch(item.id));
        const item = fileMap.get(id);
        if (item?.type === "file") {
          const text = getText(id);
          text.delete(0, text.length);
        }
        if (id !== ROOT_FILE_ID) fileMap.delete(id);
      };
      removeBranch(itemId);
    },
    [getText, ydoc],
  );

  const saveNow = useCallback(() => {
    if (!roomKey) return;
    try {
      window.localStorage.setItem(
        `browser-ide:${room}:${roomKey}`,
        encodeUpdate(Y.encodeStateAsUpdate(ydoc)),
      );
      setSaveState("saved");
    } catch {
      setSaveState("error");
    }
  }, [roomKey, room, ydoc]);

  return {
    ydoc,
    files,
    users,
    connection,
    synced,
    saveState,
    getText,
    createFile,
    createFolder,
    renameItem,
    deleteItem,
    saveNow,
  };
}
