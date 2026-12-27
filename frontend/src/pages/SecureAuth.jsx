import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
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
    <div className="auth-container secure-auth-page animate-fade-in">
      <div className="secure-auth-grid" />
      <div className="auth-box glass-panel secure-auth-card">
        <div className="auth-header secure-auth-header">
          <div className="secure-auth-mark"><ShieldCheck size={23} /></div>
          <h2>AETHER <span>Secure</span></h2>
        </div>

        {error && <div className="system-alert secure-auth-error">{error}</div>}

        <form onSubmit={handleInitialize} className="secure-auth-form">
          <div className="secure-input-group"><label>User ID</label><input 
            type="text" 
            placeholder="Ephemeral ID" 
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            autoComplete="off"
            required
          /></div>
          <div className="secure-input-group"><label>Password</label><input 
            type="password" 
            placeholder="Session password" 
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="off"
            required
          /></div>
          <div className="secure-input-group"><label>Connection passcode</label><input 
            type="password" 
            placeholder="Share with your contact" 
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            autoComplete="off"
            required
          /></div>
          
          <button type="submit" className="primary-btn secure-primary-btn">
            Initialize session
          </button>
          
          <button 
            type="button" 
            className="ghost-btn secure-back-portal"
            onClick={() => navigate('/')}
          >
            <ArrowLeft size={16} /> Back to Portal
          </button>
        </form>
      </div>
    </div>
  );
};

export default SecureAuth;
