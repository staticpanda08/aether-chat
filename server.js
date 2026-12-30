const express = require('express');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { Server } = require('socket.io');
const selfsigned = require('selfsigned');

const app = express();
const io = new Server({
    maxHttpBufferSize: 20 * 1024 * 1024, // 20 MB for ephemeral E2EE media relay in AETHER Secure
    pingInterval: 20000,
    pingTimeout: 60000,
});

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : __dirname;
const MEDIA_DIR = path.join(DATA_DIR, 'uploads');
const DEBUG_LOG_PATH = path.join(DATA_DIR, 'server_debug.log');
const MEDIA_ID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_MEDIA_BYTES = 16 * 1024 * 1024; // ~15 MB plaintext + AES-GCM overhead
if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(MEDIA_DIR)) {
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
}

app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
});

app.use(express.static(path.join(__dirname, 'public')));

// ==========================================
// UPGRADED RAM ARCHITECTURE
// ==========================================
const activeUsers = {}; // socket.id -> user data
const usersById = {}; // NEW: userId -> socket.id (O(1) lookups)
const activePrivateChats = {};
const activeGroups = {}; // NEW: For ephemeral group rooms

// ==========================================
// AETHER OPEN ARCHITECTURE
// ==========================================
const bcrypt = require('bcrypt');
const db = require('./database');
const activeOpenUsers = {}; // socket.id -> { username, nickname, mediaToken }
const activeOpenTokens = {}; // mediaToken -> { socketId, username, nickname, lastActiveAt }
const activeOpenCalls = {}; // callId -> { callId, callerUsername, callerSocketId, calleeUsername, calleeSocketId, state, startedAt }
const OPEN_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours for seamless idle/mobile reconnect

setInterval(() => {
    const now = Date.now();
    for (const [token, entry] of Object.entries(activeOpenTokens)) {
        if (!entry.socketId && now - (entry.lastActiveAt || 0) > OPEN_SESSION_TTL_MS) {
            delete activeOpenTokens[token];
        }
    }
}, 30 * 60 * 1000).unref();

function deleteMediaFilesBetween(userA, userB) {
    const rows = db.prepare(
        'SELECT id FROM media_files WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)'
    ).all(userA, userB, userB, userA);

    for (const row of rows) {
        if (!MEDIA_ID_REGEX.test(row.id)) continue;
        const filePath = path.join(MEDIA_DIR, `${row.id}.bin`);
        try {
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch (err) {
            console.error('Failed deleting encrypted media blob:', err);
        }
    }

    const info = db.prepare(
        'DELETE FROM media_files WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)'
    ).run(userA, userB, userB, userA);
    return info.changes;
}

function getOpenUserSockets(username) {
    const sockets = [];
    for (const [sid, user] of Object.entries(activeOpenUsers)) {
        if (user.username === username) sockets.push(sid);
    }
    return sockets;
}

function isContactAccepted(userA, userB) {
    const row = db.prepare(
        "SELECT 1 FROM contacts WHERE ((user1 = ? AND user2 = ?) OR (user1 = ? AND user2 = ?)) AND status = 'ACCEPTED'"
    ).get(userA, userB, userB, userA);
    return !!row;
}

function findActiveCallForUser(username) {
    return Object.values(activeOpenCalls).find(
        c => c.callerUsername === username || c.calleeUsername === username
    );
}

function getChatSettings(userUsername, partnerUsername) {
    const row = db.prepare(
        'SELECT is_muted, is_blocked, is_pinned, alias, last_read_message_id FROM chat_settings WHERE user_username = ? AND partner_username = ?'
    ).get(userUsername, partnerUsername);
    return {
        isMuted: !!(row && row.is_muted),
        isBlocked: !!(row && row.is_blocked),
        isPinned: !!(row && row.is_pinned),
        alias: row && row.alias ? row.alias : '',
        lastReadMessageId: row && row.last_read_message_id ? row.last_read_message_id : 0,
    };
}

function getContactActivity(userUsername, partnerUsername, lastReadMessageId) {
    const latest = db.prepare(
        'SELECT id, timestamp FROM messages WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?) ORDER BY id DESC LIMIT 1'
    ).get(userUsername, partnerUsername, partnerUsername, userUsername);
    const unreadRow = db.prepare(
        'SELECT COUNT(*) AS count FROM messages WHERE sender_id = ? AND receiver_id = ? AND id > ?'
    ).get(partnerUsername, userUsername, lastReadMessageId || 0);
    return {
        lastMessageId: latest ? latest.id : 0,
        lastMessageAt: latest ? latest.timestamp : null,
        unreadCount: unreadRow ? unreadRow.count : 0,
    };
}

const ALLOWED_AVATAR_COLORS = new Set(['emerald', 'cyan', 'indigo', 'rose', 'amber', 'slate']);

function getUserProfile(username) {
    const row = db.prepare(`
        SELECT username, nickname, bio, avatar_color, show_online_status, send_read_receipts, show_typing, created_at
        FROM users WHERE username = ?
    `).get(username);
    if (!row) return null;
    return {
        username: row.username,
        nickname: row.nickname || '',
        bio: row.bio || '',
        avatarColor: ALLOWED_AVATAR_COLORS.has(row.avatar_color) ? row.avatar_color : 'emerald',
        showOnlineStatus: row.show_online_status !== 0,
        sendReadReceipts: row.send_read_receipts !== 0,
        showTyping: row.show_typing !== 0,
        createdAt: row.created_at,
    };
}

function getUserStats(username) {
    const contactsCount = db.prepare(
        "SELECT COUNT(*) AS c FROM contacts WHERE (user1 = ? OR user2 = ?) AND status = 'ACCEPTED'"
    ).get(username, username).c;
    const pendingRequests = db.prepare(
        "SELECT COUNT(*) AS c FROM contacts WHERE user2 = ? AND status = 'PENDING'"
    ).get(username).c;
    const messagesSent = db.prepare(
        'SELECT COUNT(*) AS c FROM messages WHERE sender_id = ?'
    ).get(username).c;
    const mutedCount = db.prepare(
        'SELECT COUNT(*) AS c FROM chat_settings WHERE user_username = ? AND is_muted = 1'
    ).get(username).c;
    const blockedCount = db.prepare(
        'SELECT COUNT(*) AS c FROM chat_settings WHERE user_username = ? AND is_blocked = 1'
    ).get(username).c;
    return { contactsCount, pendingRequests, messagesSent, mutedCount, blockedCount };
}

function deleteAllMediaFilesForUser(username) {
    const rows = db.prepare(
        'SELECT id FROM media_files WHERE sender_id = ? OR receiver_id = ?'
    ).all(username, username);
    for (const row of rows) {
        if (!MEDIA_ID_REGEX.test(row.id)) continue;
        const filePath = path.join(MEDIA_DIR, `${row.id}.bin`);
        try {
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch (err) {
            console.error('Failed deleting user media blob:', err);
        }
    }
    db.prepare('DELETE FROM media_files WHERE sender_id = ? OR receiver_id = ?').run(username, username);
}

function markChatReadUpTo(userUsername, partnerUsername, messageId = null) {
    let targetId = messageId;
    if (targetId === null || targetId === undefined) {
        const latestIncoming = db.prepare(
            'SELECT MAX(id) AS maxId FROM messages WHERE sender_id = ? AND receiver_id = ?'
        ).get(partnerUsername, userUsername);
        targetId = latestIncoming && latestIncoming.maxId ? latestIncoming.maxId : 0;
    }

    const current = getChatSettings(userUsername, partnerUsername);
    const nextReadId = Math.max(current.lastReadMessageId || 0, targetId || 0);
    db.prepare(`
        INSERT INTO chat_settings (user_username, partner_username, last_read_message_id, updated_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(user_username, partner_username) DO UPDATE SET
            last_read_message_id = excluded.last_read_message_id,
            updated_at = CURRENT_TIMESTAMP
    `).run(userUsername, partnerUsername, nextReadId);

    for (const sid of getOpenUserSockets(userUsername)) {
        io.to(sid).emit('open_chat_read', { partnerUsername, lastReadMessageId: nextReadId });
    }
    // Live read receipt to the sender (unless blocked or user disabled read receipts)
    const readerProfile = getUserProfile(userUsername);
    if (
        readerProfile &&
        readerProfile.sendReadReceipts &&
        !isBlockedBetween(userUsername, partnerUsername).any
    ) {
        for (const sid of getOpenUserSockets(partnerUsername)) {
            io.to(sid).emit('open_partner_read', { partnerUsername: userUsername, lastReadMessageId: nextReadId });
        }
    }
    return nextReadId;
}

function upsertChatSettings(userUsername, partnerUsername, patch = {}) {
    const current = getChatSettings(userUsername, partnerUsername);
    const next = {
        isMuted: typeof patch.isMuted === 'boolean' ? patch.isMuted : current.isMuted,
        isBlocked: typeof patch.isBlocked === 'boolean' ? patch.isBlocked : current.isBlocked,
        isPinned: typeof patch.isPinned === 'boolean' ? patch.isPinned : current.isPinned,
        alias: typeof patch.alias === 'string' ? patch.alias.trim().slice(0, 40) : current.alias,
    };
    db.prepare(`
        INSERT INTO chat_settings (user_username, partner_username, is_muted, is_blocked, is_pinned, alias, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(user_username, partner_username) DO UPDATE SET
            is_muted = excluded.is_muted,
            is_blocked = excluded.is_blocked,
            is_pinned = excluded.is_pinned,
            alias = excluded.alias,
            updated_at = CURRENT_TIMESTAMP
    `).run(
        userUsername,
        partnerUsername,
        next.isMuted ? 1 : 0,
        next.isBlocked ? 1 : 0,
        next.isPinned ? 1 : 0,
        next.alias
    );
    return next;
}

function isBlockedBetween(userA, userB) {
    const blockedByA = getChatSettings(userA, userB).isBlocked;
    const blockedByB = getChatSettings(userB, userA).isBlocked;
    return { blockedByA, blockedByB, any: blockedByA || blockedByB };
}

function emitPresenceUpdate(username, isOnline) {
    const profile = getUserProfile(username);
    const effectiveOnline = Boolean(isOnline && (!profile || profile.showOnlineStatus));
    for (const [sid, user] of Object.entries(activeOpenUsers)) {
        if (user.username === username) continue;
        // Hide online status from users we blocked
        if (effectiveOnline && getChatSettings(username, user.username).isBlocked) continue;
        io.to(sid).emit('open_presence_update', { username, isOnline: effectiveOnline });
    }
}

function endActiveCallsBetween(userA, userB, saveLog = false) {
    for (const [callId, call] of Object.entries(activeOpenCalls)) {
        const matchesPair =
            (call.callerUsername === userA && call.calleeUsername === userB) ||
            (call.callerUsername === userB && call.calleeUsername === userA);
        if (!matchesPair) continue;

        const wasConnected = call.state === 'connected' && call.startedAt;
        const durationSec = wasConnected ? Math.max(1, Math.round((Date.now() - call.startedAt) / 1000)) : 0;
        delete activeOpenCalls[callId];

        const notifySids = new Set([
            ...getOpenUserSockets(userA),
            ...getOpenUserSockets(userB),
        ]);
        for (const sid of notifySids) {
            io.to(sid).emit('open_call_ended', { callId, byUsername: userA });
            io.to(sid).emit('open_call_handled', { callId });
        }

        if (saveLog) {
            const logText = wasConnected
                ? `📞 Voice call • ${formatCallDuration(durationSec)}`
                : '📞 Cancelled voice call';
            saveAndEmitCallLog(call.callerUsername, call.calleeUsername, logText);
        }
    }
}

function scrubDebugLogForPair(userA, userB) {
    if (!fs.existsSync(DEBUG_LOG_PATH)) return;
    try {
        const lines = fs.readFileSync(DEBUG_LOG_PATH, 'utf8').split(/\r?\n/);
        const cleaned = lines.filter((line) => {
            if (!line) return false;
            // Remove lines referencing both usernames (or legacy event payloads involving the pair)
            const hasA = line.includes(`"${userA}"`);
            const hasB = line.includes(`"${userB}"`);
            return !(hasA && hasB);
        });
        fs.writeFileSync(DEBUG_LOG_PATH, cleaned.length ? cleaned.join('\n') + '\n' : '');
    } catch (err) {
        console.error('Failed to scrub server_debug.log:', err);
    }
}

function formatCallDuration(seconds) {
    const mins = Math.floor(seconds / 60).toString().padStart(2, '0');
    const secs = (seconds % 60).toString().padStart(2, '0');
    return `${mins}:${secs}`;
}

function saveAndEmitCallLog(senderUsername, receiverUsername, content) {
    try {
        const stmt = db.prepare('INSERT INTO messages (sender_id, receiver_id, content) VALUES (?, ?, ?)');
        const info = stmt.run(senderUsername, receiverUsername, content);
        const newMessage = db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
        for (const sid of getOpenUserSockets(senderUsername)) {
            io.to(sid).emit('open_receive_message', newMessage);
        }
        for (const sid of getOpenUserSockets(receiverUsername)) {
            io.to(sid).emit('open_receive_message', newMessage);
        }
    } catch (err) {
        console.error('Failed to save call log:', err);
    }
}

io.on('connection', (socket) => {
    console.log(`[+] New anonymous connection: ${socket.id}`);
    fs.appendFileSync(DEBUG_LOG_PATH, `[+] New connection: ${socket.id}\n`);

    socket.onAny((eventName) => {
        const skipEvents = new Set([
            'open_call_ice',
            'open_call_offer',
            'open_call_answer',
            'open_send_message',
            'open_login',
            'open_register',
            'open_set_e2ee_keys',
            'open_resume_session',
            'open_typing',
            'open_change_password',
            'open_delete_account',
            'secure_pubkey_exchange',
            'send_message',
            'login',
        ]);
        if (skipEvents.has(eventName)) return;
        fs.appendFileSync(DEBUG_LOG_PATH, `[DEBUG] ${socket.id} Event: ${eventName}\n`);
    });
    // --- 1. HANDLE LOGIN / REGISTRATION ---
    socket.on('login', (data) => {
        const { userId, loginPassword, connectionPasscode } = data;
        
        if (usersById[userId]) {
            return socket.emit('request_failed', { message: 'Identity already active in RAM. Choose another ID.' });
        }

        activeUsers[socket.id] = {
            userId, loginPassword, connectionPasscode, currentRoom: null,
            trustedList: []
        };
        usersById[userId] = socket.id;
        
        socket.emit('login_success', { message: 'RAM session active.', userId });
    });

    // --- 2. THE TRUST FEATURE (Pre-approve users) ---
    socket.on('trust_user', (data) => {
        if (activeUsers[socket.id]) {
            activeUsers[socket.id].trustedList.push(data.partnerId);
            console.log(`[TRUST] ${activeUsers[socket.id].userId} now trusts ${data.partnerId}`);
        }
    });

    // --- 3. HANDLE CHAT REQUEST (Upgraded with Trust) ---
    socket.on('request_chat', (data) => {
        const { targetId, targetPasscode } = data;
        const senderId = activeUsers[socket.id]?.userId;
        if (!senderId) return;

        const targetSocketId = usersById[targetId];
        if (!targetSocketId) return socket.emit('request_failed', { message: 'User offline or missing from RAM.' });
        
        const targetData = activeUsers[targetSocketId];
        if (targetData.connectionPasscode !== targetPasscode) return socket.emit('request_failed', { message: 'Invalid Passcode.' });

        // NEW: Check if the receiver has Trusted the sender
        if (targetData.trustedList.includes(senderId)) {
            // Auto-Approve! Bypass the manual popup.
            const roomId = `room_${Date.now()}`;
            socket.join(roomId);
            io.sockets.sockets.get(targetSocketId)?.join(roomId);
            
            activePrivateChats[roomId] = { user1: socket.id, user2: targetSocketId };
            activeUsers[socket.id].currentRoom = roomId;
            activeUsers[targetSocketId].currentRoom = roomId;
            
            io.to(roomId).emit('chat_started', { roomId, partnerId_for_sender: targetId, partnerId_for_receiver: senderId });
        } else {
            // Standard Manual Approval
            io.to(targetSocketId).emit('incoming_chat_request', { senderId, senderSocketId: socket.id });
        }
    });

    // --- 4. GROUP CHAT FEATURES ---
    socket.on('create_group', (data) => {
        const { groupId, groupPasscode } = data;
        if (activeGroups[groupId]) return socket.emit('request_failed', { message: 'Group ID already exists in RAM.' });
        
        // Create group and add creator
        activeGroups[groupId] = { passcode: groupPasscode, members: new Set([socket.id]) };
        socket.join(groupId);
        activeUsers[socket.id].currentRoom = groupId;
        
        socket.emit('group_started', { groupId });
    });

    socket.on('join_group', (data) => {
        const { groupId, groupPasscode } = data;
        const group = activeGroups[groupId];
        
        if (!group || group.passcode !== groupPasscode) {
            return socket.emit('request_failed', { message: 'Invalid Group ID or Passcode.' });
        }
        
        group.members.add(socket.id);
        socket.join(groupId);
        activeUsers[socket.id].currentRoom = groupId;
        
        socket.emit('group_started', { groupId });
        // Security feature: Alert everyone when someone joins
        io.to(groupId).emit('receive_message', { senderId: 'SYSTEM', message: `A user joined. Active members: ${group.members.size}`, roomId: groupId });
    });

    // ... (Keep the rest of your existing server.js routing and disconnect logic here)

    // --- 3. HANDLE ACCEPT/REJECT ---
    socket.on('accept_chat', (data) => {
        const { senderSocketId } = data;
        const receiverId = activeUsers[socket.id]?.userId;
        const senderId = activeUsers[senderSocketId]?.userId;

        if (!receiverId || !senderId) return;

        // Generate an ephemeral Room ID
        const roomId = `room_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

        // Join both users to the isolated room
        socket.join(roomId);
        const senderSocket = io.sockets.sockets.get(senderSocketId);
        if (senderSocket) senderSocket.join(roomId);

        // Save room to RAM
        activePrivateChats[roomId] = { user1: socket.id, user2: senderSocketId };
        activeUsers[socket.id].currentRoom = roomId;
        if (activeUsers[senderSocketId]) activeUsers[senderSocketId].currentRoom = roomId;

        // Start the chat for both users
        io.to(roomId).emit('chat_started', { roomId, partnerId_for_sender: receiverId, partnerId_for_receiver: senderId });
    });

    socket.on('reject_chat', (data) => {
        io.to(data.senderSocketId).emit('request_failed', { message: 'Connection Rejected.' });
    });

    // --- 4. MESSAGE ROUTING ---
    socket.on('secure_pubkey_exchange', (data) => {
        const { roomId, publicKey } = data || {};
        const senderId = activeUsers[socket.id]?.userId;
        if (senderId && publicKey && activePrivateChats[roomId]) {
            socket.to(roomId).emit('secure_pubkey_exchange', { roomId, fromId: senderId, publicKey });
        }
    });

    socket.on('send_message', (data) => {
        const { roomId, message } = data;
        const senderId = activeUsers[socket.id]?.userId;
        if (senderId && (activePrivateChats[roomId] || activeGroups[roomId])) {
            socket.to(roomId).emit('receive_message', { senderId, message, roomId });
        }
    });

    // ==========================================
    // AETHER OPEN EVENTS
    // ==========================================
    socket.on('open_register', async (data) => {
        const { username, nickname, password, e2eeKeys } = data;
        if (!username || !password) return socket.emit('open_error', { message: 'Username and password required' });
        try {
            const hash = await bcrypt.hash(password, 10);
            const stmt = db.prepare(`
                INSERT INTO users (
                    username, nickname, password_hash,
                    e2ee_public_key, e2ee_encrypted_private_key, e2ee_key_salt, e2ee_key_iv
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
            `);
            stmt.run(
                username,
                nickname,
                hash,
                e2eeKeys?.publicKey || null,
                e2eeKeys?.encryptedPrivateKey || null,
                e2eeKeys?.salt || null,
                e2eeKeys?.iv || null
            );
            socket.emit('open_register_success', { message: 'Registration successful with E2EE keys. You can now login.' });
        } catch (err) {
            if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
                socket.emit('open_error', { message: 'Username already exists' });
            } else {
                socket.emit('open_error', { message: 'Database error' });
            }
        }
    });

    socket.on('open_login', async (data) => {
        const { username, password } = data;
        try {
            const stmt = db.prepare('SELECT * FROM users WHERE username = ?');
            const user = stmt.get(username);
            if (!user) return socket.emit('open_error', { message: 'Invalid credentials' });
            
            const match = await bcrypt.compare(password, user.password_hash);
            if (!match) return socket.emit('open_error', { message: 'Invalid credentials' });
            
            // Revoke previous token for this socket if re-logging in
            if (activeOpenUsers[socket.id]?.mediaToken) {
                delete activeOpenTokens[activeOpenUsers[socket.id].mediaToken];
            }
            const mediaToken = crypto.randomBytes(32).toString('hex');
            activeOpenUsers[socket.id] = { username: user.username, nickname: user.nickname, mediaToken };
            activeOpenTokens[mediaToken] = {
                socketId: socket.id,
                username: user.username,
                nickname: user.nickname,
                lastActiveAt: Date.now(),
            };

            const hasE2eeKeys = !!(
                user.e2ee_public_key &&
                user.e2ee_encrypted_private_key &&
                user.e2ee_key_salt &&
                user.e2ee_key_iv
            );
            const profile = getUserProfile(user.username);
            socket.emit('open_login_success', {
                username: user.username,
                nickname: user.nickname,
                bio: profile ? profile.bio : '',
                avatarColor: profile ? profile.avatarColor : 'emerald',
                showOnlineStatus: profile ? profile.showOnlineStatus : true,
                sendReadReceipts: profile ? profile.sendReadReceipts : true,
                showTyping: profile ? profile.showTyping : true,
                createdAt: profile ? profile.createdAt : null,
                mediaToken,
                e2eeKeys: hasE2eeKeys
                    ? {
                        publicKey: user.e2ee_public_key,
                        encryptedPrivateKey: user.e2ee_encrypted_private_key,
                        salt: user.e2ee_key_salt,
                        iv: user.e2ee_key_iv,
                    }
                    : null,
            });
            emitPresenceUpdate(user.username, true);
        } catch (err) {
            socket.emit('open_error', { message: 'Database error' });
        }
    });

    // Seamlessly re-bind a reconnected socket after idle sleep, network drop, or proxy timeout
    socket.on('open_resume_session', (data, ack) => {
        const token = data?.token;
        const entry = token ? activeOpenTokens[token] : null;
        const now = Date.now();

        if (!entry || (!entry.socketId && now - (entry.lastActiveAt || 0) > OPEN_SESSION_TTL_MS)) {
            if (token && entry) delete activeOpenTokens[token];
            if (typeof ack === 'function') ack({ ok: false, error: 'SESSION_EXPIRED' });
            return socket.emit('open_session_expired', {
                message: 'Your session expired or the server restarted. Please sign in again.',
            });
        }

        const user = db.prepare('SELECT username, nickname FROM users WHERE username = ?').get(entry.username);
        if (!user) {
            delete activeOpenTokens[token];
            if (typeof ack === 'function') ack({ ok: false, error: 'SESSION_EXPIRED' });
            return socket.emit('open_session_expired', { message: 'Account no longer exists. Please sign in again.' });
        }

        // Remove stale old socket mapping if it was still lingering
        if (entry.socketId && entry.socketId !== socket.id && activeOpenUsers[entry.socketId]) {
            delete activeOpenUsers[entry.socketId];
        }

        entry.socketId = socket.id;
        entry.nickname = user.nickname;
        entry.lastActiveAt = now;
        activeOpenUsers[socket.id] = { username: user.username, nickname: user.nickname, mediaToken: token };

        emitPresenceUpdate(user.username, true);
        if (typeof ack === 'function') ack({ ok: true, username: user.username });
        socket.emit('open_session_resumed', {
            username: user.username,
            nickname: user.nickname,
            mediaToken: token,
        });
    });

    socket.on('open_logout', () => {
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) return;
        const { username, mediaToken } = openUser;
        if (mediaToken) delete activeOpenTokens[mediaToken];
        delete activeOpenUsers[socket.id];
        if (getOpenUserSockets(username).length === 0) {
            emitPresenceUpdate(username, false);
        }
    });

    // One-time E2EE key initialization for legacy accounts created before E2EE existed
    socket.on('open_set_e2ee_keys', (data) => {
        const openUser = activeOpenUsers[socket.id];
        const { publicKey, encryptedPrivateKey, salt, iv } = data || {};
        if (!openUser || !publicKey || !encryptedPrivateKey || !salt || !iv) return;

        const existing = db.prepare('SELECT e2ee_public_key FROM users WHERE username = ?').get(openUser.username);
        if (existing && existing.e2ee_public_key) {
            return socket.emit('open_e2ee_keys_set', { publicKey: existing.e2ee_public_key, alreadySet: true });
        }

        db.prepare(`
            UPDATE users
            SET e2ee_public_key = ?, e2ee_encrypted_private_key = ?, e2ee_key_salt = ?, e2ee_key_iv = ?
            WHERE username = ?
        `).run(publicKey, encryptedPrivateKey, salt, iv, openUser.username);

        // Notify any online partners currently viewing this user's chat
        for (const [sid, user] of Object.entries(activeOpenUsers)) {
            if (user.username !== openUser.username) {
                io.to(sid).emit('open_partner_pubkey_updated', {
                    partnerUsername: openUser.username,
                    publicKey,
                });
            }
        }

        socket.emit('open_e2ee_keys_set', { publicKey, alreadySet: false });
    });

    socket.on('open_get_profile', (_data, ack) => {
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) {
            if (typeof ack === 'function') ack({ ok: false, error: 'Not signed in' });
            return;
        }
        const profile = getUserProfile(openUser.username);
        const stats = getUserStats(openUser.username);
        if (typeof ack === 'function') ack({ ok: true, profile, stats });
        socket.emit('open_profile_data', { profile, stats });
    });

    socket.on('open_update_profile', (data, ack) => {
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) {
            if (typeof ack === 'function') ack({ ok: false, error: 'Not signed in' });
            return;
        }
        const current = getUserProfile(openUser.username);
        if (!current) {
            if (typeof ack === 'function') ack({ ok: false, error: 'User not found' });
            return;
        }

        const nextNickname = typeof data?.nickname === 'string'
            ? data.nickname.trim().slice(0, 40)
            : current.nickname;
        const nextBio = typeof data?.bio === 'string'
            ? data.bio.trim().slice(0, 160)
            : current.bio;
        const nextAvatarColor =
            typeof data?.avatarColor === 'string' && ALLOWED_AVATAR_COLORS.has(data.avatarColor)
                ? data.avatarColor
                : current.avatarColor;
        const nextShowOnline = typeof data?.showOnlineStatus === 'boolean'
            ? data.showOnlineStatus
            : current.showOnlineStatus;
        const nextReadReceipts = typeof data?.sendReadReceipts === 'boolean'
            ? data.sendReadReceipts
            : current.sendReadReceipts;
        const nextShowTyping = typeof data?.showTyping === 'boolean'
            ? data.showTyping
            : current.showTyping;

        db.prepare(`
            UPDATE users
            SET nickname = ?, bio = ?, avatar_color = ?, show_online_status = ?, send_read_receipts = ?, show_typing = ?
            WHERE username = ?
        `).run(
            nextNickname,
            nextBio,
            nextAvatarColor,
            nextShowOnline ? 1 : 0,
            nextReadReceipts ? 1 : 0,
            nextShowTyping ? 1 : 0,
            openUser.username
        );

        // Keep RAM session caches in sync
        for (const sid of getOpenUserSockets(openUser.username)) {
            if (activeOpenUsers[sid]) activeOpenUsers[sid].nickname = nextNickname;
        }
        for (const entry of Object.values(activeOpenTokens)) {
            if (entry.username === openUser.username) entry.nickname = nextNickname;
        }

        const updatedProfile = getUserProfile(openUser.username);
        const stats = getUserStats(openUser.username);

        for (const sid of getOpenUserSockets(openUser.username)) {
            io.to(sid).emit('open_profile_updated', { profile: updatedProfile, stats });
        }

        // Notify online contacts about updated display name / bio / avatar color
        for (const [sid, user] of Object.entries(activeOpenUsers)) {
            if (user.username === openUser.username) continue;
            if (getChatSettings(openUser.username, user.username).isBlocked) continue;
            io.to(sid).emit('open_partner_profile_updated', {
                partnerUsername: openUser.username,
                nickname: updatedProfile.nickname,
                bio: updatedProfile.bio,
                avatarColor: updatedProfile.avatarColor,
            });
        }

        // Immediately reflect online visibility changes
        if (current.showOnlineStatus !== updatedProfile.showOnlineStatus) {
            emitPresenceUpdate(openUser.username, updatedProfile.showOnlineStatus);
        }

        if (typeof ack === 'function') ack({ ok: true, profile: updatedProfile, stats });
    });

    socket.on('open_change_password', async (data, ack) => {
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) {
            if (typeof ack === 'function') ack({ ok: false, error: 'Not signed in' });
            return;
        }
        const { currentPassword, newPassword, newE2eeKeys } = data || {};
        if (!currentPassword || !newPassword || newPassword.length < 4) {
            if (typeof ack === 'function') ack({ ok: false, error: 'New password must be at least 4 characters.' });
            return;
        }

        try {
            const user = db.prepare('SELECT password_hash, e2ee_public_key FROM users WHERE username = ?').get(openUser.username);
            if (!user) {
                if (typeof ack === 'function') ack({ ok: false, error: 'User not found.' });
                return;
            }
            const match = await bcrypt.compare(currentPassword, user.password_hash);
            if (!match) {
                if (typeof ack === 'function') ack({ ok: false, error: 'Current password is incorrect.' });
                return;
            }

            const newHash = await bcrypt.hash(newPassword, 10);
            if (newE2eeKeys?.encryptedPrivateKey && newE2eeKeys?.salt && newE2eeKeys?.iv) {
                db.prepare(`
                    UPDATE users
                    SET password_hash = ?, e2ee_encrypted_private_key = ?, e2ee_key_salt = ?, e2ee_key_iv = ?
                    WHERE username = ?
                `).run(
                    newHash,
                    newE2eeKeys.encryptedPrivateKey,
                    newE2eeKeys.salt,
                    newE2eeKeys.iv,
                    openUser.username
                );
            } else {
                db.prepare('UPDATE users SET password_hash = ? WHERE username = ?').run(newHash, openUser.username);
            }

            if (typeof ack === 'function') ack({ ok: true });
        } catch (err) {
            console.error('Password change error:', err);
            if (typeof ack === 'function') ack({ ok: false, error: 'Failed to update password.' });
        }
    });

    socket.on('open_delete_account', async (data, ack) => {
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) {
            if (typeof ack === 'function') ack({ ok: false, error: 'Not signed in' });
            return;
        }
        const { password } = data || {};
        if (!password) {
            if (typeof ack === 'function') ack({ ok: false, error: 'Password required to delete account.' });
            return;
        }

        try {
            const user = db.prepare('SELECT password_hash FROM users WHERE username = ?').get(openUser.username);
            if (!user) {
                if (typeof ack === 'function') ack({ ok: false, error: 'Account not found.' });
                return;
            }
            const match = await bcrypt.compare(password, user.password_hash);
            if (!match) {
                if (typeof ack === 'function') ack({ ok: false, error: 'Incorrect password.' });
                return;
            }

            const username = openUser.username;

            // End any active calls involving this user
            for (const [callId, call] of Object.entries(activeOpenCalls)) {
                if (call.callerUsername === username || call.calleeUsername === username) {
                    const otherUser = call.callerUsername === username ? call.calleeUsername : call.callerUsername;
                    endActiveCallsBetween(username, otherUser, false);
                }
            }

            // Collect affected partners to notify after deletion
            const partnerRows = db.prepare(
                'SELECT user1, user2 FROM contacts WHERE user1 = ? OR user2 = ?'
            ).all(username, username);
            const affectedPartners = new Set(
                partnerRows.map((r) => (r.user1 === username ? r.user2 : r.user1))
            );

            // Atomically delete all data and physical encrypted media blobs
            const deleteTx = db.transaction((u) => {
                deleteAllMediaFilesForUser(u);
                db.prepare('DELETE FROM messages WHERE sender_id = ? OR receiver_id = ?').run(u, u);
                db.prepare('DELETE FROM contacts WHERE user1 = ? OR user2 = ?').run(u, u);
                db.prepare('DELETE FROM chat_settings WHERE user_username = ? OR partner_username = ?').run(u, u);
                db.prepare('DELETE FROM users WHERE username = ?').run(u);
            });
            deleteTx(username);

            try {
                db.pragma('wal_checkpoint(TRUNCATE)');
                db.exec('VACUUM');
            } catch (err) {
                console.error('SQLite VACUUM error after account delete:', err);
            }

            // Revoke all sessions/tokens for this account
            for (const [token, entry] of Object.entries(activeOpenTokens)) {
                if (entry.username === username) delete activeOpenTokens[token];
            }
            for (const sid of getOpenUserSockets(username)) {
                delete activeOpenUsers[sid];
            }

            // Notify partners
            for (const p of affectedPartners) {
                for (const sid of getOpenUserSockets(p)) {
                    io.to(sid).emit('open_chat_wiped', { partnerUsername: username, wipedBy: username });
                    io.to(sid).emit('open_presence_update', { username, isOnline: false });
                }
            }

            if (typeof ack === 'function') ack({ ok: true });
        } catch (err) {
            console.error('Account deletion error:', err);
            if (typeof ack === 'function') ack({ ok: false, error: 'Failed to delete account.' });
        }
    });

    socket.on('open_get_contacts', () => {
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) return;
        const stmt = db.prepare('SELECT * FROM contacts WHERE user1 = ? OR user2 = ?');
        const contacts = stmt.all(openUser.username, openUser.username);
        
        // Enhance with nicknames, per-chat settings, unread counts, and recent activity
        const enhancedContacts = contacts.map(c => {
            const partnerName = c.user1 === openUser.username ? c.user2 : c.user1;
            const pStmt = db.prepare('SELECT nickname, bio, avatar_color FROM users WHERE username = ?').get(partnerName);
            const settings = getChatSettings(openUser.username, partnerName);
            const blockedByPartner = getChatSettings(partnerName, openUser.username).isBlocked;
            const activity = c.status === 'ACCEPTED'
                ? getContactActivity(openUser.username, partnerName, settings.lastReadMessageId)
                : { lastMessageId: 0, lastMessageAt: null, unreadCount: 0 };
            return {
                ...c,
                partnerName,
                partnerNickname: pStmt ? pStmt.nickname : '',
                partnerBio: pStmt ? (pStmt.bio || '') : '',
                partnerAvatarColor: pStmt && ALLOWED_AVATAR_COLORS.has(pStmt.avatar_color) ? pStmt.avatar_color : 'emerald',
                isMuted: settings.isMuted,
                isBlocked: settings.isBlocked,
                isPinned: settings.isPinned,
                alias: settings.alias,
                blockedByPartner,
                lastMessageId: activity.lastMessageId,
                lastMessageAt: activity.lastMessageAt,
                unreadCount: activity.unreadCount,
            };
        });

        // Sort accepted contacts: pinned first, then most recent message activity, then newest contact
        enhancedContacts.sort((a, b) => {
            if (a.status === 'ACCEPTED' && b.status === 'ACCEPTED') {
                if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
                if ((b.lastMessageId || 0) !== (a.lastMessageId || 0)) {
                    return (b.lastMessageId || 0) - (a.lastMessageId || 0);
                }
                return (b.id || 0) - (a.id || 0);
            }
            return 0;
        });

        socket.emit('open_contacts_list', enhancedContacts);
    });

    socket.on('open_request_chat', (data) => {
        const { targetUsername } = data;
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) return;
        if (targetUsername === openUser.username) return socket.emit('open_error', { message: 'Cannot add yourself' });

        const userStmt = db.prepare('SELECT * FROM users WHERE username = ?');
        const target = userStmt.get(targetUsername);
        if (!target) return socket.emit('open_error', { message: 'User not found' });

        const existingStmt = db.prepare('SELECT * FROM contacts WHERE (user1 = ? AND user2 = ?) OR (user1 = ? AND user2 = ?)');
        const existing = existingStmt.get(openUser.username, targetUsername, targetUsername, openUser.username);
        if (existing) return socket.emit('open_error', { message: 'Contact already exists or is pending' });

        const stmt = db.prepare('INSERT INTO contacts (user1, user2, status) VALUES (?, ?, ?)');
        stmt.run(openUser.username, targetUsername, 'PENDING');
        
        socket.emit('open_request_sent', { targetUsername });
        
        for (const [sid, user] of Object.entries(activeOpenUsers)) {
            if (user.username === targetUsername) {
                io.to(sid).emit('open_incoming_request', { sender: openUser.username });
            }
        }
    });

    socket.on('open_accept_chat', (data) => {
        const { senderUsername } = data;
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) return;

        const stmt = db.prepare("UPDATE contacts SET status = 'ACCEPTED' WHERE user1 = ? AND user2 = ?");
        const info = stmt.run(senderUsername, openUser.username);
        if (info.changes > 0) {
            socket.emit('open_accept_success', { senderUsername });
            for (const [sid, user] of Object.entries(activeOpenUsers)) {
                if (user.username === senderUsername) {
                    io.to(sid).emit('open_request_accepted', { receiver: openUser.username });
                }
            }
        }
    });

    socket.on('open_reject_chat', (data) => {
        const { senderUsername } = data;
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) return;

        const stmt = db.prepare("DELETE FROM contacts WHERE user1 = ? AND user2 = ? AND status = 'PENDING'");
        stmt.run(senderUsername, openUser.username);
        socket.emit('open_reject_success', { senderUsername });
        for (const [sid, user] of Object.entries(activeOpenUsers)) {
            if (user.username === senderUsername) {
                io.to(sid).emit('open_request_rejected', { receiver: openUser.username });
            }
        }
    });

    socket.on('open_cancel_request', (data) => {
        const { targetUsername } = data;
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) return;

        const stmt = db.prepare("DELETE FROM contacts WHERE user1 = ? AND user2 = ? AND status = 'PENDING'");
        stmt.run(openUser.username, targetUsername);
        socket.emit('open_cancel_success', { targetUsername });
        for (const [sid, user] of Object.entries(activeOpenUsers)) {
            if (user.username === targetUsername) {
                io.to(sid).emit('open_request_cancelled', { sender: openUser.username });
            }
        }
    });

    socket.on('open_get_history', (data) => {
        const { partnerUsername } = data;
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) return;

        const stmt = db.prepare('SELECT * FROM messages WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?) ORDER BY timestamp ASC');
        const messages = stmt.all(openUser.username, partnerUsername, partnerUsername, openUser.username);

        const partner = db.prepare(
            'SELECT username, nickname, bio, avatar_color, show_online_status, send_read_receipts, e2ee_public_key FROM users WHERE username = ?'
        ).get(partnerUsername);
        const settings = getChatSettings(openUser.username, partnerUsername);
        const blockedByPartner = getChatSettings(partnerUsername, openUser.username).isBlocked;

        let isOnline = false;
        if (!blockedByPartner && (!partner || partner.show_online_status !== 0)) {
            for (const user of Object.values(activeOpenUsers)) {
                if (user.username === partnerUsername) {
                    isOnline = true;
                    break;
                }
            }
        }

        // Opening chat history marks all incoming messages from this partner as read
        let maxIncomingId = 0;
        for (const m of messages) {
            if (m.sender_id === partnerUsername && m.id > maxIncomingId) {
                maxIncomingId = m.id;
            }
        }
        if (maxIncomingId > (settings.lastReadMessageId || 0)) {
            markChatReadUpTo(openUser.username, partnerUsername, maxIncomingId);
        }

        const partnerSettings = getChatSettings(partnerUsername, openUser.username);
        const partnerSharesReceipts = !partner || partner.send_read_receipts !== 0;
        const partnerLastReadMessageId =
            isBlockedBetween(openUser.username, partnerUsername).any || !partnerSharesReceipts
                ? 0
                : (partnerSettings.lastReadMessageId || 0);

        socket.emit('open_history', { 
            partnerUsername, 
            partnerNickname: partner ? partner.nickname : '',
            partnerBio: partner ? (partner.bio || '') : '',
            partnerAvatarColor: partner && ALLOWED_AVATAR_COLORS.has(partner.avatar_color) ? partner.avatar_color : 'emerald',
            partnerPublicKey: partner ? (partner.e2ee_public_key || null) : null,
            isOnline,
            messages,
            settings,
            blockedByPartner,
            partnerLastReadMessageId,
        });
    });

    socket.on('open_typing', (data) => {
        const { partnerUsername, isTyping } = data || {};
        const openUser = activeOpenUsers[socket.id];
        if (!openUser || !partnerUsername || partnerUsername === openUser.username) return;
        if (isBlockedBetween(openUser.username, partnerUsername).any) return;
        const senderProfile = getUserProfile(openUser.username);
        if (senderProfile && !senderProfile.showTyping) return;

        for (const sid of getOpenUserSockets(partnerUsername)) {
            io.to(sid).emit('open_partner_typing', {
                partnerUsername: openUser.username,
                isTyping: !!isTyping,
            });
        }
    });

    socket.on('open_mark_read', (data) => {
        const { partnerUsername, messageId } = data || {};
        const openUser = activeOpenUsers[socket.id];
        if (!openUser || !partnerUsername || partnerUsername === openUser.username) return;
        markChatReadUpTo(openUser.username, partnerUsername, messageId ?? null);
    });

    socket.on('open_send_message', (data, ack) => {
        const { receiverUsername, message } = data || {};
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) {
            if (typeof ack === 'function') ack({ ok: false, error: 'SESSION_EXPIRED' });
            return socket.emit('open_session_expired', {
                message: 'Connection was reset. Please wait for reconnection or sign in again.',
            });
        }

        const blockState = isBlockedBetween(openUser.username, receiverUsername);
        if (blockState.blockedByA) {
            const msg = 'You blocked this user. Unblock them in Chat Settings to send messages.';
            if (typeof ack === 'function') ack({ ok: false, error: msg });
            return socket.emit('open_chat_error', {
                partnerUsername: receiverUsername,
                message: msg,
            });
        }
        if (blockState.blockedByB) {
            const msg = 'Message could not be delivered.';
            if (typeof ack === 'function') ack({ ok: false, error: msg });
            return socket.emit('open_chat_error', {
                partnerUsername: receiverUsername,
                message: msg,
            });
        }

        try {
            const stmt = db.prepare('INSERT INTO messages (sender_id, receiver_id, content) VALUES (?, ?, ?)');
            const info = stmt.run(openUser.username, receiverUsername, message);
            const newMessage = db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);

            socket.emit('open_receive_message', newMessage); // Echo back to sender

            const receiverMuted = getChatSettings(receiverUsername, openUser.username).isMuted;
            for (const [sid, user] of Object.entries(activeOpenUsers)) {
                if (user.username === receiverUsername) {
                    io.to(sid).emit('open_receive_message', { ...newMessage, isMuted: receiverMuted });
                }
            }

            if (typeof ack === 'function') ack({ ok: true, id: newMessage.id });
        } catch (err) {
            console.error('Failed saving message:', err);
            if (typeof ack === 'function') ack({ ok: false, error: 'Failed to save message on server.' });
        }
    });

    // ==========================================
    // AETHER OPEN CHAT SETTINGS & DATA WIPE
    // ==========================================
    socket.on('open_update_chat_settings', (data) => {
        const { partnerUsername, isMuted, isBlocked, isPinned, alias } = data || {};
        const openUser = activeOpenUsers[socket.id];
        if (!openUser || !partnerUsername || partnerUsername === openUser.username) return;

        const prevSettings = getChatSettings(openUser.username, partnerUsername);
        const nextSettings = upsertChatSettings(openUser.username, partnerUsername, {
            isMuted,
            isBlocked,
            isPinned,
            alias,
        });

        // Notify all of the acting user's tabs
        for (const sid of getOpenUserSockets(openUser.username)) {
            io.to(sid).emit('open_chat_settings_updated', {
                partnerUsername,
                settings: nextSettings,
            });
        }

        // If block state toggled, enforce immediately on calls, presence, and partner UI
        if (prevSettings.isBlocked !== nextSettings.isBlocked) {
            if (nextSettings.isBlocked) {
                endActiveCallsBetween(openUser.username, partnerUsername, true);
            }
            const actorOnline = !nextSettings.isBlocked && getOpenUserSockets(openUser.username).length > 0;
            for (const sid of getOpenUserSockets(partnerUsername)) {
                io.to(sid).emit('open_partner_block_status', {
                    partnerUsername: openUser.username,
                    blockedByPartner: nextSettings.isBlocked,
                });
                io.to(sid).emit('open_presence_update', {
                    username: openUser.username,
                    isOnline: actorOnline,
                });
            }
        }
    });

    socket.on('open_clear_chat', (data) => {
        const { partnerUsername } = data || {};
        const openUser = activeOpenUsers[socket.id];
        if (!openUser || !partnerUsername || partnerUsername === openUser.username) return;

        db.prepare(
            'DELETE FROM messages WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)'
        ).run(openUser.username, partnerUsername, partnerUsername, openUser.username);
        deleteMediaFilesBetween(openUser.username, partnerUsername);
        db.prepare(
            'UPDATE chat_settings SET last_read_message_id = 0 WHERE (user_username = ? AND partner_username = ?) OR (user_username = ? AND partner_username = ?)'
        ).run(openUser.username, partnerUsername, partnerUsername, openUser.username);

        try {
            db.pragma('wal_checkpoint(TRUNCATE)');
        } catch (err) {
            console.error('WAL checkpoint error after clear:', err);
        }

        for (const sid of getOpenUserSockets(openUser.username)) {
            io.to(sid).emit('open_chat_cleared', { partnerUsername, clearedBy: openUser.username });
        }
        for (const sid of getOpenUserSockets(partnerUsername)) {
            io.to(sid).emit('open_chat_cleared', { partnerUsername: openUser.username, clearedBy: openUser.username });
        }
    });

    socket.on('open_wipe_chat_data', (data) => {
        const { partnerUsername } = data || {};
        const openUser = activeOpenUsers[socket.id];
        if (!openUser || !partnerUsername || partnerUsername === openUser.username) return;

        // 1. Cut any live voice calls between the pair without leaving a call log
        endActiveCallsBetween(openUser.username, partnerUsername, false);

        // 2. Atomically erase all messages, contact relationship, and chat settings in both directions
        const wipeTx = db.transaction((u1, u2) => {
            const msgInfo = db.prepare(
                'DELETE FROM messages WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)'
            ).run(u1, u2, u2, u1);
            const contactInfo = db.prepare(
                'DELETE FROM contacts WHERE (user1 = ? AND user2 = ?) OR (user1 = ? AND user2 = ?)'
            ).run(u1, u2, u2, u1);
            const settingsInfo = db.prepare(
                'DELETE FROM chat_settings WHERE (user_username = ? AND partner_username = ?) OR (user_username = ? AND partner_username = ?)'
            ).run(u1, u2, u2, u1);
            const mediaDeleted = deleteMediaFilesBetween(u1, u2);
            return {
                messagesDeleted: msgInfo.changes,
                contactsDeleted: contactInfo.changes,
                settingsDeleted: settingsInfo.changes,
                mediaDeleted,
            };
        });

        const summary = wipeTx(openUser.username, partnerUsername);

        // 3. Physically reclaim deleted pages and truncate WAL file so no deleted trace remains in SQLite files
        try {
            db.pragma('wal_checkpoint(TRUNCATE)');
            db.exec('VACUUM');
        } catch (err) {
            console.error('SQLite VACUUM/checkpoint error after wipe:', err);
        }

        // 4. Scrub any legacy log lines referencing both users
        scrubDebugLogForPair(openUser.username, partnerUsername);

        // 5. Notify both users immediately
        for (const sid of getOpenUserSockets(openUser.username)) {
            io.to(sid).emit('open_chat_wiped', {
                partnerUsername,
                wipedBy: openUser.username,
                summary,
            });
        }
        for (const sid of getOpenUserSockets(partnerUsername)) {
            io.to(sid).emit('open_chat_wiped', {
                partnerUsername: openUser.username,
                wipedBy: openUser.username,
                summary,
            });
        }
    });

    // ==========================================
    // AETHER OPEN WEBRTC VOICE CALL SIGNALING
    // ==========================================
    socket.on('open_call_offer', (data) => {
        const { targetUsername, offer, callId } = data;
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) return socket.emit('open_call_error', { message: 'Not logged into AETHER Open.' });
        if (!targetUsername || targetUsername === openUser.username) {
            return socket.emit('open_call_error', { message: 'Invalid call recipient.' });
        }
        if (!isContactAccepted(openUser.username, targetUsername)) {
            return socket.emit('open_call_error', { message: 'You can only call accepted contacts.' });
        }

        const blockState = isBlockedBetween(openUser.username, targetUsername);
        if (blockState.blockedByA) {
            return socket.emit('open_call_error', { message: 'You blocked this user. Unblock them to place a voice call.' });
        }
        if (blockState.blockedByB) {
            return socket.emit('open_call_unavailable', { targetUsername, reason: 'User is currently unavailable.' });
        }

        const targetSockets = getOpenUserSockets(targetUsername);
        if (targetSockets.length === 0) {
            return socket.emit('open_call_unavailable', { targetUsername, reason: 'User is currently offline.' });
        }

        if (findActiveCallForUser(openUser.username)) {
            return socket.emit('open_call_error', { message: 'You are already in an active call.' });
        }
        if (findActiveCallForUser(targetUsername)) {
            return socket.emit('open_call_unavailable', { targetUsername, reason: 'User is busy on another call.' });
        }

        const id = callId || `${openUser.username}_${targetUsername}_${Date.now()}`;
        activeOpenCalls[id] = {
            callId: id,
            callerUsername: openUser.username,
            callerNickname: openUser.nickname || '',
            callerSocketId: socket.id,
            calleeUsername: targetUsername,
            calleeSocketId: null,
            state: 'ringing',
            startedAt: null,
        };

        socket.emit('open_call_ringing', { callId: id, targetUsername });

        const targetMuted = getChatSettings(targetUsername, openUser.username).isMuted;
        targetSockets.forEach((sid) => {
            io.to(sid).emit('open_incoming_call', {
                callId: id,
                callerUsername: openUser.username,
                callerNickname: openUser.nickname || '',
                callerSocketId: socket.id,
                offer,
                isMuted: targetMuted,
            });
        });
    });

    socket.on('open_call_answer', (data) => {
        const { callId, answer } = data;
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) return;

        const call = activeOpenCalls[callId];
        if (!call || call.calleeUsername !== openUser.username) return;

        call.state = 'connected';
        call.calleeSocketId = socket.id;
        call.startedAt = Date.now();

        // Dismiss ringing on callee's other tabs if logged in elsewhere
        getOpenUserSockets(openUser.username).forEach((sid) => {
            if (sid !== socket.id) {
                io.to(sid).emit('open_call_handled', { callId });
            }
        });

        io.to(call.callerSocketId).emit('open_call_answered', {
            callId,
            calleeUsername: openUser.username,
            calleeNickname: openUser.nickname || '',
            calleeSocketId: socket.id,
            answer,
        });
    });

    socket.on('open_call_ice', (data) => {
        const { callId, targetUsername, candidate } = data;
        const openUser = activeOpenUsers[socket.id];
        if (!openUser || !candidate) return;

        const call = activeOpenCalls[callId];
        if (call) {
            const targetSid =
                socket.id === call.callerSocketId ? call.calleeSocketId : call.callerSocketId;
            if (targetSid) {
                io.to(targetSid).emit('open_call_ice', {
                    callId,
                    fromUsername: openUser.username,
                    candidate,
                });
                return;
            }
        }

        // Fallback while ringing before calleeSocketId is locked
        if (targetUsername) {
            getOpenUserSockets(targetUsername).forEach((sid) => {
                io.to(sid).emit('open_call_ice', {
                    callId,
                    fromUsername: openUser.username,
                    candidate,
                });
            });
        }
    });

    socket.on('open_call_reject', (data) => {
        const { callId, reason } = data;
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) return;

        const call = activeOpenCalls[callId];
        if (!call) return;

        delete activeOpenCalls[callId];

        io.to(call.callerSocketId).emit('open_call_rejected', {
            callId,
            byUsername: openUser.username,
            reason: reason || 'Call declined',
        });

        getOpenUserSockets(call.calleeUsername).forEach((sid) => {
            io.to(sid).emit('open_call_handled', { callId });
        });

        saveAndEmitCallLog(call.callerUsername, call.calleeUsername, '📞 Missed voice call');
    });

    socket.on('open_call_end', (data) => {
        const { callId } = data;
        const openUser = activeOpenUsers[socket.id];
        if (!openUser) return;

        const call = activeOpenCalls[callId];
        if (!call) return;

        const wasConnected = call.state === 'connected' && call.startedAt;
        const durationSec = wasConnected ? Math.max(1, Math.round((Date.now() - call.startedAt) / 1000)) : 0;
        delete activeOpenCalls[callId];

        if (socket.id === call.callerSocketId) {
            if (call.calleeSocketId) {
                io.to(call.calleeSocketId).emit('open_call_ended', { callId, byUsername: openUser.username });
            } else {
                getOpenUserSockets(call.calleeUsername).forEach((sid) => {
                    io.to(sid).emit('open_call_ended', { callId, byUsername: openUser.username });
                });
            }
        } else {
            io.to(call.callerSocketId).emit('open_call_ended', { callId, byUsername: openUser.username });
        }

        const logText = wasConnected
            ? `📞 Voice call • ${formatCallDuration(durationSec)}`
            : '📞 Cancelled voice call';
        saveAndEmitCallLog(call.callerUsername, call.calleeUsername, logText);
    });

    // --- TERMINATE CHAT OR LEAVE GROUP ---
    socket.on('terminate_chat', (data) => {
        const { roomId } = data;
        
        if (activePrivateChats[roomId]) {
            socket.to(roomId).emit('chat_terminated', { message: 'Partner closed the connection. Tunnel destroyed.', roomId });
            delete activePrivateChats[roomId];
        }
        
        if (activeGroups[roomId]) {
            const group = activeGroups[roomId];
            if (group.members.has(socket.id)) {
                group.members.delete(socket.id);
                socket.leave(roomId);
                io.to(roomId).emit('receive_message', { senderId: 'SYSTEM', message: `A user left. Active members: ${group.members.size}`, roomId });
                if (group.members.size === 0) {
                    delete activeGroups[roomId];
                }
            }
        }
    });

    // --- 5. THE KILL SWITCH (Destroys Room on Tab Close) ---
    socket.on('disconnect', () => {
        // Cleanup any active AETHER Open voice call for this socket
        for (const [callId, call] of Object.entries(activeOpenCalls)) {
            if (call.callerSocketId === socket.id || call.calleeSocketId === socket.id) {
                const wasConnected = call.state === 'connected' && call.startedAt;
                const durationSec = wasConnected ? Math.max(1, Math.round((Date.now() - call.startedAt) / 1000)) : 0;
                delete activeOpenCalls[callId];

                if (call.callerSocketId === socket.id) {
                    if (call.calleeSocketId) {
                        io.to(call.calleeSocketId).emit('open_call_ended', { callId, byUsername: call.callerUsername });
                    } else {
                        getOpenUserSockets(call.calleeUsername).forEach((sid) => {
                            io.to(sid).emit('open_call_ended', { callId, byUsername: call.callerUsername });
                        });
                    }
                } else {
                    io.to(call.callerSocketId).emit('open_call_ended', { callId, byUsername: call.calleeUsername });
                }

                const logText = wasConnected
                    ? `📞 Voice call • ${formatCallDuration(durationSec)}`
                    : '📞 Missed voice call';
                saveAndEmitCallLog(call.callerUsername, call.calleeUsername, logText);
            }
        }

        // AETHER Open Cleanup (preserve session token temporarily so reconnecting sockets resume seamlessly)
        if (activeOpenUsers[socket.id]) {
            const { username: disconnectedUsername, mediaToken } = activeOpenUsers[socket.id];
            if (mediaToken && activeOpenTokens[mediaToken] && activeOpenTokens[mediaToken].socketId === socket.id) {
                activeOpenTokens[mediaToken].socketId = null;
                activeOpenTokens[mediaToken].lastActiveAt = Date.now();
            }
            delete activeOpenUsers[socket.id];
            if (getOpenUserSockets(disconnectedUsername).length === 0) {
                emitPresenceUpdate(disconnectedUsername, false);
            }
        }

        // AETHER Secure Cleanup
        const userData = activeUsers[socket.id];
        if (userData) {
            console.log(`[-] Wiping data for: ${userData.userId}`);
            
            // Cleanup Groups (Memory Leak Fix)
            for (const [groupId, group] of Object.entries(activeGroups)) {
                if (group.members.has(socket.id)) {
                    group.members.delete(socket.id);
                    io.to(groupId).emit('receive_message', { senderId: 'SYSTEM', message: `A user left. Active members: ${group.members.size}`, roomId: groupId });
                    if (group.members.size === 0) {
                        console.log(`[x] Group ${groupId} empty. Erasing from RAM.`);
                        delete activeGroups[groupId];
                    }
                }
            }

            // If they were in a chat, destroy the chat
            const roomId = userData.currentRoom;
            if (roomId && activePrivateChats[roomId]) {
                socket.to(roomId).emit('chat_terminated', { message: 'Partner closed the connection. Room destroyed.' });
                delete activePrivateChats[roomId]; // Erase room from RAM
            }
            
            delete usersById[userData.userId]; // Erase from quick lookup
            delete activeUsers[socket.id]; // Erase user from RAM
        }
    });
});

// ==========================================
// AETHER OPEN ENCRYPTED MEDIA BLOB API
// Server only receives/stores opaque AES-256-GCM ciphertext blobs
// ==========================================
app.post(
    '/api/open/media',
    express.raw({ type: 'application/octet-stream', limit: `${MAX_MEDIA_BYTES}b` }),
    (req, res) => {
        const token = req.get('X-Aether-Token');
        const auth = token ? activeOpenTokens[token] : null;
        if (!auth) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        const rawRecipient = req.get('X-Aether-Recipient') || '';
        let recipientUsername = rawRecipient;
        try {
            recipientUsername = decodeURIComponent(rawRecipient);
        } catch { /* keep raw */ }

        if (!recipientUsername || recipientUsername === auth.username) {
            return res.status(400).json({ error: 'Invalid recipient' });
        }
        if (!isContactAccepted(auth.username, recipientUsername)) {
            return res.status(403).json({ error: 'You can only send media to accepted contacts.' });
        }
        const blockState = isBlockedBetween(auth.username, recipientUsername);
        if (blockState.any) {
            return res.status(403).json({
                error: blockState.blockedByA
                    ? 'You blocked this user. Unblock them to send media.'
                    : 'Media could not be delivered.',
            });
        }

        if (!Buffer.isBuffer(req.body) || req.body.length < 28) {
            return res.status(400).json({ error: 'Invalid encrypted media payload.' });
        }
        if (req.body.length > MAX_MEDIA_BYTES) {
            return res.status(413).json({ error: 'Encrypted file exceeds 15 MB limit.' });
        }

        const mediaId = crypto.randomUUID();
        const filePath = path.join(MEDIA_DIR, `${mediaId}.bin`);
        try {
            fs.writeFileSync(filePath, req.body);
            db.prepare(
                'INSERT INTO media_files (id, sender_id, receiver_id, size_bytes) VALUES (?, ?, ?, ?)'
            ).run(mediaId, auth.username, recipientUsername, req.body.length);
            return res.json({ mediaId, sizeBytes: req.body.length });
        } catch (err) {
            console.error('Failed storing encrypted media blob:', err);
            try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch {}
            return res.status(500).json({ error: 'Storage error' });
        }
    }
);

app.get('/api/open/media/:mediaId', (req, res) => {
    const token = req.get('X-Aether-Token');
    const auth = token ? activeOpenTokens[token] : null;
    if (!auth) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    const { mediaId } = req.params;
    if (!MEDIA_ID_REGEX.test(mediaId)) {
        return res.status(400).json({ error: 'Invalid media ID' });
    }

    const row = db.prepare('SELECT id, sender_id, receiver_id FROM media_files WHERE id = ?').get(mediaId);
    if (!row || (row.sender_id !== auth.username && row.receiver_id !== auth.username)) {
        return res.status(404).json({ error: 'Media not found' });
    }

    const filePath = path.join(MEDIA_DIR, `${mediaId}.bin`);
    if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'Media blob missing' });
    }

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    return res.sendFile(filePath);
});

// For production, serve the React build. For dev, Vite handles it.
app.use((req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

function getLocalIpAddresses() {
    const interfaces = os.networkInterfaces();
    const addresses = [];
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
            if (iface.family === 'IPv4' && !iface.internal) {
                addresses.push({ name, address: iface.address });
            }
        }
    }
    return addresses;
}

async function getOrCreateHttpsCreds(localIps) {
    const certsDir = path.join(DATA_DIR, 'certs');
    const keyPath = path.join(certsDir, 'key.pem');
    const certPath = path.join(certsDir, 'cert.pem');
    const ipsPath = path.join(certsDir, 'ips.json');

    const extraEntries = (process.env.EXTRA_SANS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    const currentEntries = [...new Set([...localIps.map((i) => i.address), ...extraEntries])].sort();

    if (fs.existsSync(keyPath) && fs.existsSync(certPath) && fs.existsSync(ipsPath)) {
        try {
            const cachedEntries = JSON.parse(fs.readFileSync(ipsPath, 'utf8'));
            if (JSON.stringify(cachedEntries) === JSON.stringify(currentEntries)) {
                return {
                    key: fs.readFileSync(keyPath, 'utf8'),
                    cert: fs.readFileSync(certPath, 'utf8'),
                };
            }
        } catch (_) { /* regenerate */ }
    }

    const isIpv4 = (val) => /^(\d{1,3}\.){3}\d{1,3}$/.test(val);
    const altNames = [
        { type: 2, value: 'localhost' },
        { type: 7, ip: '127.0.0.1' },
        ...currentEntries.map((entry) =>
            isIpv4(entry) ? { type: 7, ip: entry } : { type: 2, value: entry }
        ),
    ];

    const pems = await selfsigned.generate(
        [{ name: 'commonName', value: 'AETHER Local Network' }],
        {
            days: 365,
            keySize: 2048,
            extensions: [{ name: 'subjectAltName', altNames }],
        }
    );

    if (!fs.existsSync(certsDir)) fs.mkdirSync(certsDir, { recursive: true });
    fs.writeFileSync(keyPath, pems.private);
    fs.writeFileSync(certPath, pems.cert);
    fs.writeFileSync(ipsPath, JSON.stringify(currentEntries));

    return { key: pems.private, cert: pems.cert };
}

const PORT = process.env.PORT || 3210;
const HTTPS_PORT = process.env.HTTPS_PORT || 3211;
const HOST = '0.0.0.0';

let httpServer = null;
let httpsServer = null;

function shutdown(signal) {
    console.log(`\n[AETHER] Received ${signal}, shutting down cleanly...`);
    io.close();
    const closePromises = [];
    if (httpServer) closePromises.push(new Promise((r) => httpServer.close(r)));
    if (httpsServer) closePromises.push(new Promise((r) => httpsServer.close(r)));
    Promise.allSettled(closePromises).finally(() => {
        try {
            db.pragma('wal_checkpoint(TRUNCATE)');
            db.close();
        } catch (_) {}
        process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

(async () => {
    const localIps = getLocalIpAddresses();
    httpServer = http.createServer(app);
    io.attach(httpServer);

    httpServer.listen(PORT, HOST, () => {
        console.log(`=== AETHER SERVER RUNNING (LOCAL & NETWORK) ===`);
        console.log(`Data dir:    ${DATA_DIR}`);
        console.log(`Local HTTP:  http://localhost:${PORT}`);
        localIps.forEach(ip => {
            console.log(`Network HTTP (${ip.name}): http://${ip.address}:${PORT}`);
        });
    });

    try {
        const creds = await getOrCreateHttpsCreds(localIps);
        httpsServer = https.createServer(creds, app);
        io.attach(httpsServer);

        httpsServer.listen(HTTPS_PORT, HOST, () => {
            console.log(`Local HTTPS: https://localhost:${HTTPS_PORT}`);
            localIps.forEach(ip => {
                console.log(`Network HTTPS (${ip.name} - Required for LAN Voice Calls): https://${ip.address}:${HTTPS_PORT}`);
            });
            if (process.env.EXTRA_SANS) {
                console.log(`Extra TLS SANs: ${process.env.EXTRA_SANS}`);
            }
        });
    } catch (err) {
        console.error('Failed to start HTTPS server for LAN WebRTC:', err);
    }
})();