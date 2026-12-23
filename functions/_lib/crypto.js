// Criptografia com WebCrypto (runtime do Cloudflare Workers/Pages).
// Sem dependencias e sem APIs do Node.
const enc = new TextEncoder();
const dec = new TextDecoder();

export const bytesToHex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
export function hexToBytes(hex) {
  const clean = String(hex || '').trim();
  if (!/^(?:[0-9a-f]{2})+$/i.test(clean)) throw new Error('hex invalido');
  return Uint8Array.from(clean.match(/../g).map((h) => parseInt(h, 16)));
}
export function bytesToB64url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64urlToBytes(value) {
  const b64 = String(value).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - String(value).length % 4) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
export const textToB64url = (text) => bytesToB64url(enc.encode(text));
export const b64urlToText = (value) => dec.decode(b64urlToBytes(value));
export const randomHex = (n = 16) => bytesToHex(crypto.getRandomValues(new Uint8Array(n)));

export function safeEqual(a, b) {
  const ba = typeof a === 'string' ? enc.encode(a) : a;
  const bb = typeof b === 'string' ? enc.encode(b) : b;
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

export async function sha256Hex(text) {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(text)))));
}

export async function hmacB64url(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bytesToB64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(String(data)))));
}

async function pbkdf2(passwordBytes, saltBytes, length) {
  const key = await crypto.subtle.importKey('raw', passwordBytes, 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: 1 }, key, length * 8));
}

// Salsa20/8 core do scrypt (RFC 7914).
function salsa208(block) {
  const x = new Uint32Array(16);
  const view = new DataView(block.buffer, block.byteOffset, 64);
  for (let i = 0; i < 16; i++) x[i] = view.getUint32(i * 4, true);
  const orig = Uint32Array.from(x);
  const rotl = (v, n) => ((v << n) | (v >>> (32 - n))) >>> 0;
  for (let round = 0; round < 8; round += 2) {
    x[4] ^= rotl((x[0] + x[12]) >>> 0, 7); x[8] ^= rotl((x[4] + x[0]) >>> 0, 9);
    x[12] ^= rotl((x[8] + x[4]) >>> 0, 13); x[0] ^= rotl((x[12] + x[8]) >>> 0, 18);
    x[9] ^= rotl((x[5] + x[1]) >>> 0, 7); x[13] ^= rotl((x[9] + x[5]) >>> 0, 9);
    x[1] ^= rotl((x[13] + x[9]) >>> 0, 13); x[5] ^= rotl((x[1] + x[13]) >>> 0, 18);
    x[14] ^= rotl((x[10] + x[6]) >>> 0, 7); x[2] ^= rotl((x[14] + x[10]) >>> 0, 9);
    x[6] ^= rotl((x[2] + x[14]) >>> 0, 13); x[10] ^= rotl((x[6] + x[2]) >>> 0, 18);
    x[3] ^= rotl((x[15] + x[11]) >>> 0, 7); x[7] ^= rotl((x[3] + x[15]) >>> 0, 9);
    x[11] ^= rotl((x[7] + x[3]) >>> 0, 13); x[15] ^= rotl((x[11] + x[7]) >>> 0, 18);
    x[1] ^= rotl((x[0] + x[3]) >>> 0, 7); x[2] ^= rotl((x[1] + x[0]) >>> 0, 9);
    x[3] ^= rotl((x[2] + x[1]) >>> 0, 13); x[0] ^= rotl((x[3] + x[2]) >>> 0, 18);
    x[6] ^= rotl((x[5] + x[4]) >>> 0, 7); x[7] ^= rotl((x[6] + x[5]) >>> 0, 9);
    x[4] ^= rotl((x[7] + x[6]) >>> 0, 13); x[5] ^= rotl((x[4] + x[7]) >>> 0, 18);
    x[11] ^= rotl((x[10] + x[9]) >>> 0, 7); x[8] ^= rotl((x[11] + x[10]) >>> 0, 9);
    x[9] ^= rotl((x[8] + x[11]) >>> 0, 13); x[10] ^= rotl((x[9] + x[8]) >>> 0, 18);
    x[12] ^= rotl((x[15] + x[14]) >>> 0, 7); x[13] ^= rotl((x[12] + x[15]) >>> 0, 9);
    x[14] ^= rotl((x[13] + x[12]) >>> 0, 13); x[15] ^= rotl((x[14] + x[13]) >>> 0, 18);
  }
  for (let i = 0; i < 16; i++) view.setUint32(i * 4, (x[i] + orig[i]) >>> 0, true);
}

function blockMix(input, r) {
  const out = new Uint8Array(input.length);
  let x = input.slice((2 * r - 1) * 64, 2 * r * 64);
  for (let i = 0; i < 2 * r; i++) {
    for (let j = 0; j < 64; j++) x[j] ^= input[i * 64 + j];
    salsa208(x);
    const dest = (i % 2 === 0 ? i / 2 : r + (i - 1) / 2) * 64;
    out.set(x, dest);
  }
  return out;
}

function integerify(block, r) {
  const view = new DataView(block.buffer, block.byteOffset + (2 * r - 1) * 64, 8);
  return Number(view.getBigUint64(0, true) & ((1n << 53n) - 1n));
}

function roMix(block, n, r) {
  let x = block;
  const v = [];
  for (let i = 0; i < n; i++) { v.push(x); x = blockMix(x, r); }
  for (let i = 0; i < n; i++) {
    const j = integerify(x, r) % n;
    const t = new Uint8Array(x.length);
    for (let k = 0; k < x.length; k++) t[k] = x[k] ^ v[j][k];
    x = blockMix(t, r);
  }
  return x;
}

// Compativel com crypto.scryptSync do Node (padrao N=16384, r=8, p=1, 64 bytes),
// formato ADMIN_PASSWORD_HASH = "saltHex:hashHex" gerado pelo comando do guia.
export async function scryptHex(password, saltHex, keyLength = 64) {
  const n = 16384; const r = 8; const p = 1;
  const passwordBytes = enc.encode(String(password));
  let b = await pbkdf2(passwordBytes, hexToBytes(saltHex), 128 * r * p);
  for (let i = 0; i < p; i++) {
    b.set(roMix(b.slice(i * 128 * r, (i + 1) * 128 * r), n, r), i * 128 * r);
  }
  return bytesToHex(await pbkdf2(passwordBytes, b, keyLength));
}
