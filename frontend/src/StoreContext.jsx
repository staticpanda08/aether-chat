import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { socket } from './socket';
import {
  isWebCryptoAvailable,
  generateIdentityKeyPair,
  exportPublicKeyJwk,
  deriveConversationKey,
  deriveGroupKey,
  encryptMessage,
  decryptMessage,
  computeSafetyFingerprint,
  isEncryptedEnvelope,
  encryptBytes,
  arrayBufferToBase64,
  buildMediaEnvelope,
  parseMediaEnvelope,
  describeMediaForText,
} from './crypto/e2ee';

const StoreContext = createContext();

export const useStore = () => useContext(StoreContext);

export const StoreProvider = ({ children, sessionData }) => {
  // Structure: { [roomId]: { partnerId, isGroup, messages: [], unreadCount: 0, requiredPasscode, e2eeReady, safetyNumber } }
  const [activeSessions, setActiveSessions] = useState({});
  const [incomingRequests, setIncomingRequests] = useState([]);

  // Strictly RAM-only CryptoKey storage per roomId
  const roomKeysRef = useRef({});
  const pendingGroupPasscodesRef = useRef({});

  const registerPendingGroupPasscode = useCallback((groupId, passcode) => {
    pendingGroupPasscodesRef.current[groupId] = passcode;
  }, []);

  const ensureRoomKeyPair = useCallback(async (roomId) => {
    if (!roomKeysRef.current[roomId]?.keyPair) {
      const keyPair = await generateIdentityKeyPair();
      const publicKeyJwk = await exportPublicKeyJwk(keyPair.publicKey);
      roomKeysRef.current[roomId] = {
        ...(roomKeysRef.current[roomId] || {}),
        keyPair,
        publicKeyJwk,
        publicKeyStr: JSON.stringify(publicKeyJwk),
        aesKey: roomKeysRef.current[roomId]?.aesKey || null,
        safetyNumber: roomKeysRef.current[roomId]?.safetyNumber || '',
      };
    }
    return roomKeysRef.current[roomId];
  }, []);

  const handleReceiveMessage = useCallback(async (data) => {
    let text = data.message;
    let media = null;
    let isEncrypted = false;
    let decryptFailed = false;

    if (data.senderId !== 'SYSTEM' && isEncryptedEnvelope(data.message)) {
      const aesKey = roomKeysRef.current[data.roomId]?.aesKey || null;
      const res = await decryptMessage(aesKey, data.message);
      media = parseMediaEnvelope(res.text);
      text = media ? describeMediaForText(media) : res.text;
      isEncrypted = res.encrypted;
      decryptFailed = res.failed;
    }

    setActiveSessions((prev) => {
      const room = prev[data.roomId];
      if (!room) return prev;

      const newMessages = [
        ...(room.messages || []),
        { senderId: data.senderId, text, media, isEncrypted, decryptFailed },
      ];

      const isCurrentlyViewing = window.location.pathname.includes(`/secure/chat/${data.roomId}`);
      const unreadCount = isCurrentlyViewing ? 0 : (room.unreadCount || 0) + 1;

      return {
        ...prev,
        [data.roomId]: { ...room, messages: newMessages, unreadCount },
      };
    });
  }, []);

  const handleIncomingRequest = useCallback((data) => {
    setIncomingRequests((prev) => [...prev, data]);
  }, []);

  const handleChatStarted = useCallback(async (data) => {
    const { roomId, partnerId_for_sender, partnerId_for_receiver } = data;
    const partnerId =
      partnerId_for_sender === sessionData?.userId ? partnerId_for_receiver : partnerId_for_sender;

    setActiveSessions((prev) => ({
      ...prev,
      [roomId]: {
        partnerId,
        isGroup: false,
        messages: [],
        unreadCount: 0,
        requiredPasscode: '',
        e2eeReady: false,
        safetyNumber: '',
      },
    }));

    if (isWebCryptoAvailable()) {
      try {
        const entry = await ensureRoomKeyPair(roomId);
        socket.emit('secure_pubkey_exchange', { roomId, publicKey: entry.publicKeyStr });
      } catch (err) {
        console.error('Failed initializing Secure E2EE keypair:', err);
      }
    }
  }, [sessionData, ensureRoomKeyPair]);

  const handleSecurePubKeyExchange = useCallback(async (data) => {
    const { roomId, publicKey } = data || {};
    if (!roomId || !publicKey || !isWebCryptoAvailable()) return;

    try {
      const entry = await ensureRoomKeyPair(roomId);
      const hadKey = !!entry.aesKey;

      const aesKey = await deriveConversationKey(
        entry.keyPair.privateKey,
        publicKey,
        'AETHER-SECURE-E2EE-V1'
      );
      const safetyNumber = await computeSafetyFingerprint(entry.publicKeyJwk, publicKey);

      entry.aesKey = aesKey;
      entry.safetyNumber = safetyNumber;

      // Reply once so both sides complete key derivation even if one peer mounted slightly later
      if (!hadKey) {
        socket.emit('secure_pubkey_exchange', { roomId, publicKey: entry.publicKeyStr });
      }

      setActiveSessions((prev) => {
        const room = prev[roomId];
        if (!room) return prev;
        return {
          ...prev,
          [roomId]: { ...room, e2eeReady: true, safetyNumber },
        };
      });
    } catch (err) {
      console.error('Secure ECDH key exchange failed:', err);
    }
  }, [ensureRoomKeyPair]);

  const handleGroupStarted = useCallback(async (data) => {
    const groupId = data.groupId;
    const passcode = pendingGroupPasscodesRef.current[groupId] || '';
    delete pendingGroupPasscodesRef.current[groupId];

    setActiveSessions((prev) => ({
      ...prev,
      [groupId]: {
        partnerId: `GROUP: ${groupId}`,
        isGroup: true,
        messages: [],
        unreadCount: 0,
        requiredPasscode: '',
        e2eeReady: false,
        safetyNumber: '',
      },
    }));

    if (passcode && isWebCryptoAvailable()) {
      try {
        const aesKey = await deriveGroupKey(groupId, passcode);
        roomKeysRef.current[groupId] = { aesKey, isGroup: true };
        setActiveSessions((prev) => {
          const room = prev[groupId];
          if (!room) return prev;
          return {
            ...prev,
            [groupId]: { ...room, e2eeReady: true },
          };
        });
      } catch (err) {
        console.error('Group key derivation failed:', err);
      }
    }
  }, []);

  useEffect(() => {
    if (!socket.connected) return;

    socket.on('receive_message', handleReceiveMessage);
    socket.on('incoming_chat_request', handleIncomingRequest);
    socket.on('chat_started', handleChatStarted);
    socket.on('group_started', handleGroupStarted);
    socket.on('secure_pubkey_exchange', handleSecurePubKeyExchange);

    const handleChatTerminatedEvent = (data) => {
      alert(data.message);
      if (data.roomId) {
        delete roomKeysRef.current[data.roomId];
        setActiveSessions((prev) => {
          const next = { ...prev };
          delete next[data.roomId];
          return next;
        });
      }
    };

    socket.on('chat_terminated', handleChatTerminatedEvent);

    return () => {
      socket.off('receive_message', handleReceiveMessage);
      socket.off('incoming_chat_request', handleIncomingRequest);
      socket.off('chat_started', handleChatStarted);
      socket.off('group_started', handleGroupStarted);
      socket.off('secure_pubkey_exchange', handleSecurePubKeyExchange);
      socket.off('chat_terminated', handleChatTerminatedEvent);
    };
  }, [
    handleReceiveMessage,
    handleIncomingRequest,
    handleChatStarted,
    handleGroupStarted,
    handleSecurePubKeyExchange,
  ]);

  const encryptSecureMessage = useCallback(async (roomId, plaintext) => {
    const aesKey = roomKeysRef.current[roomId]?.aesKey;
    if (!aesKey) return null;
    return encryptMessage(aesKey, plaintext);
  }, []);

  const encryptSecureMedia = useCallback(async (roomId, file, caption = '') => {
    const aesKey = roomKeysRef.current[roomId]?.aesKey;
    if (!aesKey) return null;
    const rawBytes = await file.arrayBuffer();
    const encBytes = await encryptBytes(aesKey, rawBytes);
    const dataB64 = arrayBufferToBase64(encBytes);
    const mediaJson = buildMediaEnvelope({
      name: file.name || 'attachment',
      mime: file.type || 'application/octet-stream',
      size: file.size,
      caption,
      dataB64,
    });
    const mediaObj = parseMediaEnvelope(mediaJson);
    const envelope = await encryptMessage(aesKey, mediaJson);
    return { envelope, mediaObj };
  }, []);

  const getRoomAesKey = useCallback((roomId) => {
    return roomKeysRef.current[roomId]?.aesKey || null;
  }, []);

  const clearRoomKey = useCallback((roomId) => {
    delete roomKeysRef.current[roomId];
  }, []);

  const addMessageToRoom = (roomId, message) => {
    setActiveSessions((prev) => {
      const room = prev[roomId];
      if (!room) return prev;
      return {
        ...prev,
        [roomId]: {
          ...room,
          messages: [...(room.messages || []), message],
        },
      };
    });
  };

  const markRoomRead = (roomId) => {
    setActiveSessions((prev) => {
      if (!prev[roomId]) return prev;
      if (prev[roomId].unreadCount === 0) return prev;
      return {
        ...prev,
        [roomId]: { ...prev[roomId], unreadCount: 0 },
      };
    });
  };

  const setRoomPasscode = (roomId, passcode) => {
    setActiveSessions((prev) => {
      if (!prev[roomId]) return prev;
      return { ...prev, [roomId]: { ...prev[roomId], requiredPasscode: passcode } };
    });
  };

  const removeIncomingRequest = (senderSocketId) => {
    setIncomingRequests((prev) => prev.filter((req) => req.senderSocketId !== senderSocketId));
  };

  return (
    <StoreContext.Provider
      value={{
        activeSessions,
        incomingRequests,
        addMessageToRoom,
        markRoomRead,
        setRoomPasscode,
        removeIncomingRequest,
        setActiveSessions,
        registerPendingGroupPasscode,
        encryptSecureMessage,
        encryptSecureMedia,
        getRoomAesKey,
        clearRoomKey,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
};
