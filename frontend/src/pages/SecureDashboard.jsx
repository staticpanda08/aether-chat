import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../StoreContext';
import { socket } from '../socket';
import { ShieldAlert, Plus, Users, Shield, ArrowRight } from 'lucide-react';

const SecureDashboard = ({ sessionData }) => {
  const navigate = useNavigate();
  const { activeSessions, incomingRequests, removeIncomingRequest, registerPendingGroupPasscode } = useStore();

  const [showRequestModal, setShowRequestModal] = useState(false);
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false);
  const [showJoinGroupModal, setShowJoinGroupModal] = useState(false);
  const [showUnlockModal, setShowUnlockModal] = useState(false);
  const [targetId, setTargetId] = useState('');
  const [targetPasscode, setTargetPasscode] = useState('');
  const [groupId, setGroupId] = useState('');
  const [groupPasscode, setGroupPasscode] = useState('');
  const [unlockRoomId, setUnlockRoomId] = useState(null);
  const [unlockPasscode, setUnlockPasscode] = useState('');
  const [unlockError, setUnlockError] = useState('');

  // Handle requesting a new chat
  const handleRequestChat = (e) => {
    e.preventDefault();
    if (targetId && targetPasscode) {
      socket.emit('request_chat', { targetId, targetPasscode });
      setShowRequestModal(false);
      setTargetId('');
      setTargetPasscode('');
      alert(`Request sent to ${targetId}. Waiting for them to accept...`);
    }
  };

  // Handle incoming requests
  const handleAcceptRequest = (senderSocketId) => {
    socket.emit('accept_chat', { senderSocketId });
    removeIncomingRequest(senderSocketId);
  };

  const handleRejectRequest = (senderSocketId) => {
    socket.emit('reject_chat', { senderSocketId });
    removeIncomingRequest(senderSocketId);
  };

  // Handle unlocking a minimized chat
  const handleUnlockClick = (roomId) => {
    setUnlockRoomId(roomId);
    setShowUnlockModal(true);
    setUnlockError('');
  };

  const handleUnlockSubmit = (e) => {
    e.preventDefault();
    const session = activeSessions[unlockRoomId];
    if (!session) return;

    // Local screen lock: Verify using the user's own connection passcode for ALL chats (private and groups)
    if (unlockPasscode === sessionData.connectionPasscode) {
      setShowUnlockModal(false);
      setUnlockPasscode('');
      navigate(`/secure/chat/${unlockRoomId}`);
    } else {
      setUnlockError('Invalid connection passcode.');
    }
  };

  // Handle Groups
  const handleCreateGroupSubmit = (e) => {
    e.preventDefault();
    const id = groupId.trim();
    const pass = groupPasscode.trim();
    if (id && pass) {
      registerPendingGroupPasscode(id, pass);
      socket.emit('create_group', { groupId: id, groupPasscode: pass });
      setShowCreateGroupModal(false);
      setGroupId('');
      setGroupPasscode('');
    }
  };

  const handleJoinGroupSubmit = (e) => {
    e.preventDefault();
    const id = groupId.trim();
    const pass = groupPasscode.trim();
    if (id && pass) {
      registerPendingGroupPasscode(id, pass);
      socket.emit('join_group', { groupId: id, groupPasscode: pass });
      setShowJoinGroupModal(false);
      setGroupId('');
      setGroupPasscode('');
    }
  };

  const handleLogOut = () => {
    window.location.href = '/'; // Hard reload triggers socket disconnect and RAM wipe on server
  };

  // Listen for navigation when chat starts
  React.useEffect(() => {
    const onChatStarted = (data) => navigate(`/secure/chat/${data.roomId}`);
    const onGroupStarted = (data) => navigate(`/secure/chat/${data.groupId}`);

    socket.on('chat_started', onChatStarted);
    socket.on('group_started', onGroupStarted);

    return () => {
      socket.off('chat_started', onChatStarted);
      socket.off('group_started', onGroupStarted);
    };
  }, [navigate]);

  return (
    <div className="dashboard-layout secure-dashboard animate-fade-in">
      <header className="topbar secure-topbar">
        <div className="secure-brand">
          <div className="secure-brand-mark"><Shield size={18} /></div>
          <strong>AETHER <span>Secure</span></strong>
        </div>
        <div className="secure-user-actions">
          <div className="secure-session-state"><span className="status-indicator" title="RAM Session Active"></span><span>{sessionData.userId}</span></div>
          <button className="secure-logout-btn" onClick={handleLogOut}>
            End session
          </button>
        </div>
      </header>

      <div className="dashboard-content">
        <div className="secure-dashboard-heading"><h1>Secure sessions</h1><span>{Object.keys(activeSessions).length} active</span></div>
        <div className="action-bar secure-action-bar">
          <button className="ghost-btn" onClick={() => setShowCreateGroupModal(true)}>
            <Users size={16} /> Create group
          </button>
          <button className="secure-connect-btn" onClick={() => setShowRequestModal(true)}>
            <Plus size={18} /> New connection
          </button>
          <button className="ghost-btn" onClick={() => setShowJoinGroupModal(true)}>
            <ArrowRight size={16} /> Join group
          </button>
        </div>

        {incomingRequests.length > 0 && (
          <div className="secure-request-section">
            <h4 className="section-title secure-request-title">
              Incoming Bridge Requests
            </h4>
            <div className="chat-list">
              {incomingRequests.map((req, i) => (
                <div key={i} className="glass-panel secure-request-row">
                  <span><strong>{req.senderId}</strong> is requesting a secure chat.</span>
                  <div className="secure-request-actions">
                    <button className="primary-btn secure-primary-btn" onClick={() => handleAcceptRequest(req.senderSocketId)}>Accept</button>
                    <button className="danger-btn" onClick={() => handleRejectRequest(req.senderSocketId)}>Reject</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="secure-tunnels-section">
          <h4 className="section-title">Active tunnels</h4>
          <div className="chat-list">
            {Object.keys(activeSessions).length === 0 ? (
              <div className="secure-empty-state"><ShieldAlert size={22} /><span>No active sessions</span></div>
            ) : (
              Object.entries(activeSessions).map(([roomId, session]) => (
                <div key={roomId} className="chat-item glass-panel secure-session-row" onClick={() => handleUnlockClick(roomId)}>
                  <div className="chat-info">
                    <h4>{session.partnerId}</h4>
                    <p>Encrypted Tunnel Active</p>
                  </div>
                  {session.unreadCount > 0 && (
                    <div className="unread-badge">{session.unreadCount} New</div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Modals */}
      {showRequestModal && (
        <div className="modal-overlay">
          <div className="modal-content glass-panel">
            <h3>Initiate Bridge</h3>
            <p>Enter the recipient's exact ephemeral ID and connection passcode.</p>
            <form onSubmit={handleRequestChat}>
              <input 
                type="text" 
                placeholder="Recipient ID" 
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                required
              />
              <input 
                type="password" 
                placeholder="Recipient Connection Passcode" 
                value={targetPasscode}
                onChange={(e) => setTargetPasscode(e.target.value)}
                required
              />
              <div className="modal-actions">
                <button type="submit" className="primary-btn">Request Connection</button>
                <button type="button" className="ghost-btn" onClick={() => setShowRequestModal(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showCreateGroupModal && (
        <div className="modal-overlay">
          <div className="modal-content glass-panel">
            <h3>Create Group</h3>
            <p>Define a unique Group ID and Connection Passcode.</p>
            <form onSubmit={handleCreateGroupSubmit}>
              <input 
                type="text" 
                placeholder="Group ID" 
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                required
              />
              <input 
                type="password" 
                placeholder="Group Connection Passcode" 
                value={groupPasscode}
                onChange={(e) => setGroupPasscode(e.target.value)}
                required
              />
              <div className="modal-actions">
                <button type="submit" className="primary-btn">Create Group</button>
                <button type="button" className="ghost-btn" onClick={() => setShowCreateGroupModal(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showJoinGroupModal && (
        <div className="modal-overlay">
          <div className="modal-content glass-panel">
            <h3>Join Group</h3>
            <p>Enter an existing Group ID and its Connection Passcode.</p>
            <form onSubmit={handleJoinGroupSubmit}>
              <input 
                type="text" 
                placeholder="Group ID" 
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                required
              />
              <input 
                type="password" 
                placeholder="Group Connection Passcode" 
                value={groupPasscode}
                onChange={(e) => setGroupPasscode(e.target.value)}
                required
              />
              <div className="modal-actions">
                <button type="submit" className="primary-btn">Join Group</button>
                <button type="button" className="ghost-btn" onClick={() => setShowJoinGroupModal(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showUnlockModal && (
        <div className="modal-overlay">
          <div className="modal-content glass-panel">
            <h3>Unlock Tunnel</h3>
            <p>Enter the connection passcode for <strong>{activeSessions[unlockRoomId]?.partnerId}</strong> to resume.</p>
            {unlockError && <div className="system-alert" style={{ background: 'rgba(239, 68, 68, 0.2)', color: '#FCA5A5', borderColor: '#EF4444' }}>{unlockError}</div>}
            <form onSubmit={handleUnlockSubmit}>
              <input 
                type="password" 
                placeholder="Connection Passcode" 
                value={unlockPasscode}
                onChange={(e) => setUnlockPasscode(e.target.value)}
                required
              />
              <div className="modal-actions">
                <button type="submit" className="primary-btn">Unlock Session</button>
                <button type="button" className="ghost-btn" onClick={() => setShowUnlockModal(false)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default SecureDashboard;
