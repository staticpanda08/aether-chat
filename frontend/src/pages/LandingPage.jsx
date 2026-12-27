import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Shield, MessageCircle } from 'lucide-react';

const LandingPage = () => {
  const navigate = useNavigate();

  return (
    <div className="landing-container animate-fade-in">
      <div className="landing-inner">
        <div className="landing-hero">
          <h1 className="logo glitch landing-hero-title" data-text="AETHER">AETHER</h1>
          <p className="landing-hero-subtitle">
            Welcome to the future of communication. Choose your reality.
          </p>
        </div>

        <div className="landing-portal-grid">
          {/* AETHER SECURE PORTAL */}
          <div
            className="glass-panel landing-portal-card secure"
            onClick={() => navigate('/secure/auth')}
          >
            <div className="landing-portal-icon secure">
              <Shield size={44} color="var(--accent-color)" />
            </div>
            <h2>AETHER Secure</h2>
            <p>
              Volatile memory tunnels with ephemeral end-to-end encryption. Zero persistence — when the tunnel closes, it&apos;s gone forever.
            </p>
            <button className="primary-btn">Enter Secure</button>
          </div>

          {/* AETHER OPEN PORTAL */}
          <div
            className="glass-panel landing-portal-card open"
            onClick={() => navigate('/open/auth')}
          >
            <div className="landing-portal-icon open">
              <MessageCircle size={44} color="#10B981" />
            </div>
            <h2>AETHER Open</h2>
            <p>
              Registered, persistent, end-to-end encrypted connections. Chat, share encrypted media, and place WebRTC voice calls anytime.
            </p>
            <button className="primary-btn" style={{ background: '#10B981' }}>Enter Open</button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LandingPage;
