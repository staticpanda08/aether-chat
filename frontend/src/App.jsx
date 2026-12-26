import React, { useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import LandingPage from './pages/LandingPage';
import SecureAuth from './pages/SecureAuth';
import SecureDashboard from './pages/SecureDashboard';
import SecureChat from './pages/SecureChat';
import OpenAuth from './pages/OpenAuth';
import OpenDashboard from './pages/OpenDashboard';
import OpenChat from './pages/OpenChat';
import { StoreProvider } from './StoreContext';
import { OpenCallProvider } from './OpenCallContext';
import OpenCallOverlay from './components/OpenCallOverlay';

function App() {
  const [sessionData, setSessionData] = useState(null); // { userId, connectionPasscode } for Secure
  const [openSessionData, setOpenSessionData] = useState(null); // { username, nickname } for Open

  return (
    <BrowserRouter>
      <StoreProvider sessionData={sessionData}>
        <OpenCallProvider openSessionData={openSessionData}>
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
        
          {/* Catch all */}
          <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </OpenCallProvider>
      </StoreProvider>
    </BrowserRouter>
  );
}

export default App;
