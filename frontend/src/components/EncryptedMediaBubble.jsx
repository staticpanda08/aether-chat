import { useState, useEffect } from 'react';
import { Download, FileText, Loader2, AlertCircle } from 'lucide-react';
import {
  decryptBytes,
  base64ToArrayBuffer,
  getMediaCategory,
  formatFileSize,
} from '../crypto/e2ee';

const EncryptedMediaBubble = ({
  media,
  aesKey,
  mediaToken,
  cacheRef,
  onPreviewImage,
}) => {
  const [url, setUrl] = useState(() =>
    media?.mediaId && cacheRef?.current?.has(media.mediaId)
      ? cacheRef.current.get(media.mediaId)
      : null
  );
  const [loading, setLoading] = useState(!url);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    let localCreatedUrl = null;

    const resolveMedia = async () => {
      if (!media) return;

      // Return cached ObjectURL immediately if already decrypted
      if (media.mediaId && cacheRef?.current?.has(media.mediaId)) {
        setUrl(cacheRef.current.get(media.mediaId));
        setLoading(false);
        return;
      }

      if (!aesKey) {
        setError('Encryption key unavailable');
        setLoading(false);
        return;
      }

      setLoading(true);
      setError('');
      try {
        let encryptedBuffer;
        if (media.dataB64) {
          // AETHER Secure inline RAM-only encrypted payload
          encryptedBuffer = base64ToArrayBuffer(media.dataB64);
        } else if (media.mediaId) {
          // AETHER Open authenticated encrypted binary blob download
          const res = await fetch(`/api/open/media/${media.mediaId}`, {
            headers: { 'X-Aether-Token': mediaToken || '' },
          });
          if (!res.ok) {
            throw new Error(res.status === 404 ? 'Attachment deleted from server' : 'Download failed');
          }
          encryptedBuffer = await res.arrayBuffer();
        } else {
          throw new Error('Missing attachment reference');
        }

        const decryptedBuffer = await decryptBytes(aesKey, encryptedBuffer);
        const safeMime = media.mime || 'application/octet-stream';
        const blob = new Blob([decryptedBuffer], { type: safeMime });
        const objectUrl = URL.createObjectURL(blob);

        if (!active) {
          URL.revokeObjectURL(objectUrl);
          return;
        }

        if (media.mediaId && cacheRef?.current) {
          cacheRef.current.set(media.mediaId, objectUrl);
        } else {
          localCreatedUrl = objectUrl;
        }
        setUrl(objectUrl);
      } catch (err) {
        if (active) setError(err?.message || 'Unable to decrypt attachment');
      } finally {
        if (active) setLoading(false);
      }
    };

    resolveMedia();

    return () => {
      active = false;
      if (localCreatedUrl) {
        URL.revokeObjectURL(localCreatedUrl);
      }
    };
  }, [media, aesKey, mediaToken, cacheRef]);

  const category = getMediaCategory(media?.mime);

  if (loading) {
    return (
      <div className="aether-media-state">
        <Loader2 size={16} className="aether-spin" />
        <span>Decrypting {category === 'image' ? 'photo' : 'attachment'}...</span>
      </div>
    );
  }

  if (error || !url) {
    return (
      <div className="aether-media-state error">
        <AlertCircle size={16} />
        <span>{error || 'Attachment unavailable'}</span>
      </div>
    );
  }

  return (
    <div className="aether-media-wrap">
      {category === 'image' && (
        <img
          src={url}
          alt={media.name}
          className="aether-media-img"
          onClick={() => onPreviewImage && onPreviewImage({ url, name: media.name })}
        />
      )}

      {category === 'video' && (
        <video src={url} controls className="aether-media-video" preload="metadata" />
      )}

      {category === 'audio' && (
        <audio src={url} controls className="aether-media-audio" preload="metadata" />
      )}

      {category === 'file' && (
        <a
          href={url}
          download={media.name || 'file'}
          className="aether-media-file"
          title={`Download ${media.name}`}
        >
          <span className="aether-media-file-icon"><FileText size={19} /></span>
          <span className="aether-media-file-info">
            <strong>{media.name}</strong>
            <small>{formatFileSize(media.size)}</small>
          </span>
          <Download size={16} />
        </a>
      )}

      {category !== 'file' && (
        <div className="aether-media-sub">
          <span>{media.name} &middot; {formatFileSize(media.size)}</span>
          <a href={url} download={media.name || 'media'} title={`Save ${media.name}`}>
            <Download size={13} />
          </a>
        </div>
      )}

      {media.caption && <div className="aether-media-caption">{media.caption}</div>}
    </div>
  );
};

export default EncryptedMediaBubble;
