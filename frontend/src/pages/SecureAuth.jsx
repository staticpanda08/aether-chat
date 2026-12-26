import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Shield } from 'lucide-react';
import { socket } from '../socket';

const SecureAuth = ({ setSessionData }) => {
  const navigate = useNavigate();
  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    // Connect socket only when entering the auth flow
    if (!socket.connected) {
      socket.connect();
    }

    const handleSuccess = (data) => {
      setSessionData({ userId: data.userId, connectionPasscode: passcode });
      navigate('/secure/dashboard');
    };

    const handleFailure = (data) => {
      setError(data.message);
    };

    socket.on('login_success', handleSuccess);
    socket.on('request_failed', handleFailure);

    return () => {
      socket.off('login_success', handleSuccess);
      socket.off('request_failed', handleFailure);
    };
  }, [navigate, passcode, setSessionData]);

  const handleInitialize = (e) => {
    e.preventDefault();
    setError('');
    if (!userId || !password || !passcode) {
      setError('All fields are required to initialize a RAM session.');
      return;
    }

    socket.emit('login', { 
      userId: userId.trim(), 
      loginPassword: password, 
      connectionPasscode: passcode 
    });
  };

  return (
    <div className="auth-container animate-fade-in">
      <div className="auth-box glass-panel">
        <div className="auth-header">
          <Shield className="mode-icon" style={{ fontSize: '2.5rem', marginBottom: '10px' }} />
          <h2>AETHER <span className="badge">SECURE</span></h2>
          <p className="landing-subtitle" style={{ fontSize: '0.9rem', marginBottom: 0, marginTop: '10px' }}>
            Volatile RAM Session Initialization
          </p>
        </div>

        {error && <div className="system-alert" style={{ background: 'rgba(239, 68, 68, 0.2)', color: '#FCA5A5', borderColor: '#EF4444' }}>{error}</div>}

        <form onSubmit={handleInitialize}>
          <input 
            type="text" 
            placeholder="Create your ephemeral User ID" 
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            autoComplete="off"
            required
          />
          <input 
            type="password" 
            placeholder="Session Password (For You)" 
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="off"
            required
          />
          <input 
            type="password" 
            placeholder="Connection Passcode (Give to partner)" 
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            autoComplete="off"
            required
          />
          
          <button type="submit" className="primary-btn" style={{ marginTop: '10px' }}>
            INITIALIZE SESSION
          </button>
          
          <button 
            type="button" 
            className="ghost-btn" 
            style={{ marginTop: '15px' }}
            onClick={() => navigate('/')}
          >
            Cancel
          </button>
        </form>
      </div>
    </div>
  );
};

export default SecureAuth;
