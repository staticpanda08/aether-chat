import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Shield, MessageCircle } from 'lucide-react';

const LandingPage = () => {
  const navigate = useNavigate();

  return (
    <div className="landing-container animate-fade-in" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', padding: '40px', textAlign: 'center' }}>
      
      <div style={{ marginBottom: '60px' }}>
        <h1 className="logo glitch" data-text="AETHER" style={{ fontSize: '5rem', marginBottom: '10px' }}>AETHER</h1>
        <p style={{ color: 'var(--text-muted)', fontSize: '1.2rem', maxWidth: '600px', margin: '0 auto' }}>
          Welcome to the future of communication. Choose your reality.
        </p>
      </div>

      <div style={{ display: 'flex', gap: '40px', flexWrap: 'wrap', justifyContent: 'center', width: '100%', maxWidth: '1000px' }}>
        
        {/* AETHER SECURE PORTAL */}
        <div 
          className="glass-panel" 
          style={{ flex: '1 1 400px', padding: '50px 30px', cursor: 'pointer', transition: 'transform 0.3s ease, border-color 0.3s ease', display: 'flex', flexDirection: 'column', alignItems: 'center' }}
          onClick={() => navigate('/secure/auth')}
          onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-10px)'; e.currentTarget.style.borderColor = 'var(--accent)'; }}
          onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.05)'; }}
        >
          <div style={{ background: 'rgba(56, 189, 248, 0.1)', padding: '20px', borderRadius: '50%', marginBottom: '20px' }}>
            <Shield size={48} color="var(--accent)" />
          </div>
          <h2 style={{ fontSize: '2rem', marginBottom: '15px', color: '#fff' }}>AETHER Secure</h2>
          <p style={{ color: 'var(--text-muted)', marginBottom: '30px', lineHeight: '1.6' }}>
            Military-grade, volatile memory tunnels. Zero persistence, absolute privacy. When the tunnel is destroyed, it's gone forever.
          </p>
          <button className="primary-btn">Enter Secure</button>
        </div>

        {/* AETHER OPEN PORTAL */}
        <div 
          className="glass-panel" 
          style={{ flex: '1 1 400px', padding: '50px 30px', cursor: 'pointer', transition: 'transform 0.3s ease, border-color 0.3s ease', display: 'flex', flexDirection: 'column', alignItems: 'center' }}
          onClick={() => navigate('/open/auth')}
          onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-10px)'; e.currentTarget.style.borderColor = '#10B981'; }}
          onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.05)'; }}
        >
          <div style={{ background: 'rgba(16, 185, 129, 0.1)', padding: '20px', borderRadius: '50%', marginBottom: '20px' }}>
            <MessageCircle size={48} color="#10B981" />
          </div>
          <h2 style={{ fontSize: '2rem', marginBottom: '15px', color: '#fff' }}>AETHER Open</h2>
          <p style={{ color: 'var(--text-muted)', marginBottom: '30px', lineHeight: '1.6' }}>
            Registered, persistent, and trusted connections. Build your network, keep your chat history, and stay connected anytime.
          </p>
          <button className="primary-btn" style={{ background: '#10B981' }}>Enter Open</button>
        </div>

      </div>
    </div>
  );
};

export default LandingPage;
