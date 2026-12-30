// Browser-native End-to-End Encryption (Web Crypto API — zero external dependencies)
// Identity / Key Exchange: ECDH P-256
// Key Derivation: HKDF-SHA-256 (pairwise) & PBKDF2-SHA-256 (key wrapping / group passcode)
// Message Cipher: AES-256-GCM with fresh random 96-bit IV per message

const ENVELOPE_TAG = 'v1';
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

export function isWebCryptoAvailable() {
  return Boolean(window.isSecureContext && window.crypto && window.crypto.subtle);
}

function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < arr.length; i += chunk) {
    binary += String.fromCharCode(...arr.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function assertWebCrypto() {
  if (!isWebCryptoAvailable()) {
    throw new Error(
      'End-to-end encryption requires a secure browser context (HTTPS or localhost).'
    );
  }
}

// Generate an ECDH P-256 keypair (used for both persistent Open identity and ephemeral Secure rooms)
export async function generateIdentityKeyPair() {
  assertWebCrypto();
  return window.crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
}

export async function exportPublicKeyJwk(publicKey) {
  assertWebCrypto();
  return window.crypto.subtle.exportKey('jwk', publicKey);
}

export async function importPublicKeyJwk(jwkOrString) {
  assertWebCrypto();
  const jwk = typeof jwkOrString === 'string' ? JSON.parse(jwkOrString) : jwkOrString;
  return window.crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );
}

// Derive an AES-256-GCM wrapping key from a password + random salt via PBKDF2-SHA-256
async function deriveWrappingKey(password, saltBytes, iterations = 250000) {
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    TEXT_ENCODER.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

// Encrypt a private key JWK with the user's password before uploading to the server
export async function encryptPrivateKeyWithPassword(privateKey, password) {
  assertWebCrypto();
  const privJwk = await window.crypto.subtle.exportKey('jwk', privateKey);
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const wrapKey = await deriveWrappingKey(password, salt);

  const encrypted = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    wrapKey,
    TEXT_ENCODER.encode(JSON.stringify(privJwk))
  );

  return {
    encryptedPrivateKey: bytesToBase64(encrypted),
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
  };
}

// Decrypt the password-wrapped private key downloaded on login (stays strictly in RAM)
export async function decryptPrivateKeyWithPassword(encryptedPrivateKeyB64, saltB64, ivB64, password) {
  assertWebCrypto();
  const salt = base64ToBytes(saltB64);
  const iv = base64ToBytes(ivB64);
  const ciphertext = base64ToBytes(encryptedPrivateKeyB64);
  const wrapKey = await deriveWrappingKey(password, salt);

  const decrypted = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    wrapKey,
    ciphertext
  );

  const privJwk = JSON.parse(TEXT_DECODER.decode(decrypted));
  return window.crypto.subtle.importKey(
    'jwk',
    privJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
}

// Create a brand new password-wrapped key bundle ready for registration / migration
export async function createEncryptedKeyBundle(password) {
  const keyPair = await generateIdentityKeyPair();
  const publicKeyJwk = await exportPublicKeyJwk(keyPair.publicKey);
  const wrapped = await encryptPrivateKeyWithPassword(keyPair.privateKey, password);
  return {
    keyPair,
    publicKeyJwk,
    bundle: {
      publicKey: JSON.stringify(publicKeyJwk),
      encryptedPrivateKey: wrapped.encryptedPrivateKey,
      salt: wrapped.salt,
      iv: wrapped.iv,
    },
  };
}

// Derive a shared AES-256-GCM conversation key using ECDH P-256 + HKDF-SHA-256
export async function deriveConversationKey(myPrivateKey, partnerPublicKeyJwk, infoLabel = 'AETHER-E2EE-V1') {
  assertWebCrypto();
  const partnerPubKey = await importPublicKeyJwk(partnerPublicKeyJwk);
  const sharedBits = await window.crypto.subtle.deriveBits(
    { name: 'ECDH', public: partnerPubKey },
    myPrivateKey,
    256
  );

  const hkdfKey = await window.crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  return window.crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: TEXT_ENCODER.encode('AETHER-SHARED-KEY-SALT'),
      info: TEXT_ENCODER.encode(infoLabel),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

// Derive a shared AES-256-GCM key for AETHER Secure groups from groupId + groupPasscode
export async function deriveGroupKey(groupId, groupPasscode) {
  assertWebCrypto();
  const saltDigest = await window.crypto.subtle.digest(
    'SHA-256',
    TEXT_ENCODER.encode(`AETHER-SECURE-GROUP-V1:${groupId}`)
  );
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    TEXT_ENCODER.encode(`${groupId}:${groupPasscode}`),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: new Uint8Array(saltDigest),
      iterations: 200000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

// Encrypt plaintext into a compact JSON envelope string safe for Socket.IO and SQLite TEXT columns
export async function encryptMessage(aesKey, plaintext) {
  assertWebCrypto();
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const ct = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    TEXT_ENCODER.encode(plaintext)
  );
  return JSON.stringify({
    __e2ee: ENVELOPE_TAG,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(ct),
  });
}

export function isEncryptedEnvelope(content) {
  if (typeof content !== 'string' || !content.startsWith('{"__e2ee":"')) return false;
  try {
    const parsed = JSON.parse(content);
    return parsed && parsed.__e2ee === ENVELOPE_TAG && typeof parsed.iv === 'string' && typeof parsed.ct === 'string';
  } catch {
    return false;
  }
}

export async function decryptMessage(aesKey, content) {
  if (!isEncryptedEnvelope(content)) {
    return { text: content, encrypted: false, failed: false };
  }
  if (!aesKey) {
    return { text: '🔒 Encrypted message (waiting for key exchange...)', encrypted: true, failed: true };
  }
  try {
    const parsed = JSON.parse(content);
    const iv = base64ToBytes(parsed.iv);
    const ct = base64ToBytes(parsed.ct);
    const pt = await window.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
    return { text: TEXT_DECODER.decode(pt), encrypted: true, failed: false };
  } catch {
    return { text: '🔒 Unable to decrypt message (key mismatch or tampered data)', encrypted: true, failed: true };
  }
}

// Compute a human-comparable 24-hex-character safety number for MITM key verification
export async function computeSafetyFingerprint(pubJwkA, pubJwkB) {
  assertWebCrypto();
  const norm = (k) => {
    const obj = typeof k === 'string' ? JSON.parse(k) : k;
    return `${obj.x || ''}.${obj.y || ''}`;
  };
  const pair = [norm(pubJwkA), norm(pubJwkB)].sort().join('|');
  const digest = new Uint8Array(await window.crypto.subtle.digest('SHA-256', TEXT_ENCODER.encode(pair)));
  const hex = Array.from(digest.subarray(0, 12))
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  return hex.match(/.{1,4}/g).join(' ');
}

// Compute a fingerprint for a single user's own public key
export async function computePublicKeyFingerprint(pubJwk) {
  assertWebCrypto();
  const obj = typeof pubJwk === 'string' ? JSON.parse(pubJwk) : pubJwk;
  const norm = `${obj.x || ''}.${obj.y || ''}`;
  const digest = new Uint8Array(await window.crypto.subtle.digest('SHA-256', TEXT_ENCODER.encode(norm)));
  const hex = Array.from(digest.subarray(0, 12))
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  return hex.match(/.{1,4}/g).join(' ');
}

// ==========================================
// E2EE BINARY MEDIA HELPERS
// ==========================================

export function arrayBufferToBase64(buffer) {
  return bytesToBase64(new Uint8Array(buffer));
}

export function base64ToArrayBuffer(b64) {
  return base64ToBytes(b64).buffer;
}

// Encrypt raw binary bytes into [12-byte IV][AES-256-GCM ciphertext + 16-byte tag]
export async function encryptBytes(aesKey, arrayBuffer) {
  assertWebCrypto();
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const ct = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    arrayBuffer
  );
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ct), 12);
  return out;
}

// Decrypt binary buffer formatted as [12-byte IV][AES-256-GCM ciphertext + 16-byte tag]
export async function decryptBytes(aesKey, encryptedBuffer) {
  assertWebCrypto();
  const bytes = encryptedBuffer instanceof Uint8Array ? encryptedBuffer : new Uint8Array(encryptedBuffer);
  if (bytes.byteLength < 28) {
    throw new Error('Encrypted media payload is truncated.');
  }
  const iv = bytes.subarray(0, 12);
  const ct = bytes.subarray(12);
  return window.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
}

// Safe media metadata envelope (sent INSIDE the encrypted E2EE message JSON)
export const MEDIA_TAG = 'aether_media_v1';

export function buildMediaEnvelope({ mediaId, name, mime, size, caption = '', dataB64 = null }) {
  const payload = {
    __aetherMedia: MEDIA_TAG,
    name: String(name || 'file').slice(0, 200),
    mime: String(mime || 'application/octet-stream').slice(0, 120),
    size: Number(size) || 0,
    caption: String(caption || '').slice(0, 1000),
  };
  if (mediaId) payload.mediaId = mediaId;
  if (dataB64) payload.dataB64 = dataB64;
  return JSON.stringify(payload);
}

export function parseMediaEnvelope(text) {
  if (typeof text !== 'string' || !text.startsWith('{"__aetherMedia":"')) return null;
  try {
    const obj = JSON.parse(text);
    if (obj && obj.__aetherMedia === MEDIA_TAG) return obj;
    return null;
  } catch {
    return null;
  }
}

// Render SVG as a downloadable file rather than inline image for extra XSS defense
const SAFE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
]);

export function getMediaCategory(mime) {
  const m = String(mime || '').toLowerCase();
  if (SAFE_IMAGE_MIMES.has(m)) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  return 'file';
}

export function formatFileSize(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}

export function describeMediaForText(media) {
  const cat = getMediaCategory(media.mime);
  const label = cat === 'image' ? 'Photo' : cat === 'video' ? 'Video' : cat === 'audio' ? 'Audio' : 'File';
  const base = `[${label}] ${media.name} (${formatFileSize(media.size)})`;
  return media.caption ? `${base} — ${media.caption}` : base;
}
