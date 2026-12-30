import { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { socket } from '../socket';
import { MessageCircle, Plus, Users, LogOut, Check, X, Inbox, Clock, Send, Phone, Pin, BellOff, Ban } from 'lucide-react';
import { useOpenCall } from '../OpenCallContext';
import { getAvatarGradient } from '../utils/avatarColors';

const sortContactsList = (list) => {
  return [...list].sort((a, b) => {
    if (a.status === 'ACCEPTED' && b.status === 'ACCEPTED') {
      if (!!a.isPinned !== !!b.isPinned) return a.isPinned ? -1 : 1;
      if ((b.lastMessageId || 0) !== (a.lastMessageId || 0)) {
        return (b.lastMessageId || 0) - (a.lastMessageId || 0);
      }
      return (b.id || 0) - (a.id || 0);
    }
    return 0;
  });
};

const formatRecentTime = (ts) => {
  if (!ts) return '';
  try {
    const d = new Date(ts.includes('T') ? ts : ts.replace(' ', 'T') + 'Z');
    if (isNaN(d.getTime())) return '';
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const isYesterday =
      d.getFullYear() === yesterday.getFullYear() &&
      d.getMonth() === yesterday.getMonth() &&
      d.getDate() === yesterday.getDate();
    if (isYesterday) return 'Yesterday';
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
};

const OpenDashboard = ({ sessionData }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { callState, startVoiceCall } = useOpenCall();
  const [contacts, setContacts] = useState([]);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showRequestsModal, setShowRequestsModal] = useState(false);
  const [requestTab, setRequestTab] = useState('incoming');
  const [targetUsername, setTargetUsername] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(location.state?.notice || '');

  useEffect(() => {
    if (location.state?.notice) {
      setNotice(location.state.notice);
      const t = setTimeout(() => setNotice(''), 5500);
      navigate(location.pathname, { replace: true, state: {} });
      return () => clearTimeout(t);
    }
  }, [location.state, location.pathname, navigate]);

  useEffect(() => {
    socket.emit('open_get_contacts');

    const handleContactsList = (data) => setContacts(sortContactsList(data));
    const handleRefresh = () => socket.emit('open_get_contacts');

    const handleReceiveMessage = (msg) => {
      if (!msg || !sessionData?.username) return;
      const isMine = msg.sender_id === sessionData.username;
      const isForMe = msg.receiver_id === sessionData.username;
      if (!isMine && !isForMe) return;

      const partner = isMine ? msg.receiver_id : msg.sender_id;
      setContacts((prev) => {
        const exists = prev.some((c) => c.status === 'ACCEPTED' && c.partnerName === partner);
        if (!exists) {
          socket.emit('open_get_contacts');
          return prev;
        }
        const updated = prev.map((c) => {
          if (c.status !== 'ACCEPTED' || c.partnerName !== partner) return c;
          return {
            ...c,
            lastMessageId: Math.max(c.lastMessageId || 0, msg.id || 0),
            lastMessageAt: msg.timestamp || new Date().toISOString(),
            unreadCount: isMine ? c.unreadCount || 0 : (c.unreadCount || 0) + 1,
          };
        });
        return sortContactsList(updated);
      });
    };

    const handleChatRead = (data) => {
      if (!data?.partnerUsername) return;
      setContacts((prev) =>
        prev.map((c) =>
          c.partnerName === data.partnerUsername ? { ...c, unreadCount: 0 } : c
        )
      );
    };

    const handleChatCleared = (data) => {
      if (!data?.partnerUsername) return;
      setContacts((prev) =>
        sortContactsList(
          prev.map((c) =>
            c.partnerName === data.partnerUsername
              ? { ...c, lastMessageId: 0, lastMessageAt: null, unreadCount: 0 }
              : c
          )
        )
      );
    };

    socket.on('open_contacts_list', handleContactsList);
    socket.on('open_session_resumed', handleRefresh);
    socket.on('open_receive_message', handleReceiveMessage);
    socket.on('open_chat_read', handleChatRead);
    socket.on('open_chat_cleared', handleChatCleared);
    socket.on('open_incoming_request', handleRefresh);
    socket.on('open_accept_success', handleRefresh);
    socket.on('open_reject_success', handleRefresh);
    socket.on('open_cancel_success', handleRefresh);
    socket.on('open_request_accepted', handleRefresh);
    socket.on('open_request_rejected', handleRefresh);
    socket.on('open_request_cancelled', handleRefresh);
    socket.on('open_chat_settings_updated', handleRefresh);
    socket.on('open_partner_block_status', handleRefresh);
    socket.on('open_partner_profile_updated', handleRefresh);
    socket.on('open_chat_wiped', handleRefresh);

    socket.on('open_request_sent', (data) => {
      alert(`Contact request sent to @${data.targetUsername}`);
      setShowAddModal(false);
      setTargetUsername('');
      socket.emit('open_get_contacts');
    });

    socket.on('open_error', (data) => {
      setError(data.message);
    });

    return () => {
      socket.off('open_contacts_list', handleContactsList);
      socket.off('open_session_resumed', handleRefresh);
      socket.off('open_receive_message', handleReceiveMessage);
      socket.off('open_chat_read', handleChatRead);
      socket.off('open_chat_cleared', handleChatCleared);
      socket.off('open_incoming_request', handleRefresh);
      socket.off('open_accept_success', handleRefresh);
      socket.off('open_reject_success', handleRefresh);
      socket.off('open_cancel_success', handleRefresh);
      socket.off('open_request_accepted', handleRefresh);
      socket.off('open_request_rejected', handleRefresh);
      socket.off('open_request_cancelled', handleRefresh);
      socket.off('open_chat_settings_updated', handleRefresh);
      socket.off('open_partner_block_status', handleRefresh);
      socket.off('open_partner_profile_updated', handleRefresh);
      socket.off('open_chat_wiped', handleRefresh);
      socket.off('open_request_sent');
      socket.off('open_error');
    };
  }, [sessionData?.username]);

  const handleAddContact = (e) => {
    e.preventDefault();
    setError('');
    socket.emit('open_request_chat', { targetUsername: targetUsername.trim() });
  };

  const handleAccept = (senderUsername) => {
    socket.emit('open_accept_chat', { senderUsername });
  };

  const handleReject = (senderUsername) => {
    socket.emit('open_reject_chat', { senderUsername });
  };

  const handleCancelSent = (targetUsername) => {
    socket.emit('open_cancel_request', { targetUsername });
  };

  const handleLogOut = () => {
    socket.emit('open_logout');
    setTimeout(() => { window.location.href = '/'; }, 100);
  };

  const incomingRequests = contacts.filter(c => c.status === 'PENDING' && c.user2 === sessionData?.username);
  const pendingSent = contacts.filter(c => c.status === 'PENDING' && c.user1 === sessionData?.username);
  const acceptedContacts = contacts.filter(c => c.status === 'ACCEPTED');

  return (
    <div className="dashboard-layout open-dashboard animate-fade-in">
      <header className="topbar open-topbar">
        <div className="open-brand">
          <div className="open-brand-mark"><MessageCircle size={19} /></div>
          <div><strong>AETHER <span>Open</span></strong></div>
        </div>
        <div className="open-user-actions">
          <button
            type="button"
            className="open-user-profile open-user-profile-btn"
            onClick={() => navigate('/open/profile')}
            title="Open profile & settings"
          >
            <span style={{ background: getAvatarGradient(sessionData?.avatarColor), color: '#fff', border: 'none' }}>
              {(sessionData?.nickname || sessionData?.username || '?').charAt(0).toUpperCase()}
            </span>
            <div>
              <strong>{sessionData?.nickname || sessionData?.username}</strong>
              <small>@{sessionData?.username}</small>
            </div>
          </button>
          <button className="open-logout-btn" onClick={handleLogOut} title="Leave AETHER Open">
            <LogOut size={16} />
          </button>
        </div>
      </header>

      <div className="dashboard-content">
        <section className="open-dashboard-hero">
          <div>
            <h1>{sessionData?.nickname || sessionData?.username}</h1>
          </div>
          <div className="open-hero-stat"><strong>{acceptedContacts.length}</strong><span>connection{acceptedContacts.length === 1 ? '' : 's'}</span></div>
        </section>

        <div className="action-bar open-action-bar">
          <button 
            className="primary-btn open-primary-btn" 
            onClick={() => setShowAddModal(true)}
          >
            <Plus size={18} /> Add a connection
          </button>
          <button 
            className={`ghost-btn open-request-btn ${incomingRequests.length > 0 ? 'has-requests' : ''}`}
            onClick={() => {
              setRequestTab('incoming');
              setShowRequestsModal(true);
            }}
          >
            <Inbox size={18} /> 
            <span>Requests</span>
            {(incomingRequests.length > 0 || pendingSent.length > 0) && (
              <span className="open-request-count">
                {incomingRequests.length > 0 ? incomingRequests.length : pendingSent.length}
              </span>
            )}
          </button>
        </div>

        {notice && (
          <div className="glass-panel open-dashboard-notice animate-fade-in">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice('')} aria-label="Dismiss notice">
              <X size={16} />
            </button>
          </div>
        )}

        {incomingRequests.length > 0 && (
          <div 
            className="glass-panel open-request-banner"
            onClick={() => {
              setRequestTab('incoming');
              setShowRequestsModal(true);
            }}
          >
            <div className="open-banner-copy">
              <Inbox size={20} />
              <span>You have <strong>{incomingRequests.length}</strong> new connection request{incomingRequests.length > 1 ? 's' : ''}.</span>
            </div>
            <span>Review requests &rarr;</span>
          </div>
        )}

        <div className="open-connections-section">
          <div className="open-section-heading"><div><h4 className="section-title">Your connections</h4></div><span>{acceptedContacts.length} total</span></div>
          <div className="chat-list">
            {acceptedContacts.length === 0 ? (
              <div className="open-empty-state"><div className="open-empty-icon"><Users size={24} /></div><h3>No connections yet</h3><button className="open-text-btn" onClick={() => setShowAddModal(true)}>Add connection <Plus size={15} /></button></div>
            ) : (
              acceptedContacts.map((c) => {
                const displayName = c.alias || c.partnerNickname || c.partnerName;
                const callBlocked = c.isBlocked || c.blockedByPartner;
                const unreadCount = c.unreadCount || 0;
                const hasUnread = unreadCount > 0;
                const recentTime = formatRecentTime(c.lastMessageAt);
                return (
                <div
                  key={c.partnerName}
                  className={`chat-item glass-panel ${hasUnread ? 'has-unread' : ''}`}
                  onClick={() => navigate(`/open/chat/${c.partnerName}`)}
                >
                  <div className="open-contact-avatar-wrap">
                    <div
                      className="open-contact-avatar"
                      style={{ background: getAvatarGradient(c.partnerAvatarColor), color: '#fff', border: 'none' }}
                    >
                      {displayName.charAt(0).toUpperCase()}
                    </div>
                    {hasUnread && (
                      <span
                        className={`open-unread-dot ${c.isMuted ? 'muted' : ''}`}
                        title={`${unreadCount} new message${unreadCount === 1 ? '' : 's'}`}
                      />
                    )}
                  </div>
                  <div className="chat-info">
                    <h4>
                      <span className="open-contact-title">
                        {displayName}
                        {c.isPinned && <Pin size={12} className="open-inline-icon accent" />}
                        {c.isMuted && <BellOff size={12} className="open-inline-icon muted" />}
                        {c.isBlocked && <Ban size={12} className="open-inline-icon danger" />}
                      </span>
                      <span className="open-contact-meta">
                        {recentTime && (
                          <span className={`open-contact-time ${hasUnread && !c.isMuted ? 'unread' : ''}`}>
                            {recentTime}
                          </span>
                        )}
                        {hasUnread ? (
                          <span className={`open-unread-pill ${c.isMuted ? 'muted' : ''}`}>
                            {unreadCount > 99 ? '99+' : unreadCount}
                          </span>
                        ) : (
                          <span className="open-contact-tag">
                            {c.isBlocked ? 'Blocked' : 'Open chat'}
                          </span>
                        )}
                      </span>
                    </h4>
                    <p style={{ color: 'var(--text-muted)' }}>
                      @{c.partnerName}
                      {hasUnread && (
                        <span className={`open-new-label ${c.isMuted ? 'muted' : ''}`}>
                          {' '}&middot; New message
                        </span>
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="open-call-header-btn"
                    disabled={callState.status !== 'idle' || callBlocked}
                    title={callBlocked ? 'Voice calls unavailable' : `Voice call ${displayName}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      startVoiceCall(c.partnerName, displayName);
                    }}
                  >
                    <Phone size={17} />
                  </button>
                </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* REQUEST BOX MODAL */}
      {showRequestsModal && (
        <div className="modal-overlay" onClick={() => setShowRequestsModal(false)}>
          <div 
            className="modal-content glass-panel" 
            style={{ borderColor: '#10B981', maxWidth: '520px', width: '92%' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <Inbox size={22} color="#10B981" />
                <h3 style={{ margin: 0, fontSize: '1.3rem' }}>Request Box</h3>
              </div>
              <button 
                className="ghost-btn" 
                style={{ width: 'auto', padding: '6px', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }} 
                onClick={() => setShowRequestsModal(false)}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ display: 'flex', gap: '8px', marginBottom: '18px', borderBottom: '1px solid var(--border-color)', paddingBottom: '12px' }}>
              <button 
                type="button"
                onClick={() => setRequestTab('incoming')}
                style={{
                  background: requestTab === 'incoming' ? 'rgba(16, 185, 129, 0.2)' : 'transparent',
                  color: requestTab === 'incoming' ? '#10B981' : 'var(--text-muted)',
                  border: requestTab === 'incoming' ? '1px solid #10B981' : '1px solid transparent',
                  borderRadius: '8px',
                  padding: '8px 16px',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: '0.88rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}
              >
                <Clock size={16} /> Received ({incomingRequests.length})
              </button>
              <button 
                type="button"
                onClick={() => setRequestTab('sent')}
                style={{
                  background: requestTab === 'sent' ? 'rgba(16, 185, 129, 0.2)' : 'transparent',
                  color: requestTab === 'sent' ? '#10B981' : 'var(--text-muted)',
                  border: requestTab === 'sent' ? '1px solid #10B981' : '1px solid transparent',
                  borderRadius: '8px',
                  padding: '8px 16px',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: '0.88rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}
              >
                <Send size={16} /> Sent ({pendingSent.length})
              </button>
            </div>

            <div style={{ maxHeight: '360px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '12px', paddingRight: '4px' }}>
              {requestTab === 'incoming' ? (
                incomingRequests.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '35px 15px', color: 'var(--text-muted)' }}>
                    <Inbox size={36} style={{ opacity: 0.35, marginBottom: '10px' }} />
                    <p style={{ margin: 0, fontSize: '0.9rem' }}>No incoming contact requests.</p>
                  </div>
                ) : (
                  incomingRequests.map((req, i) => (
                    <div 
                      key={i} 
                      className="glass-panel" 
                      style={{ 
                        padding: '14px 16px', 
                        display: 'flex', 
                        justifyContent: 'space-between', 
                        alignItems: 'center',
                        borderColor: 'rgba(16, 185, 129, 0.3)',
                        background: 'rgba(16, 185, 129, 0.05)'
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: '600', color: '#fff', fontSize: '1rem' }}>
                          {req.partnerNickname || req.partnerName}
                        </div>
                        <div style={{ fontSize: '0.82rem', color: '#10B981' }}>
                          @{req.partnerName}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                          Wants to connect with you
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button 
                          className="primary-btn" 
                          style={{ 
                            background: '#10B981', 
                            padding: '8px 14px', 
                            width: 'auto', 
                            display: 'flex', 
                            alignItems: 'center', 
                            gap: '5px',
                            fontSize: '0.85rem'
                          }} 
                          onClick={() => handleAccept(req.partnerName)}
                          title="Accept Request"
                        >
                          <Check size={16} /> Accept
                        </button>
                        <button 
                          className="ghost-btn" 
                          style={{ 
                            borderColor: 'rgba(239, 68, 68, 0.4)', 
                            color: 'var(--danger)', 
                            padding: '8px 12px', 
                            width: 'auto',
                            fontSize: '0.85rem'
                          }} 
                          onClick={() => handleReject(req.partnerName)}
                          title="Decline Request"
                        >
                          <X size={16} />
                        </button>
                      </div>
                    </div>
                  ))
                )
              ) : (
                pendingSent.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '35px 15px', color: 'var(--text-muted)' }}>
                    <Send size={36} style={{ opacity: 0.35, marginBottom: '10px' }} />
                    <p style={{ margin: 0, fontSize: '0.9rem' }}>No pending sent requests.</p>
                  </div>
                ) : (
                  pendingSent.map((req, i) => (
                    <div 
                      key={i} 
                      className="glass-panel" 
                      style={{ 
                        padding: '14px 16px', 
                        display: 'flex', 
                        justifyContent: 'space-between', 
                        alignItems: 'center',
                        opacity: 0.9
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: '600', color: '#fff', fontSize: '1rem' }}>
                          {req.partnerNickname || req.partnerName}
                        </div>
                        <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                          @{req.partnerName}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: '#F59E0B', marginTop: '4px' }}>
                          ⏳ Awaiting acceptance...
                        </div>
                      </div>
                      <div>
                        <button 
                          className="ghost-btn" 
                          style={{ 
                            borderColor: 'var(--border-color)', 
                            color: 'var(--text-muted)', 
                            padding: '6px 14px', 
                            width: 'auto', 
                            fontSize: '0.8rem' 
                          }}
                          onClick={() => handleCancelSent(req.partnerName)}
                          title="Cancel request"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ))
                )
              )}
            </div>

            <div style={{ marginTop: '20px', display: 'flex', justifyContent: 'flex-end' }}>
              <button 
                className="ghost-btn" 
                style={{ width: 'auto', padding: '8px 22px', fontSize: '0.9rem' }} 
                onClick={() => setShowRequestsModal(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADD CONTACT MODAL */}
      {showAddModal && (
        <div className="modal-overlay" onClick={() => setShowAddModal(false)}>
          <div 
            className="modal-content glass-panel" 
            style={{ borderColor: '#10B981' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3>Add Contact</h3>
            <p>Enter the exact username of the person you want to connect with.</p>
            {error && <div className="system-alert" style={{ background: 'rgba(239,68,68,0.1)' }}>{error}</div>}
            <form onSubmit={handleAddContact}>
              <input 
                type="text" 
                placeholder="Username" 
                value={targetUsername}
                onChange={(e) => setTargetUsername(e.target.value)}
                required
              />
              <div className="modal-actions">
                <button type="submit" className="primary-btn" style={{ background: '#10B981' }}>Send Request</button>
                <button type="button" className="ghost-btn" onClick={() => setShowAddModal(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default OpenDashboard;
