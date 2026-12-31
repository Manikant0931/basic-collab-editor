# Basic Real-Time Collaborative Code Editor

**Author:** Manikant Mishra

[![Live Demo](https://shields.io)](https://basic-collab-editor.vercel.app)
[![React](https://shields.io)](https://react.dev)
[![Node.js](https://shields.io)](https://nodejs.org)
[![Docker](https://shields.io)](https://docker.com)
[![AWS ECS](https://shields.io)](https://amazon.com)

A lightweight collaborative web application for editing and executing code in real time with a React frontend and a Node.js backend. Designed to run locally and deploy seamlessly using Docker and AWS ECS.

---

## Overview

This application combines:
- **Frontend:** React + Vite with Monaco Editor
- **Backend:** Node.js + Express serving production assets & APIs
- **Real-time Sync:** Socket.IO + Yjs (`y-socket.io`) CRDT document synchronization
- **Code Execution:** Sandboxed Web Workers, iframes, and Wandbox API integration
- **Deployment:** Multi-stage Docker builds hosted on AWS ECS & Fargate

---

## System & Execution Workflow

```mermaid
flowchart TD
    subgraph Client ["Browser Client (React + Vite)"]
        UI[Monaco Code Editor]
        YJS[Yjs CRDT Document]
        Worker[Disposable Web Worker<br/><i>JavaScript Execution</i>]
        Iframe[Sandboxed Preview Iframe<br/><i>HTML / CSS Preview</i>]
    end

    subgraph Server ["Backend (Node.js + Express)"]
        Auth[Room Auth & HMAC Token Derivation]
        Socket[Socket.IO + y-socket.io Server]
        Static[Static Production Build]
    end

    External[Wandbox API<br/><i>Python, C++, Java, Go, Rust, etc.</i>]

    UI <-->|Local State Sync| YJS
    YJS <-->|WebSocket Sync| Socket
    UI -->|1. Credentials| Auth
    Auth -->|2. Short-lived Token| Socket
    
    UI -->|Run JS| Worker
    UI -->|Preview HTML/CSS| Iframe
    UI -->|Run Compiled/Other Langs| External
```

---

## Features

- **Real-Time Multi-User Collaboration:** Conflict-free shared editing via Yjs and Socket.IO.
- **Zero-Database Room Isolation:** Deterministic private room IDs derived from room name, username, and password.
- **In-Browser Code Execution & Preview:** Run JavaScript in Web Workers, preview HTML/CSS in sandboxed iframes, and compile 10+ languages via Wandbox.
- **Unified Production Build:** Express serves the compiled Vite frontend alongside WebSockets.
- **Health Monitoring:** Built-in `/health` endpoint for load balancer and container checks.

---

## Tech Stack

| Layer            | Technology          |
| ---------------- | ------------------- |
| Frontend         | React, Vite         |
| Code Editor      | Monaco Editor       |
| Backend          | Node.js, Express.js |
| Real-time Sync   | Socket.IO           |
| Collaboration    | Yjs, y-socket.io    |
| Containerization | Docker              |
| Cloud Platform   | AWS ECS, Fargate    |
| Monitoring       | Amazon CloudWatch   |
| HTTPS            | AWS ALB / ACM       |

---

## Project Structure

```text
project-root/
├── dockerfile
├── readme.md
├── Frontend/
│   ├── package.json
│   ├── src/
│   └── public/
├── Backend/
│   ├── server.js
│   ├── package.json
│   └── public/
├── .gitignore
├── .dockerignore
└── aws-setup.pdf
```

---

## Room Access & Security

- **Stateless Credentials:** Joining a room requires a username and room password; there are no user accounts or stored passwords. The backend derives a private room ID from the room name, normalized username, and exact password.
- **Deterministic Isolation:** The same username and password reopen the same room and identity. A different password opens an isolated room. Passwords are sent only to the backend over HTTPS in production and are never placed in invite URLs or Yjs presence.
- **Token Signing:** The backend signs short-lived socket access tokens with `ROOM_AUTH_SECRET`. Set one stable secret of at least 32 bytes across every backend instance. If it changes, existing room IDs and tokens cannot be recovered.

### Local Secret Setup (PowerShell)

Generate a random 32-byte hex secret once:
```powershell
[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
```

Set it and start the backend from `Backend/`:
```powershell
\$env:ROOM_AUTH_SECRET = "<the same generated value>"
\$env:PORT = "3000"
npm run dev
```

> **Production Note:** For AWS ECS, provide the same `ROOM_AUTH_SECRET` to all tasks through **AWS Secrets Manager**. Never commit secrets into images, source code, or `.env` files.

---

## Browser Execution & Preview

- **JavaScript (`Web Worker`):** Runs in a disposable browser Web Worker. Captures console output, supports `async/await`, and terminates after 5 seconds or when **Stop** is clicked.
- **Multi-Language (`Wandbox`):** TypeScript, Python, Java, C, C++, C#, Go, PHP, Rust, shell, and SQL execute via [Wandbox](https://wandbox.org). Hosted runs send only the active file's source to `wandbox.org` (not written to the shared Yjs document) with a 45-second timeout.
- **Web Preview (`Sandboxed Iframe`):** HTML and CSS render in a sandboxed iframe with an opaque origin and a heartbeat watchdog. Relative linked CSS and classic JS files resolve from the shared workspace tree. Network connections and form submissions are blocked by policy.
- **Document Formats:** JSON, Markdown, plain text, XML, and YAML are supported as editable formats.
- **Shortcut:** Press `Ctrl+Enter` to run or preview the active file locally.

> **Security Caveat:** Browser Workers and sandboxed frames hide common network/storage APIs, but they are not complete security boundaries against resource-exhaustion attacks. Do not treat this feature as a secure sandbox for untrusted/hostile code.

---

## Run Locally

### Prerequisites
- Node.js & npm
- Docker Desktop

### 1. Local Node Setup
From `Backend/`:
```bash
npm install
npm start
```
*(Ensure `ROOM_AUTH_SECRET` is set first. Defaults to `http://localhost:3000`.)*

### 2. Frontend Testing & Linting
From `Frontend/`:
```bash
npm test
npm run lint
npm run build
```

### 3. Docker Build & Run
From the project root:
```bash
docker build -t collab-editor:latest .

docker run -d --name collab-editor-test -p 8080:80 \
  -e ROOM_AUTH_SECRET="\${ROOM_AUTH_SECRET:?Set ROOM_AUTH_SECRET first}" \
  collab-editor:latest
```
Access the app at `http://localhost:8080` and verify health at `http://localhost:8080/health`.

---

## Health Endpoint

```http
GET /health
```
**Response (`200 OK`):**
```json
{
  "message": "ok",
  "success": true
}
```

---

## Docker & AWS Deployment Pipeline

```mermaid
flowchart LR
    Code[Source Code] --> Build[Multi-Stage Docker Build<br/><i>Vite Build → Express Public</i>]
    Build --> ECR[Push Image to<br/>Amazon ECR]
    ECR --> Task[Update ECS<br/>Task Definition]
    Secrets[AWS Secrets Manager<br/><i>ROOM_AUTH_SECRET</i>] -.-> Task
    Task --> Fargate[Deploy Service on<br/>AWS ECS Fargate]
    Fargate --> ALB[AWS ALB + ACM HTTPS<br/><i>/health Check & WebSockets</i>]
```

### Multi-Stage Dockerfile Overview

```dockerfile
# Stage 1: Build the Frontend
FROM node:20-alpine AS frontend-builder
COPY ./Frontend /app
WORKDIR /app
RUN npm install && npm run build

# Stage 2: Build the Backend
FROM node:20-alpine
COPY ./Backend /app
WORKDIR /app
RUN npm install
COPY --from=frontend-builder /app/dist /app/public

EXPOSE 80
CMD ["node", "server.js"]
```

### Port Configuration
The backend automatically switches between port `3000` (local development) and port `80` (`NODE_ENV=production` inside Docker/ECS):

```js
const PORT =
  process.env.PORT || (process.env.NODE_ENV === "production" ? 80 : 3000);
httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`Server is running on port ${PORT}`);
});
```

---

## Production Security Checklist

- [x] Restrict Socket.IO CORS origins to trusted frontend domains.
- [x] Validate authentication and authorization for collaboration rooms.
- [x] Keep production secrets out of source control.
- [x] Inject `ROOM_AUTH_SECRET` via AWS Secrets Manager.
- [x] Confirm WebSocket sticky sessions / connectivity through AWS ALB and `/health` checks.

---

## License & Contact

This project is intended for internal or educational use unless otherwise specified in a separate project license.

**Maintainer:** Manikant Mishra
