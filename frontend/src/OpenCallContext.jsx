import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { socket } from './socket';

const OpenCallContext = createContext(null);

export const useOpenCall = () => useContext(OpenCallContext);

const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export const OpenCallProvider = ({ children, openSessionData }) => {
  const [callState, setCallState] = useState({
    status: 'idle', // 'idle' | 'calling' | 'ringing' | 'connecting' | 'connected'
    callId: null,
    partner: null, // { username, nickname }
    isMuted: false,
    isMinimized: false,
    durationSeconds: 0,
  });
  const [callNotice, setCallNotice] = useState(null); // { message, httpsUrl? }

  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const pendingCandidatesRef = useRef([]);
  const incomingOfferRef = useRef(null);
  const callMetaRef = useRef({ status: 'idle', callId: null, partnerUsername: null });
  const ringIntervalRef = useRef(null);
  const audioCtxRef = useRef(null);

  const stopRingtone = useCallback(() => {
    if (ringIntervalRef.current) {
      clearInterval(ringIntervalRef.current);
      ringIntervalRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        audioCtxRef.current.close();
      } catch (_) {}
      audioCtxRef.current = null;
    }
  }, []);

  const startRingtone = useCallback((mode) => {
    stopRingtone();
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;

      const playTone = () => {
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(mode === 'incoming' ? 520 : 440, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.06, now + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + (mode === 'incoming' ? 0.55 : 0.4));
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.6);
      };

      playTone();
      ringIntervalRef.current = setInterval(playTone, mode === 'incoming' ? 1800 : 2400);
    } catch (_) {
      // Ignore if browser blocks audio before gesture
    }
  }, [stopRingtone]);

  const cleanupCall = useCallback(() => {
    stopRingtone();

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }

    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch (_) {}
      pcRef.current = null;
    }

    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }

    pendingCandidatesRef.current = [];
    incomingOfferRef.current = null;
    callMetaRef.current = { status: 'idle', callId: null, partnerUsername: null };

    setCallState({
      status: 'idle',
      callId: null,
      partner: null,
      isMuted: false,
      isMinimized: false,
      durationSeconds: 0,
    });
  }, [stopRingtone]);

  const showNotice = useCallback((message, httpsUrl = null) => {
    setCallNotice({ message, httpsUrl });
    setTimeout(() => {
      setCallNotice((prev) => (prev?.message === message ? null : prev));
    }, httpsUrl ? 12000 : 4500);
  }, []);

  const getMicrophoneStream = useCallback(async () => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      const httpsUrl = `https://${window.location.hostname}:3211${window.location.pathname}`;
      showNotice(
        'Voice calling requires HTTPS on local network devices. Switch to the secure HTTPS URL to use your microphone.',
        httpsUrl
      );
      throw new Error('INSECURE_CONTEXT');
    }
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (err) {
      showNotice('Microphone access denied or unavailable. Please allow mic permissions in your browser.');
      throw err;
    }
  }, [showNotice]);

  const createPeerConnection = useCallback((callId, partnerUsername) => {
    const pc = new RTCPeerConnection(ICE_CONFIG);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        socket.emit('open_call_ice', {
          callId,
          targetUsername: partnerUsername,
          candidate: event.candidate,
        });
      }
    };

    pc.ontrack = (event) => {
      const [remoteStream] = event.streams;
      if (remoteAudioRef.current && remoteStream) {
        remoteAudioRef.current.srcObject = remoteStream;
        remoteAudioRef.current.play().catch(() => {});
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        stopRingtone();
        callMetaRef.current.status = 'connected';
        setCallState((prev) =>
          prev.callId === callId ? { ...prev, status: 'connected' } : prev
        );
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (callMetaRef.current.callId === callId) {
          cleanupCall();
        }
      }
    };

    pcRef.current = pc;
    return pc;
  }, [cleanupCall, stopRingtone]);

  const flushPendingCandidates = useCallback(async (pc) => {
    const queued = pendingCandidatesRef.current;
    pendingCandidatesRef.current = [];
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.error('Failed adding queued ICE candidate:', err);
      }
    }
  }, []);

  const startVoiceCall = useCallback(async (partnerUsername, partnerNickname = '') => {
    if (!openSessionData) return;
    if (callMetaRef.current.status !== 'idle') {
      showNotice('Finish your current call before starting a new one.');
      return;
    }

    const callId = `${openSessionData.username}_${partnerUsername}_${Date.now()}`;
    let stream;
    try {
      stream = await getMicrophoneStream();
    } catch (_) {
      return;
    }

    localStreamRef.current = stream;
    callMetaRef.current = { status: 'calling', callId, partnerUsername };
    setCallState({
      status: 'calling',
      callId,
      partner: { username: partnerUsername, nickname: partnerNickname },
      isMuted: false,
      isMinimized: false,
      durationSeconds: 0,
    });
    startRingtone('outgoing');

    try {
      const pc = createPeerConnection(callId, partnerUsername);
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      socket.emit('open_call_offer', {
        targetUsername: partnerUsername,
        callId,
        offer,
      });
    } catch (err) {
      console.error('Error starting call:', err);
      showNotice('Could not start voice call.');
      cleanupCall();
    }
  }, [openSessionData, getMicrophoneStream, startRingtone, createPeerConnection, showNotice, cleanupCall]);

  const acceptIncomingCall = useCallback(async () => {
    const { callId, partner } = callState;
    const offer = incomingOfferRef.current;
    if (!callId || !partner || !offer) return;

    stopRingtone();

    let stream;
    try {
      stream = await getMicrophoneStream();
    } catch (_) {
      socket.emit('open_call_reject', { callId, reason: 'Microphone unavailable' });
      cleanupCall();
      return;
    }

    localStreamRef.current = stream;
    callMetaRef.current.status = 'connecting';
    setCallState((prev) => ({ ...prev, status: 'connecting', isMinimized: false }));

    try {
      const pc = createPeerConnection(callId, partner.username);
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      await flushPendingCandidates(pc);

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      socket.emit('open_call_answer', { callId, answer });
      // Transition to connected as soon as answer is sent; onconnectionstatechange also confirms it
      callMetaRef.current.status = 'connected';
      setCallState((prev) => (prev.callId === callId ? { ...prev, status: 'connected' } : prev));
    } catch (err) {
      console.error('Error accepting call:', err);
      showNotice('Failed to connect call.');
      socket.emit('open_call_reject', { callId, reason: 'Connection error' });
      cleanupCall();
    }
  }, [callState, stopRingtone, getMicrophoneStream, createPeerConnection, flushPendingCandidates, showNotice, cleanupCall]);

  const rejectIncomingCall = useCallback(() => {
    const { callId } = callMetaRef.current;
    if (callId) {
      socket.emit('open_call_reject', { callId, reason: 'Call declined' });
    }
    cleanupCall();
  }, [cleanupCall]);

  const endCall = useCallback(() => {
    const { callId } = callMetaRef.current;
    if (callId) {
      socket.emit('open_call_end', { callId });
    }
    cleanupCall();
  }, [cleanupCall]);

  const toggleMute = useCallback(() => {
    if (!localStreamRef.current) return;
    setCallState((prev) => {
      const nextMuted = !prev.isMuted;
      localStreamRef.current.getAudioTracks().forEach((track) => {
        track.enabled = !nextMuted;
      });
      return { ...prev, isMuted: nextMuted };
    });
  }, []);

  const toggleMinimize = useCallback(() => {
    setCallState((prev) => ({ ...prev, isMinimized: !prev.isMinimized }));
  }, []);

  // Call duration timer
  useEffect(() => {
    if (callState.status !== 'connected') return;
    const timer = setInterval(() => {
      setCallState((prev) => ({ ...prev, durationSeconds: prev.durationSeconds + 1 }));
    }, 1000);
    return () => clearInterval(timer);
  }, [callState.status]);

  // Auto-hangup unanswered outgoing calls after 45 seconds
  useEffect(() => {
    if (callState.status !== 'calling') return;
    const timeout = setTimeout(() => {
      if (callMetaRef.current.status === 'calling') {
        showNotice('No answer.');
        endCall();
      }
    }, 45000);
    return () => clearTimeout(timeout);
  }, [callState.status, endCall, showNotice]);

  // Global Socket.IO signaling listeners for AETHER Open
  useEffect(() => {
    if (!openSessionData) {
      cleanupCall();
      return;
    }

    const handleIncomingCall = (data) => {
      const { callId, callerUsername, callerNickname, offer, isMuted } = data;
      if (callMetaRef.current.status !== 'idle') {
        socket.emit('open_call_reject', { callId, reason: 'User is busy on another call.' });
        return;
      }

      incomingOfferRef.current = offer;
      pendingCandidatesRef.current = [];
      callMetaRef.current = { status: 'ringing', callId, partnerUsername: callerUsername };

      setCallState({
        status: 'ringing',
        callId,
        partner: { username: callerUsername, nickname: callerNickname || '' },
        isMuted: false,
        isMinimized: false,
        durationSeconds: 0,
      });
      if (!isMuted) {
        startRingtone('incoming');
      }
    };

    const handleCallAnswered = async (data) => {
      const { callId, answer } = data;
      if (callMetaRef.current.callId !== callId || !pcRef.current) return;

      stopRingtone();
      try {
        await pcRef.current.setRemoteDescription(new RTCSessionDescription(answer));
        await flushPendingCandidates(pcRef.current);
        callMetaRef.current.status = 'connected';
        setCallState((prev) =>
          prev.callId === callId ? { ...prev, status: 'connected' } : prev
        );
      } catch (err) {
        console.error('Failed setting remote answer:', err);
        cleanupCall();
      }
    };

    const handleRemoteIce = async (data) => {
      const { callId, candidate } = data;
      if (!candidate || callMetaRef.current.callId !== callId) return;

      const pc = pcRef.current;
      if (pc && pc.remoteDescription) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (err) {
          console.error('Failed adding ICE candidate:', err);
        }
      } else {
        pendingCandidatesRef.current.push(candidate);
      }
    };

    const handleCallRejected = (data) => {
      if (callMetaRef.current.callId !== data.callId) return;
      showNotice(data.reason || 'Call declined.');
      cleanupCall();
    };

    const handleCallUnavailable = (data) => {
      showNotice(data.reason || 'User unavailable.');
      cleanupCall();
    };

    const handleCallEnded = (data) => {
      if (callMetaRef.current.callId !== data.callId) return;
      showNotice('Voice call ended.');
      cleanupCall();
    };

    const handleCallHandled = (data) => {
      if (callMetaRef.current.callId === data.callId) {
        cleanupCall();
      }
    };

    const handleCallError = (data) => {
      showNotice(data.message || 'Call error.');
      cleanupCall();
    };

    socket.on('open_incoming_call', handleIncomingCall);
    socket.on('open_call_answered', handleCallAnswered);
    socket.on('open_call_ice', handleRemoteIce);
    socket.on('open_call_rejected', handleCallRejected);
    socket.on('open_call_unavailable', handleCallUnavailable);
    socket.on('open_call_ended', handleCallEnded);
    socket.on('open_call_handled', handleCallHandled);
    socket.on('open_call_error', handleCallError);

    return () => {
      socket.off('open_incoming_call', handleIncomingCall);
      socket.off('open_call_answered', handleCallAnswered);
      socket.off('open_call_ice', handleRemoteIce);
      socket.off('open_call_rejected', handleCallRejected);
      socket.off('open_call_unavailable', handleCallUnavailable);
      socket.off('open_call_ended', handleCallEnded);
      socket.off('open_call_handled', handleCallHandled);
      socket.off('open_call_error', handleCallError);
    };
  }, [openSessionData, cleanupCall, flushPendingCandidates, showNotice, startRingtone, stopRingtone]);

  return (
    <OpenCallContext.Provider
      value={{
        callState,
        callNotice,
        dismissNotice: () => setCallNotice(null),
        startVoiceCall,
        acceptIncomingCall,
        rejectIncomingCall,
        endCall,
        toggleMute,
        toggleMinimize,
      }}
    >
      <audio ref={remoteAudioRef} autoPlay playsInline style={{ display: 'none' }} />
      {children}
    </OpenCallContext.Provider>
  );
};
