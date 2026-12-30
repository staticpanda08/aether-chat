import { useState, useEffect, useMemo } from 'react';
import {
  X,
  Bell,
  BellOff,
  Pin,
  Ban,
  Check,
  Search,
  Download,
  Trash2,
  ShieldAlert,
  Phone,
  Edit3,
  FileJson,
  Eraser,
  ShieldCheck,
} from 'lucide-react';
import { getAvatarGradient } from '../utils/avatarColors';

const OpenChatSettingsPanel = ({
  isOpen,
  onClose,
  partnerUsername,
  partnerNickname,
  partnerBio,
  partnerAvatarColor,
  isOnline,
  settings,
  blockedByPartner,
  messages,
  e2eeStatus,
  safetyNumber,
  onUpdateSettings,
  onClearChat,
  onWipeAllData,
  onJumpToMessage,
  onStartCall,
  callDisabled,
}) => {
  const [aliasDraft, setAliasDraft] = useState(settings?.alias || '');
  const [aliasSaved, setAliasSaved] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmMode, setConfirmMode] = useState(null); // null | 'clear' | 'wipe' | 'block'
  const [wipeConfirmInput, setWipeConfirmInput] = useState('');

  useEffect(() => {
    setAliasDraft(settings?.alias || '');
  }, [settings?.alias, partnerUsername]);

  useEffect(() => {
    if (!isOpen) {
      setConfirmMode(null);
      setWipeConfirmInput('');
      setSearchQuery('');
    }
  }, [isOpen]);

  const displayName = settings?.alias || partnerNickname || `@${partnerUsername}`;
  const avatarInitial = (settings?.alias || partnerNickname || partnerUsername || '?').charAt(0).toUpperCase();

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return messages
      .map((msg, index) => ({ msg, index }))
      .filter(({ msg }) => msg.content && msg.content.toLowerCase().includes(q))
      .slice(-25)
      .reverse();
  }, [searchQuery, messages]);

  const formatTimestamp = (ts) => {
    if (!ts) return '';
    try {
      const d = new Date(ts.includes('T') ? ts : ts.replace(' ', 'T') + 'Z');
      if (isNaN(d.getTime())) return String(ts);
      return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  const handleSaveAlias = (e) => {
    e.preventDefault();
    onUpdateSettings({ alias: aliasDraft.trim() });
    setAliasSaved(true);
    setTimeout(() => setAliasSaved(false), 1800);
  };

  const handleExportTxt = () => {
    const lines = [
      `AETHER Open Chat Export — @${partnerUsername}`,
      `Exported: ${new Date().toLocaleString()}`,
      `Total messages: ${messages.length}`,
      '----------------------------------------',
      '',
      ...messages.map(
        (m) => `[${formatTimestamp(m.timestamp)}] @${m.sender_id}: ${m.content}`
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aether-chat-${partnerUsername}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = () => {
    const payload = {
      partner: { username: partnerUsername, nickname: partnerNickname || '' },
      exportedAt: new Date().toISOString(),
      messageCount: messages.length,
      messages,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aether-chat-${partnerUsername}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleConfirmBlockToggle = () => {
    onUpdateSettings({ isBlocked: !settings?.isBlocked });
    setConfirmMode(null);
  };

  const handleConfirmClear = () => {
    onClearChat();
    setConfirmMode(null);
  };

  const handleConfirmWipe = () => {
    if (wipeConfirmInput.trim() !== partnerUsername) return;
    onWipeAllData();
    setConfirmMode(null);
    setWipeConfirmInput('');
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="open-settings-backdrop" onClick={onClose}>
      <aside
        className="open-settings-drawer"
        onClick={(e) => e.stopPropagation()}
        aria-label="Chat settings"
      >
        <div className="open-settings-header">
          <div>
            <span className="open-eyebrow">Chat options</span>
            <h3>Chat settings</h3>
          </div>
          <button
            type="button"
            className="open-settings-close"
            onClick={onClose}
            title="Close settings"
          >
            <X size={20} />
          </button>
        </div>

        <div className="open-settings-body">
          {/* Contact Summary */}
          <div className="open-settings-profile">
            <div
              className="open-avatar open-settings-avatar"
              style={{ background: getAvatarGradient(partnerAvatarColor) }}
            >
              {avatarInitial}
            </div>
            <div className="open-settings-profile-info">
              <strong>{displayName}</strong>
              <span>@{partnerUsername}</span>
              {partnerBio && (
                <small style={{ color: '#c9d8d2', fontSize: '0.78rem', marginTop: 3, lineHeight: 1.35 }}>
                  {partnerBio}
                </small>
              )}
              <div className="open-settings-badges">
                {settings?.isBlocked ? (
                  <span className="open-chip danger">Blocked</span>
                ) : isOnline ? (
                  <span className="open-chip online">Online</span>
                ) : (
                  <span className="open-chip">Offline</span>
                )}
                {settings?.isMuted && <span className="open-chip muted">Muted</span>}
                {settings?.isPinned && <span className="open-chip accent">Pinned</span>}
              </div>
            </div>
          </div>

          <div className="open-settings-stats">
            <div>
              <strong>{messages.length}</strong>
              <span>Messages</span>
            </div>
            <div>
              <strong>{settings?.isBlocked || blockedByPartner ? 'Restricted' : 'Active'}</strong>
              <span>Connection</span>
            </div>
          </div>

          {/* End-to-End Encryption Verification */}
          <div className="open-settings-section" style={{ borderTop: 'none', paddingTop: 0 }}>
            <div className="open-settings-section-title">
              <ShieldCheck size={14} color="#63d3a2" /> End-to-end encryption
            </div>
            <div className="open-settings-profile" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '6px' }}>
              <strong style={{ fontSize: '0.88rem', color: e2eeStatus === 'ready' ? '#63d3a2' : '#fbbf24' }}>
                {e2eeStatus === 'ready'
                  ? 'Active — ECDH P-256 + AES-256-GCM'
                  : e2eeStatus === 'missing_partner_key'
                  ? 'Waiting for partner key'
                  : 'Initializing...'}
              </strong>
              <span style={{ fontSize: '0.78rem', color: 'var(--open-muted)', lineHeight: 1.4 }}>
                Messages are encrypted inside your browser before leaving your device. Neither tunnels (like ngrok) nor the database can read message text.
              </span>
              {safetyNumber && (
                <div style={{ width: '100%', marginTop: '6px', padding: '8px 10px', borderRadius: '9px', background: 'rgba(2, 14, 14, 0.55)', border: '1px solid var(--open-line)' }}>
                  <div style={{ fontSize: '0.68rem', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--open-muted)', marginBottom: '3px' }}>
                    Safety number (compare to verify no MITM)
                  </div>
                  <code style={{ fontSize: '0.86rem', color: '#eaf5f0', letterSpacing: '0.06em', fontWeight: 600 }}>
                    {safetyNumber}
                  </code>
                </div>
              )}
            </div>
          </div>

          {/* Quick Call */}
          {!settings?.isBlocked && !blockedByPartner && (
            <button
              type="button"
              className="open-settings-row-btn"
              onClick={() => {
                onClose();
                onStartCall();
              }}
              disabled={callDisabled}
            >
              <span className="open-settings-row-icon"><Phone size={17} /></span>
              <span className="open-settings-row-copy">
                <strong>Start voice call</strong>
                <small>Peer-to-peer WebRTC audio call</small>
              </span>
            </button>
          )}

          {/* Custom Display Name / Alias */}
          <section className="open-settings-section">
            <label className="open-settings-label" htmlFor="chat-alias-input">
              <Edit3 size={14} /> Custom alias (only visible to you)
            </label>
            <form className="open-alias-form" onSubmit={handleSaveAlias}>
              <input
                id="chat-alias-input"
                type="text"
                maxLength={40}
                placeholder={partnerNickname || partnerUsername}
                value={aliasDraft}
                onChange={(e) => setAliasDraft(e.target.value)}
              />
              <button type="submit" className="open-alias-save" title="Save alias">
                {aliasSaved ? <Check size={16} /> : 'Save'}
              </button>
            </form>
          </section>

          {/* Search in Chat */}
          <section className="open-settings-section">
            <label className="open-settings-label" htmlFor="chat-search-input">
              <Search size={14} /> Search in chat
            </label>
            <input
              id="chat-search-input"
              type="text"
              placeholder="Find a message..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="open-settings-input"
            />
            {searchQuery.trim() && (
              <div className="open-search-results">
                {searchResults.length === 0 ? (
                  <p className="open-search-empty">No messages matched &ldquo;{searchQuery}&rdquo;.</p>
                ) : (
                  <>
                    <div className="open-search-count">{searchResults.length} match{searchResults.length === 1 ? '' : 'es'}</div>
                    {searchResults.map(({ msg, index }) => (
                      <button
                        key={msg.id || index}
                        type="button"
                        className="open-search-hit"
                        onClick={() => {
                          onJumpToMessage(index);
                          onClose();
                        }}
                      >
                        <div>
                          <strong>@{msg.sender_id}</strong>
                          <small>{formatTimestamp(msg.timestamp)}</small>
                        </div>
                        <p>{msg.content}</p>
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </section>

          {/* Preferences */}
          <section className="open-settings-section">
            <div className="open-settings-section-title">Preferences</div>

            <button
              type="button"
              className="open-settings-toggle"
              onClick={() => onUpdateSettings({ isMuted: !settings?.isMuted })}
            >
              <span className="open-settings-row-icon">
                {settings?.isMuted ? <BellOff size={17} /> : <Bell size={17} />}
              </span>
              <span className="open-settings-row-copy">
                <strong>Mute notifications</strong>
                <small>Silence incoming call rings and alerts</small>
              </span>
              <span className={`open-switch ${settings?.isMuted ? 'on' : ''}`}>
                <span />
              </span>
            </button>

            <button
              type="button"
              className="open-settings-toggle"
              onClick={() => onUpdateSettings({ isPinned: !settings?.isPinned })}
            >
              <span className="open-settings-row-icon">
                <Pin size={17} />
              </span>
              <span className="open-settings-row-copy">
                <strong>Pin chat</strong>
                <small>Keep this contact at the top of your dashboard</small>
              </span>
              <span className={`open-switch ${settings?.isPinned ? 'on' : ''}`}>
                <span />
              </span>
            </button>
          </section>

          {/* Export */}
          <section className="open-settings-section">
            <div className="open-settings-section-title">Export history</div>
            <div className="open-export-grid">
              <button
                type="button"
                className="open-export-btn"
                onClick={handleExportTxt}
                disabled={messages.length === 0}
              >
                <Download size={15} /> Text (.txt)
              </button>
              <button
                type="button"
                className="open-export-btn"
                onClick={handleExportJson}
                disabled={messages.length === 0}
              >
                <FileJson size={15} /> JSON (.json)
              </button>
            </div>
          </section>

          {/* Privacy & Safety */}
          <section className="open-settings-section">
            <div className="open-settings-section-title">Privacy &amp; safety</div>

            {confirmMode === 'block' ? (
              <div className="open-confirm-box warning">
                <p>
                  {settings?.isBlocked
                    ? `Unblock @${partnerUsername}? They will be able to message, call, and see your online status again.`
                    : `Block @${partnerUsername}? Messages and voice calls will be blocked, any live call will end, and your online status will be hidden.`}
                </p>
                <div className="open-confirm-actions">
                  <button type="button" className="open-confirm-cancel" onClick={() => setConfirmMode(null)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={settings?.isBlocked ? 'open-confirm-primary' : 'open-confirm-danger'}
                    onClick={handleConfirmBlockToggle}
                  >
                    {settings?.isBlocked ? 'Unblock' : 'Block user'}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className={`open-settings-row-btn ${settings?.isBlocked ? 'accent' : 'warn'}`}
                onClick={() => setConfirmMode('block')}
              >
                <span className="open-settings-row-icon"><Ban size={17} /></span>
                <span className="open-settings-row-copy">
                  <strong>{settings?.isBlocked ? 'Unblock user' : 'Block user'}</strong>
                  <small>
                    {settings?.isBlocked
                      ? 'Restore messages, calls, and online status'
                      : 'Stop messages, calls, and hide online status'}
                  </small>
                </span>
              </button>
            )}
          </section>

          {/* Danger Zone */}
          <section className="open-settings-section open-danger-zone">
            <div className="open-settings-section-title danger">
              <ShieldAlert size={14} /> Danger zone
            </div>

            {confirmMode === 'clear' ? (
              <div className="open-confirm-box danger">
                <p>
                  Clear all messages and call logs in this chat from the server for <strong>both users</strong>? Your connection stays active.
                </p>
                <div className="open-confirm-actions">
                  <button type="button" className="open-confirm-cancel" onClick={() => setConfirmMode(null)}>
                    Cancel
                  </button>
                  <button type="button" className="open-confirm-danger" onClick={handleConfirmClear}>
                    Clear messages
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="open-settings-row-btn danger"
                onClick={() => setConfirmMode('clear')}
                disabled={messages.length === 0}
              >
                <span className="open-settings-row-icon"><Eraser size={17} /></span>
                <span className="open-settings-row-copy">
                  <strong>Clear chat history</strong>
                  <small>Delete all messages on server, keep contact</small>
                </span>
              </button>
            )}

            {confirmMode === 'wipe' ? (
              <div className="open-confirm-box danger">
                <p>
                  This permanently erases <strong>every message, call log, contact record, and setting</strong> between you and{' '}
                  <strong>@{partnerUsername}</strong>, compacts and vacuums SQLite storage (WAL truncated), and scrubs matching server debug logs.
                </p>
                <label className="open-wipe-confirm-label" htmlFor="wipe-confirm-input">
                  Type <code>{partnerUsername}</code> to confirm:
                </label>
                <input
                  id="wipe-confirm-input"
                  type="text"
                  className="open-settings-input"
                  placeholder={partnerUsername}
                  value={wipeConfirmInput}
                  onChange={(e) => setWipeConfirmInput(e.target.value)}
                  autoComplete="off"
                />
                <div className="open-confirm-actions">
                  <button
                    type="button"
                    className="open-confirm-cancel"
                    onClick={() => {
                      setConfirmMode(null);
                      setWipeConfirmInput('');
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="open-confirm-danger"
                    onClick={handleConfirmWipe}
                    disabled={wipeConfirmInput.trim() !== partnerUsername}
                  >
                    Wipe all data
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="open-settings-row-btn danger strong"
                onClick={() => {
                  setConfirmMode('wipe');
                  setWipeConfirmInput('');
                }}
              >
                <span className="open-settings-row-icon"><Trash2 size={17} /></span>
                <span className="open-settings-row-copy">
                  <strong>Delete all &amp; wipe server trace</strong>
                  <small>Remove contact, messages, settings, WAL &amp; logs</small>
                </span>
              </button>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
};

export default OpenChatSettingsPanel;
