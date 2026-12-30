const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : __dirname;
if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
}
const dbPath = path.join(dataDir, 'aether_open.db');
const db = new Database(dbPath, { verbose: console.log });

// Enable Write-Ahead Logging for better concurrent performance
db.pragma('journal_mode = WAL');

// Initialize schema
const initSchema = () => {
    // Users table
    db.exec(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            nickname TEXT,
            password_hash TEXT NOT NULL,
            e2ee_public_key TEXT,
            e2ee_encrypted_private_key TEXT,
            e2ee_key_salt TEXT,
            e2ee_key_iv TEXT,
            bio TEXT DEFAULT '',
            avatar_color TEXT DEFAULT 'emerald',
            show_online_status INTEGER NOT NULL DEFAULT 1,
            send_read_receipts INTEGER NOT NULL DEFAULT 1,
            show_typing INTEGER NOT NULL DEFAULT 1,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // Migrate existing users table if E2EE or profile columns are missing
    const userCols = new Set(db.prepare('PRAGMA table_info(users)').all().map(c => c.name));
    const userMigrations = [
        ['e2ee_public_key', 'TEXT'],
        ['e2ee_encrypted_private_key', 'TEXT'],
        ['e2ee_key_salt', 'TEXT'],
        ['e2ee_key_iv', 'TEXT'],
        ['bio', "TEXT DEFAULT ''"],
        ['avatar_color', "TEXT DEFAULT 'emerald'"],
        ['show_online_status', 'INTEGER NOT NULL DEFAULT 1'],
        ['send_read_receipts', 'INTEGER NOT NULL DEFAULT 1'],
        ['show_typing', 'INTEGER NOT NULL DEFAULT 1'],
    ];
    for (const [col, def] of userMigrations) {
        if (!userCols.has(col)) {
            db.exec(`ALTER TABLE users ADD COLUMN ${col} ${def};`);
        }
    }

    // Contacts table (user1 is sender, user2 is receiver, status is 'PENDING' or 'ACCEPTED')
    db.exec(`
        CREATE TABLE IF NOT EXISTS contacts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user1 TEXT NOT NULL,
            user2 TEXT NOT NULL,
            status TEXT NOT NULL CHECK(status IN ('PENDING', 'ACCEPTED')),
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(user1, user2),
            FOREIGN KEY (user1) REFERENCES users(username),
            FOREIGN KEY (user2) REFERENCES users(username)
        );
    `);

    // Messages table
    db.exec(`
        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sender_id TEXT NOT NULL,
            receiver_id TEXT NOT NULL,
            content TEXT NOT NULL,
            timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (sender_id) REFERENCES users(username),
            FOREIGN KEY (receiver_id) REFERENCES users(username)
        );
    `);

    // Per-user per-chat settings table (mute, block, pin, alias, read cursor)
    db.exec(`
        CREATE TABLE IF NOT EXISTS chat_settings (
            user_username TEXT NOT NULL,
            partner_username TEXT NOT NULL,
            is_muted INTEGER NOT NULL DEFAULT 0,
            is_blocked INTEGER NOT NULL DEFAULT 0,
            is_pinned INTEGER NOT NULL DEFAULT 0,
            alias TEXT DEFAULT '',
            last_read_message_id INTEGER NOT NULL DEFAULT 0,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (user_username, partner_username),
            FOREIGN KEY (user_username) REFERENCES users(username),
            FOREIGN KEY (partner_username) REFERENCES users(username)
        );
    `);

    // Migrate existing chat_settings table if last_read_message_id is missing
    const settingsCols = new Set(db.prepare('PRAGMA table_info(chat_settings)').all().map(c => c.name));
    if (!settingsCols.has('last_read_message_id')) {
        db.exec('ALTER TABLE chat_settings ADD COLUMN last_read_message_id INTEGER NOT NULL DEFAULT 0;');
    }

    // Opaque encrypted media blob index (NO filename, NO MIME type, NO content stored)
    db.exec(`
        CREATE TABLE IF NOT EXISTS media_files (
            id TEXT PRIMARY KEY,
            sender_id TEXT NOT NULL,
            receiver_id TEXT NOT NULL,
            size_bytes INTEGER NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (sender_id) REFERENCES users(username),
            FOREIGN KEY (receiver_id) REFERENCES users(username)
        );
    `);
};

initSchema();

module.exports = db;
