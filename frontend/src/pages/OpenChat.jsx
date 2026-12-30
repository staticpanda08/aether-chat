import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { socket } from '../socket';
import {
  ArrowLeft,
  Send,
  CheckCheck,
  ShieldCheck,
  Phone,
  SlidersHorizontal,
  BellOff,
  Ban,
  Pin,
  Lock,
  Paperclip,
  X,
  FileText,
  Loader2,
} from 'lucide-react';
import { useOpenCall } from '../OpenCallContext';
import OpenChatSettingsPanel from '../components/OpenChatSettingsPanel';
import EncryptedMediaBubble from '../components/EncryptedMediaBubble';
import { getAvatarGradient } from '../utils/avatarColors';
import {
  deriveConversationKey,
  encryptMessage,
  decryptMessage,
  computeSafetyFingerprint,
  isEncryptedEnvelope,
  encryptBytes,
  buildMediaEnvelope,
  parseMediaEnvelope,
  describeMediaForText,
  formatFileSize,
  getMediaCategory,
} from '../crypto/e2ee';

const MAX_OPEN_FILE_BYTES = 15 * 1024 * 1024; // 15 MB raw

const DEFAULT_SETTINGS = { isMuted: false, isBlocked: false, isPinned: false, alias: '' };

const OpenChat = ({ sessionData }) => {
  const { partnerUsername } = useParams();
  const navigate = useNavigate();
  const { callState, startVoiceCall } = useOpenCall();
  const [messages, setMessages] = useState([]);
  const [partnerNickname, setPartnerNickname] = useState('');
  const [partnerBio, setPartnerBio] = useState('');
  const [partnerAvatarColor, setPartnerAvatarColor] = useState('emerald');
  const [isOnline, setIsOnline] = useState(false);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [blockedByPartner, setBlockedByPartner] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [chatNotice, setChatNotice] = useState('');
  const [highlightedIdx, setHighlightedIdx] = useState(null);
  const [inputValue, setInputValue] = useState('');
  const [e2eeStatus, setE2eeStatus] = useState('loading'); // 'loading' | 'ready' | 'missing_partner_key' | 'error'
  const [safetyNumber, setSafetyNumber] = useState('');
  const [sharedKey, setSharedKey] = useState(null);
  const [pendingFile, setPendingFile] = useState(null); // { file, previewUrl? }
  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [lightboxImage, setLightboxImage] = useState(null); // { url, name }
  const [partnerLastReadId, setPartnerLastReadId] = useState(0);
  const [partnerIsTyping, setPartnerIsTyping] = useState(false);
  const chatEndRef = useRef(null);
  const inputRef = useRef(null);
  const fileInputRef = useRef(null);
  const msgRefs = useRef({});
  const noticeTimerRef = useRef(null);
  const sharedKeyRef = useRef(null);
  const rawMessagesRef = useRef([]);
  const mediaUrlsRef = useRef(new Map());
  const typingStopTimerRef = useRef(null);
  const partnerTypingTimeoutRef = useRef(null);
  const lastTypingEmitRef = useRef(0);
  const isTypingEmittedRef = useRef(false);

  const emitTyping = (typing) => {
    if (!socket.connected || settings.isBlocked || blockedByPartner) return;
    if (typing) {
      const now = Date.now();
      if (!isTypingEmittedRef.current || now - lastTypingEmitRef.current > 1500) {
        socket.emit('open_typing', { partnerUsername, isTyping: true });
        isTypingEmittedRef.current = true;
        lastTypingEmitRef.current = now;
      }
      if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = setTimeout(() => {
        if (isTypingEmittedRef.current) {
          socket.emit('open_typing', { partnerUsername, isTyping: false });
          isTypingEmittedRef.current = false;
        }
      }, 2200);
    } else {
      if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
      if (isTypingEmittedRef.current) {
        socket.emit('open_typing', { partnerUsername, isTyping: false });
        isTypingEmittedRef.current = false;
      }
    }
  };

  const revokeAllMediaUrls = () => {
    for (const url of mediaUrlsRef.current.values()) {
      URL.revokeObjectURL(url);
    }
    mediaUrlsRef.current.clear();
  };

  const clearPendingFile = () => {
    setPendingFile((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const stageFile = (file) => {
    if (!file) return;
    if (file.size > MAX_OPEN_FILE_BYTES) {
      flashNotice(`File is too large (${formatFileSize(file.size)}). Max size is 15 MB.`);
      return;
    }
    if (file.size === 0) {
      flashNotice('Cannot send an empty file.');
      return;
    }
    setPendingFile((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      const previewUrl = getMediaCategory(file.type) === 'image' ? URL.createObjectURL(file) : null;
      return { file, previewUrl };
    });
    if (inputRef.current) inputRef.current.focus();
  };

  const flashNotice = (text) => {
    setChatNotice(text);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setChatNotice(''), 3800);
  };

  useEffect(() => {
    let cancelled = false;
    sharedKeyRef.current = null;
    setSharedKey(null);
    rawMessagesRef.current = [];
    setE2eeStatus('loading');
    setSafetyNumber('');
    setPartnerLastReadId(0);
    setPartnerIsTyping(false);
    revokeAllMediaUrls();
    clearPendingFile();
    socket.emit('open_get_history', { partnerUsername });

    const hydrateMessage = (m, res) => {
      const media = parseMediaEnvelope(res.text);
      return {
        ...m,
        displayContent: media ? describeMediaForText(media) : res.text,
        media,
        isEncrypted: res.encrypted,
        decryptFailed: res.failed,
      };
    };

    const decryptAllMessages = async (rawList, aesKey) => {
      return Promise.all(
        rawList.map(async (m) => {
          if (!isEncryptedEnvelope(m.content)) {
            return { ...m, displayContent: m.content, media: null, isEncrypted: false, decryptFailed: false };
          }
          const res = await decryptMessage(aesKey, m.content);
          return hydrateMessage(m, res);
        })
      );
    };

    const setupKeyAndDecrypt = async (partnerPubKey, rawList) => {
      if (!partnerPubKey || !sessionData.e2eePrivateKey) {
        sharedKeyRef.current = null;
        if (!cancelled) {
          setSharedKey(null);
          setE2eeStatus('missing_partner_key');
          setSafetyNumber('');
          const dec = await decryptAllMessages(rawList, null);
          if (!cancelled) setMessages(dec);
        }
        return;
      }

      try {
        const aesKey = await deriveConversationKey(
          sessionData.e2eePrivateKey,
          partnerPubKey,
          'AETHER-OPEN-E2EE-V1'
        );
        const fingerprint = sessionData.e2eePublicKey
          ? await computeSafetyFingerprint(sessionData.e2eePublicKey, partnerPubKey)
          : '';
        if (cancelled) return;
        sharedKeyRef.current = aesKey;
        setSharedKey(aesKey);
        setSafetyNumber(fingerprint);
        setE2eeStatus('ready');
        const dec = await decryptAllMessages(rawList, aesKey);
        if (!cancelled) setMessages(dec);
      } catch (err) {
        console.error('Failed deriving Open E2EE key:', err);
        if (!cancelled) {
          setSharedKey(null);
          setE2eeStatus('error');
          const dec = await decryptAllMessages(rawList, null);
          if (!cancelled) setMessages(dec);
        }
      }
    };

    const handleHistory = async (data) => {
      if (data.partnerUsername === partnerUsername) {
        const list = data.messages || [];
        rawMessagesRef.current = list;
        setPartnerNickname(data.partnerNickname || '');
        setPartnerBio(data.partnerBio || '');
        if (data.partnerAvatarColor) setPartnerAvatarColor(data.partnerAvatarColor);
        if (typeof data.isOnline === 'boolean') setIsOnline(data.isOnline);
        if (data.settings) setSettings({ ...DEFAULT_SETTINGS, ...data.settings });
        setBlockedByPartner(!!data.blockedByPartner);
        if (typeof data.partnerLastReadMessageId === 'number') {
          setPartnerLastReadId((prev) => Math.max(prev, data.partnerLastReadMessageId));
        }
        await setupKeyAndDecrypt(data.partnerPublicKey, list);
      }
    };

    const handlePartnerPubkeyUpdated = async (data) => {
      if (data.partnerUsername === partnerUsername && data.publicKey) {
        await setupKeyAndDecrypt(data.publicKey, rawMessagesRef.current);
        flashNotice(`End-to-end encryption enabled with @${partnerUsername}.`);
      }
    };

    const handleReceiveMessage = async (msg) => {
      if (
        (msg.sender_id === sessionData.username && msg.receiver_id === partnerUsername) ||
        (msg.sender_id === partnerUsername && msg.receiver_id === sessionData.username)
      ) {
        rawMessagesRef.current = [...rawMessagesRef.current, msg];
        if (msg.sender_id === partnerUsername) {
          setPartnerIsTyping(false);
          if (partnerTypingTimeoutRef.current) clearTimeout(partnerTypingTimeoutRef.current);
          if (msg.id) {
            socket.emit('open_mark_read', { partnerUsername, messageId: msg.id });
          }
        }
        if (!isEncryptedEnvelope(msg.content)) {
          setMessages((prev) => [
            ...prev,
            { ...msg, displayContent: msg.content, media: null, isEncrypted: false, decryptFailed: false },
          ]);
          return;
        }
        const res = await decryptMessage(sharedKeyRef.current, msg.content);
        setMessages((prev) => [...prev, hydrateMessage(msg, res)]);
      }
    };

    const handlePartnerProfileUpdated = (data) => {
      if (data.partnerUsername !== partnerUsername) return;
      if (typeof data.nickname === 'string') setPartnerNickname(data.nickname);
      if (typeof data.bio === 'string') setPartnerBio(data.bio);
      if (data.avatarColor) setPartnerAvatarColor(data.avatarColor);
    };

    const handlePresenceUpdate = (data) => {
      if (data.username === partnerUsername) {
        setIsOnline(data.isOnline);
        if (!data.isOnline) setPartnerIsTyping(false);
      }
    };

    const handlePartnerRead = (data) => {
      if (data.partnerUsername === partnerUsername && typeof data.lastReadMessageId === 'number') {
        setPartnerLastReadId((prev) => Math.max(prev, data.lastReadMessageId));
      }
    };

    const handlePartnerTyping = (data) => {
      if (data.partnerUsername !== partnerUsername) return;
      if (partnerTypingTimeoutRef.current) clearTimeout(partnerTypingTimeoutRef.current);
      if (data.isTyping) {
        setPartnerIsTyping(true);
        partnerTypingTimeoutRef.current = setTimeout(() => setPartnerIsTyping(false), 4500);
      } else {
        setPartnerIsTyping(false);
      }
    };

    const handleSettingsUpdated = (data) => {
      if (data.partnerUsername === partnerUsername && data.settings) {
        setSettings({ ...DEFAULT_SETTINGS, ...data.settings });
      }
    };

    const handlePartnerBlockStatus = (data) => {
      if (data.partnerUsername === partnerUsername) {
        setBlockedByPartner(!!data.blockedByPartner);
        if (data.blockedByPartner) {
          setIsOnline(false);
        }
      }
    };

    const handleChatCleared = (data) => {
      if (data.partnerUsername === partnerUsername) {
        rawMessagesRef.current = [];
        revokeAllMediaUrls();
        setPartnerLastReadId(0);
        setMessages([]);
        flashNotice(
          data.clearedBy === sessionData.username
            ? 'Chat history and media cleared from server.'
            : `@${data.clearedBy} cleared the chat history.`
        );
      }
    };

    const handleChatWiped = (data) => {
      if (data.partnerUsername === partnerUsername) {
        revokeAllMediaUrls();
        navigate('/open/dashboard', {
          replace: true,
          state: {
            notice:
              data.wipedBy === sessionData.username
                ? `All data with @${partnerUsername} was permanently deleted from the server.`
                : `@${data.wipedBy} deleted this chat and cleared all data from the server.`,
          },
        });
      }
    };

    const handleChatError = (data) => {
      if (!data.partnerUsername || data.partnerUsername === partnerUsername) {
        flashNotice(data.message || 'Action could not be completed.');
      }
    };

    const handleSessionResumed = () => {
      // Re-sync history & online status after any idle disconnect or mobile sleep
      socket.emit('open_get_history', { partnerUsername });
    };

    socket.on('open_history', handleHistory);
    socket.on('open_session_resumed', handleSessionResumed);
    socket.on('open_partner_pubkey_updated', handlePartnerPubkeyUpdated);
    socket.on('open_receive_message', handleReceiveMessage);
    socket.on('open_presence_update', handlePresenceUpdate);
    socket.on('open_partner_profile_updated', handlePartnerProfileUpdated);
    socket.on('open_partner_read', handlePartnerRead);
    socket.on('open_partner_typing', handlePartnerTyping);
    socket.on('open_chat_settings_updated', handleSettingsUpdated);
    socket.on('open_partner_block_status', handlePartnerBlockStatus);
    socket.on('open_chat_cleared', handleChatCleared);
    socket.on('open_chat_wiped', handleChatWiped);
    socket.on('open_chat_error', handleChatError);

    return () => {
      cancelled = true;
      revokeAllMediaUrls();
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
      if (partnerTypingTimeoutRef.current) clearTimeout(partnerTypingTimeoutRef.current);
      if (isTypingEmittedRef.current && socket.connected) {
        socket.emit('open_typing', { partnerUsername, isTyping: false });
        isTypingEmittedRef.current = false;
      }
      socket.off('open_history', handleHistory);
      socket.off('open_session_resumed', handleSessionResumed);
      socket.off('open_partner_pubkey_updated', handlePartnerPubkeyUpdated);
      socket.off('open_receive_message', handleReceiveMessage);
      socket.off('open_presence_update', handlePresenceUpdate);
      socket.off('open_partner_profile_updated', handlePartnerProfileUpdated);
      socket.off('open_partner_read', handlePartnerRead);
      socket.off('open_partner_typing', handlePartnerTyping);
      socket.off('open_chat_settings_updated', handleSettingsUpdated);
      socket.off('open_partner_block_status', handlePartnerBlockStatus);
      socket.off('open_chat_cleared', handleChatCleared);
      socket.off('open_chat_wiped', handleChatWiped);
      socket.off('open_chat_error', handleChatError);
    };
  }, [partnerUsername, sessionData.username, sessionData.e2eePrivateKey, sessionData.e2eePublicKey, navigate]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, partnerIsTyping]);

  const emitMessageWithResume = (encryptedPayload) => {
    return new Promise((resolve) => {
      const sendOnce = (allowRetry) => {
        if (!socket.connected) {
          socket.connect();
          return resolve({ ok: false, error: 'Reconnecting to server. Please try again in a moment.' });
        }
        socket.timeout(8000).emit(
          'open_send_message',
          { receiverUsername: partnerUsername, message: encryptedPayload },
          (err, ack) => {
            if (!err && ack?.ok) {
              return resolve({ ok: true, id: ack.id });
            }
            if (allowRetry && ack?.error === 'SESSION_EXPIRED' && sessionData.mediaToken) {
              socket.timeout(5000).emit(
                'open_resume_session',
                { token: sessionData.mediaToken },
                (rErr, rAck) => {
                  if (!rErr && rAck?.ok) {
                    sendOnce(false);
                  } else {
                    resolve({ ok: false, error: 'Session expired. Please sign in again.' });
                  }
                }
              );
              return;
            }
            resolve({
              ok: false,
              error: ack?.error || (err ? 'Send timed out. Check your connection and retry.' : 'Message could not be sent.'),
            });
          }
        );
      };
      sendOnce(true);
    });
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (settings.isBlocked || blockedByPartner || isUploadingMedia) return;
    const txt = inputValue.trim();
    if (!txt && !pendingFile) return;
    emitTyping(false);

    if (!socket.connected) {
      socket.connect();
      flashNotice('Reconnecting to server... Please wait a moment and press Enter again.');
      return;
    }

    if (!sharedKeyRef.current) {
      flashNotice(
        e2eeStatus === 'missing_partner_key'
          ? `Waiting for @${partnerUsername} to log in once to enable E2EE.`
          : 'Encryption key not ready yet. Please try again in a moment.'
      );
      return;
    }

    // Encrypted Media Upload Flow
    if (pendingFile) {
      setIsUploadingMedia(true);
      try {
        const file = pendingFile.file;
        const rawBytes = await file.arrayBuffer();
        const encryptedBytes = await encryptBytes(sharedKeyRef.current, rawBytes);

        const uploadRes = await fetch('/api/open/media', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Aether-Token': sessionData.mediaToken || '',
            'X-Aether-Recipient': encodeURIComponent(partnerUsername),
          },
          body: encryptedBytes,
        });

        const uploadData = await uploadRes.json().catch(() => ({}));
        if (!uploadRes.ok || !uploadData.mediaId) {
          throw new Error(uploadData.error || 'Encrypted upload failed');
        }

        const mediaJson = buildMediaEnvelope({
          mediaId: uploadData.mediaId,
          name: file.name || 'attachment',
          mime: file.type || 'application/octet-stream',
          size: file.size,
          caption: txt,
        });
        const encryptedPayload = await encryptMessage(sharedKeyRef.current, mediaJson);
        const sendResult = await emitMessageWithResume(encryptedPayload);
        if (!sendResult.ok) {
          throw new Error(sendResult.error);
        }

        clearPendingFile();
        setInputValue('');
        if (inputRef.current) inputRef.current.focus();
      } catch (err) {
        console.error('Encrypted media send failed:', err);
        flashNotice(err?.message || 'Failed to encrypt and upload file. Nothing was sent.');
      } finally {
        setIsUploadingMedia(false);
      }
      return;
    }

    try {
      const encryptedPayload = await encryptMessage(sharedKeyRef.current, txt);
      setInputValue('');
      const sendResult = await emitMessageWithResume(encryptedPayload);
      if (!sendResult.ok) {
        setInputValue((prev) => prev || txt);
        flashNotice(sendResult.error);
      }
      if (inputRef.current) inputRef.current.focus();
    } catch (err) {
      console.error('Encryption failed:', err);
      flashNotice('Failed to encrypt message. Nothing was sent.');
    }
  };

  const handlePaste = (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          stageFile(file);
          return;
        }
      }
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (settings.isBlocked || blockedByPartner) return;
    const file = e.dataTransfer?.files?.[0];
    if (file) stageFile(file);
  };

  const handleUpdateSettings = (patch) => {
    socket.emit('open_update_chat_settings', { partnerUsername, ...patch });
    if (typeof patch.isMuted === 'boolean') {
      flashNotice(patch.isMuted ? 'Notifications muted for this chat.' : 'Notifications unmuted.');
    } else if (typeof patch.isPinned === 'boolean') {
      flashNotice(patch.isPinned ? 'Chat pinned to top.' : 'Chat unpinned.');
    } else if (typeof patch.isBlocked === 'boolean') {
      flashNotice(patch.isBlocked ? `@${partnerUsername} has been blocked.` : `@${partnerUsername} has been unblocked.`);
    } else if (typeof patch.alias === 'string') {
      flashNotice(patch.alias ? 'Custom alias saved.' : 'Custom alias cleared.');
    }
  };

  const handleClearChat = () => {
    socket.emit('open_clear_chat', { partnerUsername });
  };

  const handleWipeAllData = () => {
    socket.emit('open_wipe_chat_data', { partnerUsername });
  };

  const handleJumpToMessage = (idx) => {
    const el = msgRefs.current[idx];
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedIdx(idx);
    setTimeout(() => setHighlightedIdx((prev) => (prev === idx ? null : prev)), 2200);
  };

  const formatTime = (ts) => {
    if (!ts) return '';
    try {
      const d = new Date(ts.includes('T') ? ts : ts.replace(' ', 'T') + 'Z');
      if (isNaN(d.getTime())) return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  const displayName = settings.alias || partnerNickname || `@${partnerUsername}`;
  const avatarInitial = (settings.alias || partnerNickname || partnerUsername).charAt(0).toUpperCase();
  const isCallBlocked = settings.isBlocked || blockedByPartner;

  return (
    <div
      className={`open-chat-room animate-fade-in ${isDragging ? 'dragging-file' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!settings.isBlocked && !blockedByPartner) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={handleDrop}
    >
      {isDragging && (
        <div className="aether-drop-overlay">
          <Lock size={28} />
          <strong>Drop file to encrypt &amp; send</strong>
          <span>AES-256-GCM encrypted before leaving your browser (max 15 MB)</span>
        </div>
      )}
      {/* HEADER */}
      <header className="open-chat-header">
        <div className="open-header-left">
          <button
            className="open-back-btn"
            onClick={() => navigate('/open/dashboard')}
            title="Back to Dashboard"
          >
            <ArrowLeft size={22} />
          </button>

          <button
            type="button"
            className="open-header-profile-btn"
            onClick={() => setShowSettings(true)}
            title="Open chat settings"
          >
            <div className="open-avatar" style={{ background: getAvatarGradient(partnerAvatarColor) }}>
              {avatarInitial}
            </div>

            <div className="open-header-details">
              <span className="open-header-name">
                {displayName}
                {settings.isPinned && <Pin size={12} className="open-inline-icon accent" />}
                {settings.isMuted && <BellOff size={12} className="open-inline-icon muted" />}
                {settings.isBlocked && <Ban size={12} className="open-inline-icon danger" />}
              </span>
              <span className="open-header-status">
                {settings.isBlocked ? (
                  <span style={{ color: '#fca5a5' }}>Blocked</span>
                ) : partnerIsTyping ? (
                  <span className="open-typing-status">typing...</span>
                ) : isOnline ? (
                  <>
                    <span className="open-status-dot"></span>
                    <span style={{ color: '#63d3a2', fontWeight: 500 }}>Online</span>
                  </>
                ) : (
                  <span>@{partnerUsername}</span>
                )}
              </span>
            </div>
          </button>
        </div>

        <div className="open-chat-header-actions">
          <button
            type="button"
            className="open-call-header-btn"
            onClick={() => startVoiceCall(partnerUsername, displayName)}
            disabled={callState.status !== 'idle' || isCallBlocked}
            title={
              isCallBlocked
                ? 'Voice calls unavailable while blocked'
                : callState.status !== 'idle'
                ? 'Already in a call'
                : `Voice call ${displayName}`
            }
          >
            <Phone size={18} />
          </button>
          <button
            type="button"
            className={`open-call-header-btn open-settings-trigger ${showSettings ? 'active' : ''}`}
            onClick={() => setShowSettings(true)}
            title="Chat settings"
            aria-label="Chat settings"
          >
            <SlidersHorizontal size={17} />
          </button>
          <div
            className="open-persistence-badge"
            title={
              e2eeStatus === 'ready'
                ? 'End-to-End Encrypted (ECDH P-256 + AES-256-GCM)'
                : 'Waiting for partner E2EE key'
            }
          >
            <ShieldCheck size={14} />
            <span>{e2eeStatus === 'ready' ? 'E2EE' : 'Key pending'}</span>
          </div>
        </div>
      </header>

      {chatNotice && (
        <div className="open-chat-notice animate-fade-in">
          {chatNotice}
        </div>
      )}

      {/* MESSAGES */}
      <div className="open-chat-messages">
        <div className="open-system-pill">
          {e2eeStatus === 'ready'
            ? '🔒 End-to-end encrypted (ECDH P-256 + AES-256-GCM). Only ciphertext leaves your browser.'
            : e2eeStatus === 'missing_partner_key'
            ? `⚠️ Waiting for @${partnerUsername} to log in once to activate end-to-end encryption. Sending is paused so plaintext is never sent.`
            : 'Initializing end-to-end encryption keys...'}
        </div>

        {messages.length === 0 ? (
          <div className="open-conversation-empty">
            <div className="open-avatar open-empty-avatar">
              {avatarInitial}
            </div>
            <h4>{displayName}</h4>
            <p>
              Start of your conversation. Send a message to get started!
            </p>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isCallLog =
              msg.content?.startsWith('📞 Voice call') ||
              msg.content === '📞 Missed voice call' ||
              msg.content === '📞 Cancelled voice call';
            if (isCallLog) {
              return (
                <div
                  key={msg.id || idx}
                  ref={(el) => { msgRefs.current[idx] = el; }}
                  className={`open-system-pill ${highlightedIdx === idx ? 'open-msg-highlight' : ''}`}
                >
                  {msg.content} &middot; {formatTime(msg.timestamp)}
                </div>
              );
            }
            const isMine = msg.sender_id === sessionData.username;
            return (
              <div
                key={msg.id || idx}
                ref={(el) => { msgRefs.current[idx] = el; }}
                className={`open-bubble ${isMine ? 'open-bubble-sent' : 'open-bubble-received'} ${highlightedIdx === idx ? 'open-msg-highlight' : ''}`}
              >
                {!isMine && (
                  <span style={{
                    fontSize: '0.78rem',
                    color: '#63d3a2',
                    fontWeight: 600,
                    marginBottom: '2px',
                  }}>
                    {displayName}
                  </span>
                )}
                {msg.media ? (
                  <EncryptedMediaBubble
                    media={msg.media}
                    aesKey={sharedKey}
                    mediaToken={sessionData.mediaToken}
                    cacheRef={mediaUrlsRef}
                    onPreviewImage={setLightboxImage}
                  />
                ) : (
                  <div className="open-bubble-text">{msg.displayContent ?? msg.content}</div>
                )}
                <div className="open-bubble-meta">
                  {msg.isEncrypted && !msg.decryptFailed && (
                    <Lock size={11} style={{ opacity: 0.7 }} title="End-to-end encrypted" />
                  )}
                  <span>{formatTime(msg.timestamp)}</span>
                  {isMine && (
                    <CheckCheck
                      size={14}
                      color={msg.id && msg.id <= partnerLastReadId ? '#38bdf8' : 'rgba(255, 255, 255, 0.55)'}
                      title={msg.id && msg.id <= partnerLastReadId ? 'Read' : 'Sent'}
                    />
                  )}
                </div>
              </div>
            );
          })
        )}
        {partnerIsTyping && (
          <div className="open-bubble open-bubble-received open-typing-bubble" aria-label="Partner is typing">
            <span className="open-typing-dots">
              <span />
              <span />
              <span />
            </span>
          </div>
        )}
        <div ref={chatEndRef} />
      </div>

      {/* INPUT BAR OR BLOCKED NOTICE */}
      {settings.isBlocked ? (
        <div className="open-blocked-bar">
          <span>
            <Ban size={16} /> You blocked <strong>@{partnerUsername}</strong>. Messages and calls are disabled.
          </span>
          <button
            type="button"
            className="open-unblock-btn"
            onClick={() => handleUpdateSettings({ isBlocked: false })}
          >
            Unblock
          </button>
        </div>
      ) : blockedByPartner ? (
        <div className="open-blocked-bar muted">
          <span>
            <Ban size={16} /> You cannot send messages or call this contact right now.
          </span>
        </div>
      ) : (
        <div className="open-input-shell">
          {pendingFile && (
            <div className="aether-pending-media">
              {pendingFile.previewUrl ? (
                <img src={pendingFile.previewUrl} alt="preview" className="aether-pending-thumb" />
              ) : (
                <div className="aether-pending-icon"><FileText size={20} /></div>
              )}
              <div className="aether-pending-meta">
                <strong>{pendingFile.file.name}</strong>
                <small>{formatFileSize(pendingFile.file.size)} &middot; will be encrypted with AES-256-GCM</small>
              </div>
              <button
                type="button"
                className="aether-pending-remove"
                onClick={clearPendingFile}
                disabled={isUploadingMedia}
                title="Remove attachment"
              >
                <X size={16} />
              </button>
            </div>
          )}

          <form className="open-chat-input-bar" onSubmit={handleSendMessage}>
            <input
              ref={fileInputRef}
              type="file"
              style={{ display: 'none' }}
              onChange={(e) => stageFile(e.target.files?.[0])}
            />
            <button
              type="button"
              className="aether-attach-btn"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploadingMedia || e2eeStatus !== 'ready'}
              title="Send encrypted photo, video, audio, or file (max 15 MB)"
            >
              <Paperclip size={18} />
            </button>
            <input
              ref={inputRef}
              type="text"
              className="open-input-field"
              placeholder={pendingFile ? 'Add an encrypted caption (optional)...' : 'Type a message...'}
              value={inputValue}
              onChange={(e) => {
                setInputValue(e.target.value);
                emitTyping(Boolean(e.target.value.trim()));
              }}
              onBlur={() => emitTyping(false)}
              onPaste={handlePaste}
              disabled={isUploadingMedia}
              autoFocus
            />
            <button
              type="submit"
              className="open-send-btn"
              disabled={(!inputValue.trim() && !pendingFile) || isUploadingMedia}
              title={pendingFile ? 'Encrypt & send file' : 'Send'}
            >
              {isUploadingMedia ? <Loader2 size={18} className="aether-spin" /> : <Send size={18} />}
            </button>
          </form>
        </div>
      )}

      {/* IMAGE LIGHTBOX */}
      {lightboxImage && (
        <div className="aether-lightbox" onClick={() => setLightboxImage(null)}>
          <button
            type="button"
            className="aether-lightbox-close"
            onClick={() => setLightboxImage(null)}
            title="Close preview"
          >
            <X size={22} />
          </button>
          <img
            src={lightboxImage.url}
            alt={lightboxImage.name}
            onClick={(e) => e.stopPropagation()}
          />
          <div className="aether-lightbox-caption">{lightboxImage.name}</div>
        </div>
      )}

      {/* SETTINGS DRAWER */}
      <OpenChatSettingsPanel
        isOpen={showSettings}
        onClose={() => setShowSettings(false)}
        partnerUsername={partnerUsername}
        partnerNickname={partnerNickname}
        partnerBio={partnerBio}
        partnerAvatarColor={partnerAvatarColor}
        isOnline={isOnline}
        settings={settings}
        blockedByPartner={blockedByPartner}
        messages={messages.map((m) => ({ ...m, content: m.displayContent ?? m.content }))}
        e2eeStatus={e2eeStatus}
        safetyNumber={safetyNumber}
        onUpdateSettings={handleUpdateSettings}
        onClearChat={handleClearChat}
        onWipeAllData={handleWipeAllData}
        onJumpToMessage={handleJumpToMessage}
        onStartCall={() => startVoiceCall(partnerUsername, displayName)}
        callDisabled={callState.status !== 'idle' || isCallBlocked}
      />
    </div>
  );
};

export default OpenChat;
