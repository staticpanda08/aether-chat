import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useStore } from '../StoreContext';
import { socket } from '../socket';
import { Minus, X, Send, Lock, Paperclip, FileText, Loader2 } from 'lucide-react';
import EncryptedMediaBubble from '../components/EncryptedMediaBubble';
import { formatFileSize, getMediaCategory, describeMediaForText } from '../crypto/e2ee';

const MAX_SECURE_FILE_BYTES = 10 * 1024 * 1024; // 10 MB RAM-only limit

const SecureChat = ({ sessionData }) => {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const {
    activeSessions,
    markRoomRead,
    setActiveSessions,
    addMessageToRoom,
    encryptSecureMessage,
    encryptSecureMedia,
    getRoomAesKey,
    clearRoomKey,
  } = useStore();

  const [message, setMessage] = useState('');
  const [pendingFile, setPendingFile] = useState(null);
  const [isSendingMedia, setIsSendingMedia] = useState(false);
  const [lightboxImage, setLightboxImage] = useState(null);
  const chatEndRef = useRef(null);
  const fileInputRef = useRef(null);

  const session = activeSessions[roomId];

  useEffect(() => {
    if (!session) {
      navigate('/secure/dashboard');
      return;
    }

    markRoomRead(roomId);
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [roomId, session, markRoomRead, navigate]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session?.messages]);

  useEffect(() => {
    return () => {
      if (pendingFile?.previewUrl) URL.revokeObjectURL(pendingFile.previewUrl);
    };
  }, [pendingFile]);

  const clearPendingFile = () => {
    setPendingFile((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const stageFile = (file) => {
    if (!file) return;
    if (file.size > MAX_SECURE_FILE_BYTES) {
      alert(`File is too large (${formatFileSize(file.size)}). Max size for RAM-only Secure rooms is 10 MB.`);
      return;
    }
    if (file.size === 0) return;
    setPendingFile((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      const previewUrl = getMediaCategory(file.type) === 'image' ? URL.createObjectURL(file) : null;
      return { file, previewUrl };
    });
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!roomId || isSendingMedia) return;
    const msgText = message.trim();

    if (pendingFile) {
      setIsSendingMedia(true);
      try {
        const result = await encryptSecureMedia(roomId, pendingFile.file, msgText);
        if (!result) {
          alert('End-to-end encryption handshake is still completing. Please try again in a second.');
          return;
        }
        addMessageToRoom(roomId, {
          senderId: sessionData.userId,
          text: describeMediaForText(result.mediaObj),
          media: result.mediaObj,
          isEncrypted: true,
        });
        socket.emit('send_message', { roomId, message: result.envelope });
        clearPendingFile();
        setMessage('');
      } catch (err) {
        console.error('Secure media encrypt failed:', err);
        alert('Failed to encrypt attachment. Nothing was sent.');
      } finally {
        setIsSendingMedia(false);
      }
      return;
    }

    if (msgText) {
      const encryptedPayload = await encryptSecureMessage(roomId, msgText);
      if (!encryptedPayload) {
        alert('End-to-end encryption handshake is still completing. Please try again in a second.');
        return;
      }
      addMessageToRoom(roomId, { senderId: sessionData.userId, text: msgText, isEncrypted: true });
      socket.emit('send_message', { roomId, message: encryptedPayload });
      setMessage('');
    }
  };

  const handleMinimize = () => {
    navigate('/secure/dashboard');
  };

  const handleTerminate = () => {
    socket.emit('terminate_chat', { roomId });
    clearRoomKey(roomId);
    setActiveSessions((prev) => {
      const next = { ...prev };
      delete next[roomId];
      return next;
    });
    navigate('/secure/dashboard');
  };

  if (!session) return null;

  const roomAesKey = getRoomAesKey(roomId);

  return (
    <div className="chat-room secure-chat-room animate-fade-in">
      <header className="chat-header secure-chat-header">
        <div className="chat-header-info">
          <div className="status-indicator"></div>
          <h3 style={{ fontSize: '1.1rem' }}>
            {session.isGroup ? '' : 'Bridge: '}<span className="accent-text">{session.partnerId}</span>
          </h3>
        </div>
        <div className="chat-actions">
          <button className="ghost-btn secure-minimize-btn" onClick={handleMinimize} title="Minimize">
            <Minus size={20} />
          </button>
          <button className="danger-btn secure-terminate-btn" onClick={handleTerminate}>
            <X size={16} /> Terminate
          </button>
        </div>
      </header>

      <div className="chat-messages secure-chat-messages">
        <div className="system-alert secure-system-alert">
          <Lock size={12} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
          {session.e2eeReady
            ? session.isGroup
              ? 'Group E2EE active (PBKDF2 + AES-256-GCM). RAM-only — wiped on termination.'
              : `E2EE active (ECDH P-256 + AES-256-GCM)${session.safetyNumber ? ` • Safety #: ${session.safetyNumber}` : ''}. RAM-only.`
            : 'Establishing end-to-end encryption keys...'}
        </div>

        {session.messages?.map((msg, idx) => {
          const isMe = msg.senderId === sessionData.userId;
          return (
            <div key={idx} className={`message-bubble secure-message-bubble ${isMe ? 'message-sent' : 'message-received'}`}>
              {!isMe && !session.isGroup && <div style={{ fontSize: '0.75rem', opacity: 0.7, marginBottom: '2px' }}>{msg.senderId}</div>}
              {session.isGroup && !isMe && <div style={{ fontSize: '0.75rem', color: 'var(--accent-color)', marginBottom: '2px', fontWeight: 'bold' }}>{msg.senderId}</div>}
              {msg.media ? (
                <EncryptedMediaBubble
                  media={msg.media}
                  aesKey={roomAesKey}
                  onPreviewImage={setLightboxImage}
                />
              ) : (
                msg.text
              )}
            </div>
          );
        })}
        <div ref={chatEndRef} />
      </div>

      <div>
        {pendingFile && (
          <div className="aether-pending-media secure">
            {pendingFile.previewUrl ? (
              <img src={pendingFile.previewUrl} alt="preview" className="aether-pending-thumb" />
            ) : (
              <div className="aether-pending-icon"><FileText size={20} /></div>
            )}
            <div className="aether-pending-meta">
              <strong>{pendingFile.file.name}</strong>
              <small>{formatFileSize(pendingFile.file.size)} &middot; RAM-only AES-256-GCM relay</small>
            </div>
            <button
              type="button"
              className="aether-pending-remove"
              onClick={clearPendingFile}
              disabled={isSendingMedia}
              title="Remove attachment"
            >
              <X size={16} />
            </button>
          </div>
        )}

        <form className="chat-input-wrapper secure-chat-input" onSubmit={handleSendMessage}>
          <input
            ref={fileInputRef}
            type="file"
            style={{ display: 'none' }}
            onChange={(e) => stageFile(e.target.files?.[0])}
          />
          <button
            type="button"
            className="aether-attach-btn secure"
            onClick={() => fileInputRef.current?.click()}
            disabled={!session.e2eeReady || isSendingMedia}
            title="Send RAM-only encrypted file (max 10 MB)"
          >
            <Paperclip size={18} />
          </button>
          <input
            type="text"
            placeholder={pendingFile ? 'Add an encrypted caption (optional)...' : 'Type a secure message...'}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            disabled={isSendingMedia}
            autoComplete="off"
          />
          <button
            type="submit"
            className="primary-btn secure-send-btn"
            disabled={(!message.trim() && !pendingFile) || isSendingMedia}
          >
            {isSendingMedia ? <Loader2 size={18} className="aether-spin" /> : <Send size={18} />}
          </button>
        </form>
      </div>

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
    </div>
  );
};

export default SecureChat;
