import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  Copy,
  Eye,
  CheckCheck,
  Keyboard,
  ShieldCheck,
  KeyRound,
  LogOut,
  Trash2,
  User,
} from 'lucide-react';
import { socket } from '../socket';
import { AVATAR_COLORS, getAvatarGradient } from '../utils/avatarColors';
import {
  encryptPrivateKeyWithPassword,
  computePublicKeyFingerprint,
} from '../crypto/e2ee';

const OpenProfile = ({ sessionData, setOpenSessionData }) => {
  const navigate = useNavigate();

  const [nickname, setNickname] = useState(sessionData?.nickname || '');
  const [bio, setBio] = useState(sessionData?.bio || '');
  const [avatarColor, setAvatarColor] = useState(sessionData?.avatarColor || 'emerald');
  const [showOnlineStatus, setShowOnlineStatus] = useState(sessionData?.showOnlineStatus !== false);
  const [sendReadReceipts, setSendReadReceipts] = useState(sessionData?.sendReadReceipts !== false);
  const [showTyping, setShowTyping] = useState(sessionData?.showTyping !== false);
  const [createdAt, setCreatedAt] = useState(sessionData?.createdAt || null);
  const [stats, setStats] = useState({
    contactsCount: 0,
    messagesSent: 0,
    pendingRequests: 0,
    mutedCount: 0,
    blockedCount: 0,
  });

  const [fingerprint, setFingerprint] = useState('');
  const [copiedUser, setCopiedUser] = useState(false);
  const [copiedFp, setCopiedFp] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Change Password
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

  // Delete Account
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  const flashNotice = (msg) => {
    setErrorMsg('');
    setNotice(msg);
    setTimeout(() => setNotice((prev) => (prev === msg ? '' : prev)), 3500);
  };

  const flashError = (msg) => {
    setNotice('');
    setErrorMsg(msg);
    setTimeout(() => setErrorMsg((prev) => (prev === msg ? '' : prev)), 4500);
  };

  const applyProfile = (profile, nextStats) => {
    if (profile) {
      setNickname(profile.nickname || '');
      setBio(profile.bio || '');
      setAvatarColor(profile.avatarColor || 'emerald');
      setShowOnlineStatus(profile.showOnlineStatus !== false);
      setSendReadReceipts(profile.sendReadReceipts !== false);
      setShowTyping(profile.showTyping !== false);
      if (profile.createdAt) setCreatedAt(profile.createdAt);
      setOpenSessionData((prev) =>
        prev
          ? {
              ...prev,
              nickname: profile.nickname || '',
              bio: profile.bio || '',
              avatarColor: profile.avatarColor || 'emerald',
              showOnlineStatus: profile.showOnlineStatus !== false,
              sendReadReceipts: profile.sendReadReceipts !== false,
              showTyping: profile.showTyping !== false,
            }
          : prev
      );
    }
    if (nextStats) setStats(nextStats);
  };

  useEffect(() => {
    socket.emit('open_get_profile', {}, (ack) => {
      if (ack?.ok) applyProfile(ack.profile, ack.stats);
    });

    const handleUpdated = (data) => {
      applyProfile(data.profile, data.stats);
    };

    socket.on('open_profile_updated', handleUpdated);
    return () => {
      socket.off('open_profile_updated', handleUpdated);
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (sessionData?.e2eePublicKey) {
      computePublicKeyFingerprint(sessionData.e2eePublicKey)
        .then((fp) => { if (active) setFingerprint(fp); })
        .catch(() => {});
    }
    return () => { active = false; };
  }, [sessionData?.e2eePublicKey]);

  const handleSaveProfile = (e) => {
    e.preventDefault();
    setSavingProfile(true);
    socket.timeout(6000).emit(
      'open_update_profile',
      { nickname: nickname.trim(), bio: bio.trim(), avatarColor },
      (err, ack) => {
        setSavingProfile(false);
        if (err || !ack?.ok) {
          return flashError(ack?.error || 'Could not save profile changes.');
        }
        applyProfile(ack.profile, ack.stats);
        flashNotice('Profile updated.');
      }
    );
  };

  const handlePrivacyToggle = (field, value) => {
    if (field === 'showOnlineStatus') setShowOnlineStatus(value);
    if (field === 'sendReadReceipts') setSendReadReceipts(value);
    if (field === 'showTyping') setShowTyping(value);

    socket.timeout(6000).emit('open_update_profile', { [field]: value }, (err, ack) => {
      if (err || !ack?.ok) {
        flashError(ack?.error || 'Could not update privacy setting.');
        return;
      }
      applyProfile(ack.profile, ack.stats);
      flashNotice('Privacy preference saved.');
    });
  };

  const handleSelectColor = (colorId) => {
    setAvatarColor(colorId);
    socket.emit('open_update_profile', { avatarColor: colorId }, (ack) => {
      if (ack?.ok) applyProfile(ack.profile, ack.stats);
    });
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    if (newPassword.length < 4) {
      return flashError('New password must be at least 4 characters.');
    }
    if (newPassword !== confirmPassword) {
      return flashError('New passwords do not match.');
    }
    if (!sessionData?.e2eePrivateKey) {
      return flashError('E2EE private key not unlocked in memory. Please sign in again.');
    }

    setChangingPassword(true);
    try {
      // Re-wrap the existing E2EE private key with the new password so zero history is lost!
      const wrapped = await encryptPrivateKeyWithPassword(sessionData.e2eePrivateKey, newPassword);
      socket.timeout(8000).emit(
        'open_change_password',
        {
          currentPassword,
          newPassword,
          newE2eeKeys: wrapped,
        },
        (err, ack) => {
          setChangingPassword(false);
          if (err || !ack?.ok) {
            return flashError(ack?.error || 'Failed to change password.');
          }
          setCurrentPassword('');
          setNewPassword('');
          setConfirmPassword('');
          flashNotice('Password updated and E2EE key safely re-encrypted.');
        }
      );
    } catch (err) {
      setChangingPassword(false);
      console.error('Key re-wrap error:', err);
      flashError('Failed to re-encrypt your E2EE key.');
    }
  };

  const handleCopy = (text, kind) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    if (kind === 'user') {
      setCopiedUser(true);
      setTimeout(() => setCopiedUser(false), 1600);
    } else {
      setCopiedFp(true);
      setTimeout(() => setCopiedFp(false), 1600);
    }
  };

  const handleLogOut = () => {
    socket.emit('open_logout');
    setTimeout(() => { window.location.href = '/'; }, 100);
  };

  const handleDeleteAccount = (e) => {
    e.preventDefault();
    if (!deletePassword) return;
    setDeletingAccount(true);
    socket.timeout(10000).emit('open_delete_account', { password: deletePassword }, (err, ack) => {
      setDeletingAccount(false);
      if (err || !ack?.ok) {
        return flashError(ack?.error || 'Could not delete account.');
      }
      setOpenSessionData(null);
      navigate('/open/auth', {
        replace: true,
        state: { notice: 'Your account and all server data have been permanently deleted.' },
      });
    });
  };

  const displayName = nickname.trim() || sessionData?.username || 'User';
  const avatarInitial = displayName.charAt(0).toUpperCase();
  const memberSince = createdAt
    ? new Date(createdAt.includes('T') ? createdAt : createdAt.replace(' ', 'T') + 'Z').toLocaleDateString([], {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : '';

  return (
    <div className="dashboard-layout open-dashboard open-profile-page animate-fade-in">
      <header className="topbar open-topbar">
        <div className="open-header-left">
          <button
            type="button"
            className="open-back-btn"
            onClick={() => navigate('/open/dashboard')}
            title="Back to Dashboard"
          >
            <ArrowLeft size={22} />
          </button>
          <div className="open-brand">
            <div>
              <strong>Profile &amp; <span>Settings</span></strong>
              <small>@{sessionData?.username}</small>
            </div>
          </div>
        </div>
        <button
          type="button"
          className="open-logout-btn"
          onClick={handleLogOut}
          title="Log out"
        >
          <LogOut size={16} />
        </button>
      </header>

      <div className="dashboard-content open-profile-content">
        {notice && <div className="glass-panel open-profile-toast success">{notice}</div>}
        {errorMsg && <div className="glass-panel open-profile-toast error">{errorMsg}</div>}

        {/* HERO PROFILE CARD */}
        <section className="glass-panel open-profile-card">
          <div className="open-profile-hero">
            <div
              className="open-avatar open-profile-avatar"
              style={{ background: getAvatarGradient(avatarColor) }}
            >
              {avatarInitial}
            </div>
            <div className="open-profile-hero-meta">
              <h2>{displayName}</h2>
              <button
                type="button"
                className="open-copy-chip"
                onClick={() => handleCopy(sessionData?.username || '', 'user')}
                title="Copy username"
              >
                @{sessionData?.username}
                {copiedUser ? <Check size={13} /> : <Copy size={13} />}
              </button>
              {memberSince && <small>Member since {memberSince}</small>}
            </div>
          </div>

          {/* Avatar Color Picker */}
          <div className="open-profile-colors">
            <span className="open-settings-label">Avatar color</span>
            <div className="open-color-swatches">
              {AVATAR_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`open-color-swatch ${avatarColor === c.id ? 'selected' : ''}`}
                  style={{ background: c.gradient }}
                  onClick={() => handleSelectColor(c.id)}
                  title={c.label}
                  aria-label={c.label}
                >
                  {avatarColor === c.id && <Check size={14} color="#fff" />}
                </button>
              ))}
            </div>
          </div>

          {/* Name & Bio Form */}
          <form className="open-profile-form" onSubmit={handleSaveProfile}>
            <div className="open-input-group">
              <label htmlFor="profile-nickname">
                <span><User size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} /> Display name</span>
                <span>{nickname.length}/40</span>
              </label>
              <input
                id="profile-nickname"
                type="text"
                maxLength={40}
                placeholder="Enter your display name"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
              />
            </div>

            <div className="open-input-group">
              <label htmlFor="profile-bio">
                <span>About / Bio</span>
                <span>{bio.length}/160</span>
              </label>
              <textarea
                id="profile-bio"
                maxLength={160}
                rows={3}
                className="open-profile-textarea"
                placeholder="Write a short status or bio..."
                value={bio}
                onChange={(e) => setBio(e.target.value)}
              />
            </div>

            <button
              type="submit"
              className="primary-btn open-primary-btn"
              disabled={savingProfile}
            >
              {savingProfile ? 'Saving...' : 'Save profile'}
            </button>
          </form>
        </section>

        {/* STATS */}
        <section className="open-profile-stats">
          <div className="glass-panel">
            <strong>{stats.contactsCount}</strong>
            <span>Connections</span>
          </div>
          <div className="glass-panel">
            <strong>{stats.messagesSent}</strong>
            <span>Sent</span>
          </div>
          <div className="glass-panel">
            <strong>{stats.mutedCount}</strong>
            <span>Muted</span>
          </div>
          <div className="glass-panel">
            <strong>{stats.blockedCount}</strong>
            <span>Blocked</span>
          </div>
        </section>

        {/* PRIVACY SETTINGS */}
        <section className="glass-panel open-profile-card">
          <div className="open-settings-section-title">Privacy</div>

          <button
            type="button"
            className="open-settings-toggle"
            onClick={() => handlePrivacyToggle('showOnlineStatus', !showOnlineStatus)}
          >
            <span className="open-settings-row-icon"><Eye size={17} /></span>
            <span className="open-settings-row-copy">
              <strong>Online status</strong>
              <small>Let your contacts see when you are online</small>
            </span>
            <span className={`open-switch ${showOnlineStatus ? 'on' : ''}`}><span /></span>
          </button>

          <button
            type="button"
            className="open-settings-toggle"
            onClick={() => handlePrivacyToggle('sendReadReceipts', !sendReadReceipts)}
          >
            <span className="open-settings-row-icon"><CheckCheck size={17} /></span>
            <span className="open-settings-row-copy">
              <strong>Read receipts</strong>
              <small>Send blue checkmarks when you open messages</small>
            </span>
            <span className={`open-switch ${sendReadReceipts ? 'on' : ''}`}><span /></span>
          </button>

          <button
            type="button"
            className="open-settings-toggle"
            onClick={() => handlePrivacyToggle('showTyping', !showTyping)}
          >
            <span className="open-settings-row-icon"><Keyboard size={17} /></span>
            <span className="open-settings-row-copy">
              <strong>Typing indicator</strong>
              <small>Show contacts when you are typing</small>
            </span>
            <span className={`open-switch ${showTyping ? 'on' : ''}`}><span /></span>
          </button>
        </section>

        {/* SECURITY & PASSWORD */}
        <section className="glass-panel open-profile-card">
          <div className="open-settings-section-title">
            <ShieldCheck size={14} color="#63d3a2" /> Security &amp; E2EE
          </div>

          {fingerprint && (
            <div className="open-fp-box">
              <div>
                <small>Your E2EE public key fingerprint</small>
                <code>{fingerprint}</code>
              </div>
              <button
                type="button"
                className="open-alias-save"
                onClick={() => handleCopy(fingerprint, 'fp')}
                title="Copy fingerprint"
              >
                {copiedFp ? <Check size={15} /> : <Copy size={15} />}
              </button>
            </div>
          )}

          <form className="open-profile-form" onSubmit={handleChangePassword}>
            <div className="open-settings-label" style={{ marginTop: 4 }}>
              <KeyRound size={14} /> Change password (re-encrypts your E2EE key safely)
            </div>
            <input
              type="password"
              placeholder="Current password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
            />
            <input
              type="password"
              placeholder="New password (min 4 characters)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
            />
            <input
              type="password"
              placeholder="Confirm new password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
            />
            <button
              type="submit"
              className="ghost-btn open-request-btn"
              disabled={changingPassword}
            >
              {changingPassword ? 'Updating & re-encrypting key...' : 'Update password'}
            </button>
          </form>
        </section>

        {/* ACCOUNT DANGER ZONE */}
        <section className="glass-panel open-profile-card open-profile-danger">
          <div className="open-settings-section-title danger">Account</div>

          <button
            type="button"
            className="open-settings-row-btn"
            onClick={handleLogOut}
          >
            <span className="open-settings-row-icon"><LogOut size={17} /></span>
            <span className="open-settings-row-copy">
              <strong>Log out</strong>
              <small>End this session and clear keys from browser memory</small>
            </span>
          </button>

          {showDeleteConfirm ? (
            <form className="open-confirm-box danger" onSubmit={handleDeleteAccount}>
              <p>
                This permanently deletes your account <strong>@{sessionData?.username}</strong>, all messages,
                encrypted media files, contacts, and settings from the server (with SQLite <code>VACUUM</code>).
              </p>
              <input
                type="password"
                className="open-settings-input"
                placeholder="Enter your password to confirm"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                required
              />
              <div className="open-confirm-actions">
                <button
                  type="button"
                  className="open-confirm-cancel"
                  onClick={() => { setShowDeleteConfirm(false); setDeletePassword(''); }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="open-confirm-danger"
                  disabled={deletingAccount || !deletePassword}
                >
                  {deletingAccount ? 'Deleting...' : 'Delete account permanently'}
                </button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              className="open-settings-row-btn danger strong"
              onClick={() => setShowDeleteConfirm(true)}
            >
              <span className="open-settings-row-icon"><Trash2 size={17} /></span>
              <span className="open-settings-row-copy">
                <strong>Delete account permanently</strong>
                <small>Wipe account, all chats, media blobs, and server data</small>
              </span>
            </button>
          )}
        </section>
      </div>
    </div>
  );
};

export default OpenProfile;
