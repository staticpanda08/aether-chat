import { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { socket } from '../socket';
import { ArrowLeft, MessageCircle } from 'lucide-react';
import {
  isWebCryptoAvailable,
  createEncryptedKeyBundle,
  decryptPrivateKeyWithPassword,
} from '../crypto/e2ee';

const OpenAuth = ({ setOpenSessionData }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [isRegistering, setIsRegistering] = useState(false);
  const [username, setUsername] = useState('');
  const [nickname, setNickname] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(location.state?.notice || '');
  const [statusMsg, setStatusMsg] = useState('');
  const [isWorking, setIsWorking] = useState(false);
  const passwordRef = useRef('');

  useEffect(() => {
    if (!socket.connected) {
      socket.connect();
    }

    const handleLoginSuccess = async (data) => {
      const pw = passwordRef.current;
      passwordRef.current = '';
      try {
        if (!isWebCryptoAvailable()) {
          setError('End-to-end encryption requires HTTPS or localhost.');
          setIsWorking(false);
          setStatusMsg('');
          return;
        }

        let e2eePrivateKey = null;
        let e2eePublicKey = null;

        if (data.e2eeKeys && data.e2eeKeys.encryptedPrivateKey) {
          setStatusMsg('Unlocking your encryption keys...');
          e2eePrivateKey = await decryptPrivateKeyWithPassword(
            data.e2eeKeys.encryptedPrivateKey,
            data.e2eeKeys.salt,
            data.e2eeKeys.iv,
            pw
          );
          e2eePublicKey = data.e2eeKeys.publicKey;
        } else {
          // One-time migration for legacy accounts created before E2EE was added
          setStatusMsg('Enabling end-to-end encryption for your account...');
          const { keyPair, bundle } = await createEncryptedKeyBundle(pw);
          socket.emit('open_set_e2ee_keys', bundle);
          e2eePrivateKey = keyPair.privateKey;
          e2eePublicKey = bundle.publicKey;
        }

        setOpenSessionData({
          username: data.username,
          nickname: data.nickname,
          bio: data.bio || '',
          avatarColor: data.avatarColor || 'emerald',
          showOnlineStatus: data.showOnlineStatus !== false,
          sendReadReceipts: data.sendReadReceipts !== false,
          showTyping: data.showTyping !== false,
          createdAt: data.createdAt || null,
          mediaToken: data.mediaToken || '',
          e2eePrivateKey,
          e2eePublicKey,
        });
        setIsWorking(false);
        setStatusMsg('');
        navigate('/open/dashboard');
      } catch (err) {
        console.error('E2EE key unlock failed:', err);
        setError('Could not unlock your encryption keys. Make sure you are on HTTPS/localhost and using the correct password.');
        setIsWorking(false);
        setStatusMsg('');
      }
    };

    const handleRegisterSuccess = (data) => {
      passwordRef.current = '';
      setIsWorking(false);
      setStatusMsg('');
      alert(data.message || 'Registration successful! You can now log in.');
      setIsRegistering(false);
    };

    const handleError = (data) => {
      passwordRef.current = '';
      setIsWorking(false);
      setStatusMsg('');
      setError(data.message);
    };

    socket.on('open_login_success', handleLoginSuccess);
    socket.on('open_register_success', handleRegisterSuccess);
    socket.on('open_error', handleError);

    return () => {
      socket.off('open_login_success', handleLoginSuccess);
      socket.off('open_register_success', handleRegisterSuccess);
      socket.off('open_error', handleError);
    };
  }, [navigate, setOpenSessionData]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setStatusMsg('');

    const trimmedUsername = username.trim();
    if (!trimmedUsername) {
      setError('Username cannot be empty');
      return;
    }

    if (!isWebCryptoAvailable()) {
      setError('End-to-end encryption requires HTTPS (port 3211) or localhost.');
      return;
    }

    passwordRef.current = password;
    setIsWorking(true);

    if (isRegistering) {
      try {
        setStatusMsg('Generating your E2EE keypair...');
        const { bundle } = await createEncryptedKeyBundle(password);
        socket.emit('open_register', {
          username: trimmedUsername,
          nickname: nickname.trim(),
          password,
          e2eeKeys: bundle,
        });
      } catch (err) {
        console.error('E2EE registration keygen failed:', err);
        setError('Could not generate encryption keys in this browser.');
        setIsWorking(false);
        setStatusMsg('');
        passwordRef.current = '';
      }
    } else {
      setStatusMsg('Signing in...');
      socket.emit('open_login', { username: trimmedUsername, password });
    }
  };

  return (
    <div className="auth-container open-auth-page animate-fade-in">
      <div className="open-auth-orb open-auth-orb-one" />
      <div className="open-auth-orb open-auth-orb-two" />
      <div className="auth-box glass-panel open-auth-card">
        
        <div className="auth-header open-auth-header">
          <div className="open-auth-mark"><MessageCircle size={23} /></div>
          <h2>AETHER <span>Open</span></h2>
        </div>
        
        {error && <div className="system-alert open-auth-error">{error}</div>}
        {statusMsg && !error && (
          <div className="system-alert" style={{ borderColor: 'rgba(99,211,162,0.35)', color: '#63d3a2', background: 'rgba(16,185,129,0.08)' }}>
            {statusMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="auth-form">
          <div className="input-group open-input-group">
            <label>Username</label>
            <input 
              type="text" 
              placeholder="e.g. Neo" 
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={isWorking}
              required 
            />
          </div>

          {isRegistering && (
            <div className="input-group open-input-group">
              <label>Nickname <span>Optional</span></label>
              <input 
                type="text" 
                placeholder="e.g. The One" 
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                disabled={isWorking}
              />
            </div>
          )}

          <div className="input-group open-input-group">
            <label>Password</label>
            <input 
              type="password" 
              placeholder="••••••••" 
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={isWorking}
              required 
            />
          </div>

          <button type="submit" className="primary-btn open-primary-btn" disabled={isWorking}>
            {isWorking
              ? 'Please wait...'
              : isRegistering
              ? 'Create account'
              : 'Continue to Open'}
          </button>
        </form>

        <p className="open-auth-switch">
          {isRegistering ? 'Already have an account?' : "Don't have an account?"}
          <button type="button"
            disabled={isWorking}
            onClick={() => { setIsRegistering(!isRegistering); setError(''); setStatusMsg(''); }}
          >
            {isRegistering ? 'Login here' : 'Register here'}
          </button>
        </p>

        <button className="ghost-btn open-back-portal" onClick={() => navigate('/')}>
          <ArrowLeft size={16} /> Back to Portal
        </button>
      </div>
    </div>
  );
};

export default OpenAuth;
