(function () {
  'use strict';

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const CURVE = { name: 'X25519' };
  const PKCS8_PREFIX = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04, 0x20]);
  const RECIPIENT_PUBLIC_KEY = 'LQpTT69ZAVeDIfFCjggDHzRMt6mfOZBfrI9CTxv0Ezk';

  function bytesToBase64Url(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function base64UrlToBytes(value) {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  }

  async function compress(bytes) {
    if (!('CompressionStream' in window)) return { bytes, method: 'n' };
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
    return { bytes: new Uint8Array(await new Response(stream).arrayBuffer()), method: 'd' };
  }

  async function decompress(bytes, method) {
    if (method === 'n') return bytes;
    if (!('DecompressionStream' in window)) throw new Error('This browser cannot decompress the secure link. Please use a current version of Chrome, Edge, Firefox, or Safari.');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function deriveAesKey(privateKey, publicKey, usage) {
    return crypto.subtle.deriveKey({ name: 'X25519', public: publicKey }, privateKey, { name: 'AES-GCM', length: 256 }, false, [usage]);
  }

  async function privateKeyFromToken(githubToken) {
    const seed = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(githubToken)));
    const pkcs8 = new Uint8Array(PKCS8_PREFIX.length + seed.length);
    pkcs8.set(PKCS8_PREFIX);
    pkcs8.set(seed, PKCS8_PREFIX.length);
    return crypto.subtle.importKey('pkcs8', pkcs8, CURVE, false, ['deriveKey']);
  }

  async function pack(payload) {
    if (!window.crypto?.subtle) throw new Error('Secure link generation needs HTTPS or localhost.');
    const compressed = await compress(encoder.encode(JSON.stringify(payload)));
    const recipient = await crypto.subtle.importKey('raw', base64UrlToBytes(RECIPIENT_PUBLIC_KEY), CURVE, false, []);
    const ephemeral = await crypto.subtle.generateKey(CURVE, true, ['deriveKey']);
    const key = await deriveAesKey(ephemeral.privateKey, recipient, 'encrypt');
    const ephemeralRaw = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, compressed.bytes));
    return ['v3', compressed.method, bytesToBase64Url(iv), bytesToBase64Url(encrypted), bytesToBase64Url(ephemeralRaw)].join('.');
  }

  async function unpack(token, githubToken) {
    if (!window.crypto?.subtle) throw new Error('Secure link opening needs HTTPS or localhost.');
    const [version, method, encodedIv, encodedData, encodedEphemeral, ...extra] = token.split('.');
    if (version !== 'v3' || !['d', 'n'].includes(method) || !encodedIv || !encodedData || !encodedEphemeral || extra.length) {
      throw new Error('This referral link is incomplete or has an unsupported format. Ask the candidate to generate a new link.');
    }
    const privateKey = await privateKeyFromToken(githubToken);
    const ephemeral = await crypto.subtle.importKey('raw', base64UrlToBytes(encodedEphemeral), CURVE, false, []);
    const key = await deriveAesKey(privateKey, ephemeral, 'decrypt');
    let decrypted;
    try {
      decrypted = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64UrlToBytes(encodedIv) }, key, base64UrlToBytes(encodedData)));
    } catch {
      throw new Error('This referral link is damaged or has been changed.');
    }
    return JSON.parse(decoder.decode(await decompress(decrypted, method)));
  }

  window.ReferralCodec = { pack, unpack };
})();
