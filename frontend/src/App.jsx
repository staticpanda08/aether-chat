import React, { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import LandingPage from './pages/LandingPage';
import SecureAuth from './pages/SecureAuth';
import SecureDashboard from './pages/SecureDashboard';
import SecureChat from './pages/SecureChat';
import OpenAuth from './pages/OpenAuth';
import OpenDashboard from './pages/OpenDashboard';
import OpenChat from './pages/OpenChat';
import OpenProfile from './pages/OpenProfile';
import { StoreProvider } from './StoreContext';
import { OpenCallProvider } from './OpenCallContext';
import OpenCallOverlay from './components/OpenCallOverlay';
import { socket } from './socket';

function OpenSessionKeepAlive({ openSessionData, setOpenSessionData }) {
  const navigate = useNavigate();
  const [connStatus, setConnStatus] = useState('connected'); // 'connected' | 'reconnecting'

  useEffect(() => {
    const token = openSessionData?.mediaToken;
    if (!token) {
      setConnStatus('connected');
      return;
    }

    const resumeSession = () => {
      if (!socket.connected) {
        setConnStatus('reconnecting');
        socket.connect();
        return;
      }
      socket.emit('open_resume_session', { token }, (ack) => {
        if (ack?.ok) {
          setConnStatus('connected');
        }
      });
    };

    const handleConnect = () => {
      resumeSession();
    };

    const handleDisconnect = () => {
      setConnStatus('reconnecting');
    };

    const handleSessionResumed = () => {
      setConnStatus('connected');
    };

    const handleSessionExpired = (data) => {
      setConnStatus('connected');
      setOpenSessionData(null);
      navigate('/open/auth', {
        replace: true,
        state: { notice: data?.message || 'Session expired. Please sign in again.' },
      });
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        resumeSession();
      }
    };

    const handleOnline = () => {
      resumeSession();
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('open_session_resumed', handleSessionResumed);
    socket.on('open_session_expired', handleSessionExpired);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);

    if (!socket.connected) {
      setConnStatus('reconnecting');
      socket.connect();
    }

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('open_session_resumed', handleSessionResumed);
      socket.off('open_session_expired', handleSessionExpired);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
    };
  }, [openSessionData?.mediaToken, setOpenSessionData, navigate]);

  if (!openSessionData || connStatus !== 'reconnecting') return null;

  return (
    <div className="open-reconnect-banner">
      Reconnecting to server...
    </div>
  );
}

function App() {
  const [sessionData, setSessionData] = useState(null); // { userId, connectionPasscode } for Secure
  const [openSessionData, setOpenSessionData] = useState(null); // { username, nickname, mediaToken, e2eePrivateKey, e2eePublicKey } for Open

  return (
    <BrowserRouter>
      <StoreProvider sessionData={sessionData}>
        <OpenCallProvider openSessionData={openSessionData}>
          <OpenSessionKeepAlive openSessionData={openSessionData} setOpenSessionData={setOpenSessionData} />
          <OpenCallOverlay />
          <Routes>
          <Route path="/" element={<LandingPage />} />
        
        <Route 
          path="/secure/auth" 
          element={<SecureAuth setSessionData={setSessionData} />} 
        />
        
        <Route 
          path="/secure/dashboard" 
          element={
            sessionData ? 
            <SecureDashboard sessionData={sessionData} /> : 
            <Navigate to="/secure/auth" replace />
          } 
        />
        
        <Route 
          path="/secure/chat/:roomId" 
          element={
            sessionData ? 
            <SecureChat sessionData={sessionData} /> : 
            <Navigate to="/secure/auth" replace />
          } 
        />

        {/* AETHER OPEN ROUTES */}
        <Route 
          path="/open/auth" 
          element={<OpenAuth setOpenSessionData={setOpenSessionData} />} 
        />
        
        <Route 
          path="/open/dashboard" 
          element={
            openSessionData ? 
            <OpenDashboard sessionData={openSessionData} /> : 
            <Navigate to="/open/auth" replace />
          } 
        />
        
        <Route 
          path="/open/chat/:partnerUsername" 
          element={
            openSessionData ? 
            <OpenChat sessionData={openSessionData} /> : 
            <Navigate to="/open/auth" replace />
          } 
        />

        <Route
          path="/open/profile"
          element={
            openSessionData ?
            <OpenProfile sessionData={openSessionData} setOpenSessionData={setOpenSessionData} /> :
            <Navigate to="/open/auth" replace />
          }
        />
        
          {/* Catch all */}
          <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </OpenCallProvider>
      </StoreProvider>
    </BrowserRouter>
  );
}

export default App;
