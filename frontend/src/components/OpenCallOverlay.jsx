import React from 'react';
import { Phone, PhoneOff, Mic, MicOff, Minimize2, Maximize2, X, ShieldAlert } from 'lucide-react';
import { useOpenCall } from '../OpenCallContext';

const formatDuration = (seconds) => {
  const mins = Math.floor(seconds / 60).toString().padStart(2, '0');
  const secs = (seconds % 60).toString().padStart(2, '0');
  return `${mins}:${secs}`;
};

const OpenCallOverlay = () => {
  const {
    callState,
    callNotice,
    dismissNotice,
    acceptIncomingCall,
    rejectIncomingCall,
    endCall,
    toggleMute,
    toggleMinimize,
  } = useOpenCall();

  const { status, partner, isMuted, isMinimized, durationSeconds } = callState;
  const displayName = partner?.nickname || (partner?.username ? `@${partner.username}` : 'Unknown');
  const avatarInitial = (partner?.nickname || partner?.username || '?').charAt(0).toUpperCase();

  const statusLabel = (() => {
    switch (status) {
      case 'calling':
        return 'Calling...';
      case 'ringing':
        return 'Incoming AETHER Voice Call...';
      case 'connecting':
        return 'Connecting audio...';
      case 'connected':
        return formatDuration(durationSeconds);
      default:
        return '';
    }
  })();

  return (
    <>
      {/* Notice Toast (e.g., offline, busy, declined, HTTPS warning) */}
      {callNotice && (
        <div className="open-call-toast glass-panel animate-fade-in">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', flex: 1 }}>
            <ShieldAlert size={18} color="#10b981" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div style={{ fontSize: '0.88rem', lineHeight: 1.4, color: '#e9edef' }}>
              <div>{callNotice.message}</div>
              {callNotice.httpsUrl && (
                <a
                  href={callNotice.httpsUrl}
                  style={{
                    display: 'inline-block',
                    marginTop: '6px',
                    color: '#10b981',
                    fontWeight: 600,
                    textDecoration: 'underline',
                  }}
                >
                  Open Secure HTTPS Version &rarr;
                </a>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={dismissNotice}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#8696a0',
              cursor: 'pointer',
              padding: '2px',
            }}
            title="Dismiss"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Minimized Floating Call Bar */}
      {status !== 'idle' && isMinimized && (
        <div className="open-call-floating glass-panel animate-fade-in">
          <div className="open-call-floating-info" onClick={toggleMinimize} title="Expand call window">
            <div className="open-avatar" style={{ width: '36px', height: '36px', fontSize: '0.95rem' }}>
              {avatarInitial}
            </div>
            <div>
              <div style={{ fontSize: '0.92rem', fontWeight: 600, color: '#e9edef' }}>{displayName}</div>
              <div style={{ fontSize: '0.76rem', color: '#10b981', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <span className="open-status-dot"></span>
                <span>{statusLabel}</span>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {status === 'connected' && (
              <button
                type="button"
                className={`open-call-mini-btn ${isMuted ? 'muted' : ''}`}
                onClick={toggleMute}
                title={isMuted ? 'Unmute' : 'Mute'}
              >
                {isMuted ? <MicOff size={16} /> : <Mic size={16} />}
              </button>
            )}
            <button
              type="button"
              className="open-call-mini-btn"
              onClick={toggleMinimize}
              title="Expand"
            >
              <Maximize2 size={16} />
            </button>
            <button
              type="button"
              className="open-call-mini-btn danger"
              onClick={endCall}
              title="End Call"
            >
              <PhoneOff size={16} />
            </button>
          </div>
        </div>
      )}

      {/* Full Call Modal Overlay */}
      {status !== 'idle' && !isMinimized && (
        <div className="modal-overlay" style={{ zIndex: 1200 }}>
          <div className="open-call-card glass-panel animate-fade-in">
            {status !== 'ringing' && (
              <button
                type="button"
                className="open-call-minimize-top"
                onClick={toggleMinimize}
                title="Minimize call"
              >
                <Minimize2 size={18} />
              </button>
            )}

            <div className={`open-call-avatar-ring ${status === 'calling' || status === 'ringing' ? 'pulsing' : ''}`}>
              <div className="open-avatar" style={{ width: '88px', height: '88px', fontSize: '2.2rem' }}>
                {avatarInitial}
              </div>
            </div>

            <h3 style={{ margin: '18px 0 4px', fontSize: '1.45rem', color: '#e9edef' }}>
              {displayName}
            </h3>
            {partner?.username && (
              <div style={{ fontSize: '0.88rem', color: '#8696a0', marginBottom: '12px' }}>
                @{partner.username}
              </div>
            )}

            <div
              style={{
                fontSize: status === 'connected' ? '1.15rem' : '0.95rem',
                fontWeight: status === 'connected' ? 600 : 500,
                color: '#10b981',
                fontVariantNumeric: 'tabular-nums',
                marginBottom: '28px',
                minHeight: '24px',
              }}
            >
              {statusLabel}
            </div>

            <div className="open-call-controls">
              {status === 'ringing' ? (
                <>
                  <button
                    type="button"
                    className="open-call-action-btn reject"
                    onClick={rejectIncomingCall}
                    title="Decline"
                  >
                    <PhoneOff size={24} />
                  </button>
                  <button
                    type="button"
                    className="open-call-action-btn accept"
                    onClick={acceptIncomingCall}
                    title="Accept"
                  >
                    <Phone size={24} />
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={`open-call-action-btn neutral ${isMuted ? 'active-mute' : ''}`}
                    onClick={toggleMute}
                    title={isMuted ? 'Unmute microphone' : 'Mute microphone'}
                  >
                    {isMuted ? <MicOff size={22} /> : <Mic size={22} />}
                  </button>
                  <button
                    type="button"
                    className="open-call-action-btn reject"
                    onClick={endCall}
                    title="End Call"
                  >
                    <PhoneOff size={24} />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default OpenCallOverlay;
