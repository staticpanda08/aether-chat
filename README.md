# AETHER Chat

Self-hosted, end-to-end encrypted (E2EE) messaging and WebRTC voice calling app built with **React**, **Vite**, **Express**, **Socket.IO**, **SQLite**, and the browser-native **Web Crypto API**.

AETHER provides two modes in one app:

- **AETHER Secure** — Ephemeral, RAM-only 1-to-1 tunnels and passcode-protected group chats. Nothing is written to disk, and all messages/keys are erased when a chat terminates or disconnects.
- **AETHER Open** — Persistent, WhatsApp-style messaging with account registration, contact requests (with a Request Box), WebRTC voice calling, encrypted media sharing, and per-chat settings (mute, pin, custom alias, block, search, export, clear history, and full server trace wipe).

---

## Features

- **True Browser-Side E2EE (Zero External Crypto Dependencies)**
  - **Key exchange**: ECDH `P-256` + `HKDF-SHA-256`
  - **Message & media cipher**: `AES-256-GCM` with fresh random 96-bit IV per message/file
  - **Safety Numbers**: 24-hex-character SHA-256 fingerprints to verify keys out-of-band
  - **AETHER Open key storage**: Private keys are wrapped in the browser with `PBKDF2-SHA-256` (250,000 iterations) before storing on the server, and unlocked strictly in RAM on login
  - **AETHER Secure groups**: Keys derived locally from `groupId + groupPasscode` via `PBKDF2-SHA-256` (200,000 iterations)
- **Encrypted Media Sharing**
  - Send images (with click-to-zoom lightbox), videos, audio, and arbitrary files via paperclip, drag-and-drop, or clipboard paste
  - **AETHER Open** (up to 15 MB): File bytes and metadata (filename, MIME type, size, caption) are encrypted client-side and stored as opaque UUID `.bin` blobs under `uploads/`, gated by per-session `X-Aether-Token` auth
  - **AETHER Secure** (up to 10 MB): Encrypted media relayed strictly in RAM over Socket.IO with zero disk writes
- **WebRTC Peer-to-Peer Voice Calling (AETHER Open)**
  - Encrypted in transit via DTLS-SRTP directly between browsers
  - Global incoming call overlay, mute/minimize controls, floating mini call bar, and persistent call logs
- **Per-Chat Settings Panel (AETHER Open)**
  - Custom alias, live in-chat message search, mute notifications/call ring, pin to top, export (`.txt` / `.json`)
  - Server-enforced block/unblock (blocks messages & calls, hides online status)
  - Clear chat history (deletes messages & media blobs, keeps contact)
  - **Delete all & wipe server trace** (deletes messages, media `.bin` blobs, contact, settings, runs SQLite `WAL checkpoint + VACUUM`, and scrubs matching log lines)
- **Dual HTTP + HTTPS Server**
  - Auto-generates a self-signed TLS certificate (covering `localhost`, `127.0.0.1`, and all detected LAN IPv4 addresses) via `selfsigned` so `getUserMedia` and Web Crypto work across LAN devices

---

## Quick Start

### Prerequisites
- **Node.js 18+** and **npm**
- On Linux, native build tools may be needed for `bcrypt` / `better-sqlite3` if prebuilt binaries aren't available (e.g., `build-essential python3` on Debian/Ubuntu)

### One-Command Startup (Linux / macOS)
```bash
git clone https://github.com/staticpanda08/aether-chat.git
cd aether-chat
chmod +x start_aether.sh && ./start_aether.sh
```
To force a frontend rebuild after pulling updates:
```bash
./start_aether.sh --rebuild
```

### One-Click Startup (Windows)
Double-click `Start_AETHER.bat` — it automatically installs dependencies, builds the frontend if missing, and launches the server.

### Manual Setup
```bash
npm run setup
npm start
```

---

## Accessing the App

On boot, the server prints all available local and network URLs:

- **Same computer**: `http://localhost:3210` (or `https://localhost:3211`)
- **Other devices on Wi-Fi / LAN**: `https://<YOUR_LAN_IP>:3211` *(accept the self-signed certificate warning once in the browser — HTTPS is required for Web Crypto and microphone access on non-localhost origins)*

### Environment Variables
| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3210` | HTTP server port |
| `HTTPS_PORT` | `3211` | HTTPS server port (recommended for LAN/mobile) |

Example on Linux:
```bash
PORT=8080 HTTPS_PORT=8443 ./start_aether.sh
```

---

## Optional: Run as a Linux `systemd` Service

Create `/etc/systemd/system/aether.service`:

```ini
[Unit]
Description=AETHER Chat Server
After=network.target

[Service]
Type=simple
WorkingDirectory=/path/to/aether-chat
ExecStart=/path/to/aether-chat/start_aether.sh
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

Then enable and start it:
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now aether
```

---

## Security & Privacy Notes

- **What's protected**: Message contents, filenames, MIME types, captions, and media bytes are encrypted in the browser with `AES-256-GCM` before leaving the device. Passive network sniffers, TLS-terminating tunnels (like ngrok), and database dumps cannot read your messages or media.
- **Residual tunnel caveat**: If using a TLS-terminating proxy (like ngrok), the proxy can still see login authentication traffic and metadata (usernames, timestamps, call events). Compare **Safety Numbers** in Chat Settings out-of-band to defend against active key-swapping, and prefer peer-to-peer VPNs like **Tailscale** over public tunnels.
- **Ignored runtime files**: `aether_open.db*`, `certs/`, `uploads/`, `public/`, `*.log`, and `node_modules/` are excluded via `.gitignore` so private data and TLS keys are never committed.

---

## Project Structure

```text
aether-chat/
├── server.js               # Express + Socket.IO server, E2EE relay, WebRTC signaling, encrypted media API
├── database.js             # SQLite schema & migrations (users, contacts, messages, chat_settings, media_files)
├── start_aether.sh         # One-command Linux/macOS setup & startup script
├── Start_AETHER.bat        # One-click Windows setup & startup script
├── package.json            # Root scripts & server dependencies
└── frontend/               # React + Vite frontend
    └── src/
        ├── crypto/e2ee.js  # Web Crypto API E2EE utilities (ECDH, HKDF, PBKDF2, AES-256-GCM)
        ├── OpenCallContext.jsx
        ├── StoreContext.jsx
        ├── components/
        │   ├── EncryptedMediaBubble.jsx
        │   ├── OpenCallOverlay.jsx
        │   └── OpenChatSettingsPanel.jsx
        └── pages/
            ├── LandingPage.jsx
            ├── OpenAuth.jsx / OpenDashboard.jsx / OpenChat.jsx
            └── SecureAuth.jsx / SecureDashboard.jsx / SecureChat.jsx
```

---

## License

ISC
