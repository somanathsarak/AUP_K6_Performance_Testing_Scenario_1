/**
 * utils/crypto.js  —  TOTP generation + AES encryption
 * =============================================================================
 * Ported 1:1 from the two Groovy "JSR223 PreProcessor" scripts found in the JMX
 * (they are identical in all 5 Thread Groups):
 *
 *   JMeter sampler "Login"            -> Groovy script #1  =>  randomHex(), encryptAesCbcHex()   (used in requests/auth.js)
 *   JMeter sampler "mfa-login-verify" -> Groovy script #2  =>  base32Decode(), generateTOTP(), encryptTOTP()
 *
 * Algorithms (taken from the Groovy code, NOT guessed):
 *   - TOTP   : RFC 6238, HMAC-SHA1, 30 s time step, 6 digits, secret is Base32 (CSV column "SecreteKey")
 *   - AES    : AES-256-CBC, PKCS5/PKCS7 padding
 *              key    = the 32 character string AES_KEY read as UTF-8 bytes   (config.js)
 *              IV     = a 16 byte value supplied as a 32-char HEX string (the sessionId)
 *              output = ciphertext as lower-case HEX
 *
 * k6 notes: Node.js modules (crypto, Buffer, otplib) do NOT exist in k6.
 *   - HMAC comes from the built-in `k6/crypto` module.
 *   - AES comes from the global WebCrypto API  `crypto.subtle`  (async -> these functions return Promises).
 * Verified against Node.js' native crypto for identical output (see tests/unit-crypto.test.js).
 *
 * SECURITY: nothing in this file logs secrets, OTPs, keys or ciphertexts.
 */
import { hmac } from 'k6/crypto'; // k6 built-in: HMAC (used by generateTOTP)
import { AES_KEY, TOTP } from '../config.js'; // <- config.js : AES key + TOTP settings

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

// ---------------------------------------------------------------------------------------------------------
// Small byte/hex helpers
// ---------------------------------------------------------------------------------------------------------
/** Bytes -> lower-case hex string (Groovy: byte[].encodeHex().toString()). */
export function bytesToHex(bytes) {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Hex string -> Uint8Array (Groovy: String.decodeHex()). Throws a clear error for invalid input. */
export function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error('IV must be a non-empty hexadecimal string with an even number of characters');
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

/**
 * n random bytes as hex.  Groovy: `new SecureRandom().nextBytes(random)`.
 * randomHex(16) => 32 hex characters => the "session" header value of the Login request.
 */
export function randomHex(nBytes = 16) {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(nBytes)));
}

// ---------------------------------------------------------------------------------------------------------
// AES-256-CBC  (Groovy closure `encryptAES`)
// ---------------------------------------------------------------------------------------------------------
let aesKeyPromise = null; // each VU has its own JS runtime, so this caches the imported key once per VU

function getAesKey() {
  if (!aesKeyPromise) {
    const keyBytes = new TextEncoder().encode(AES_KEY); // Groovy: KEY.getBytes(UTF_8)
    if (keyBytes.length !== 32) {
      throw new Error('AES_KEY must be exactly 32 characters (32 bytes => AES-256)');
    }
    aesKeyPromise = crypto.subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['encrypt']);
  }
  return aesKeyPromise;
}

/**
 * Encrypt `plainText` with AES-256-CBC and return the ciphertext as hex.
 * @param {string} plainText  value to encrypt (password, "false", or the 6 digit TOTP)
 * @param {string} ivHex      32 hex chars (16 bytes). In the app this is the session id.
 * @returns {Promise<string>}
 */
export async function encryptAesCbcHex(plainText, ivHex) {
  const iv = hexToBytes(ivHex);
  if (iv.length !== 16) throw new Error('IV must be 16 bytes (32 hex characters)');
  const key = await getAesKey();
  // WebCrypto AES-CBC always applies PKCS#7 padding == Java "AES/CBC/PKCS5Padding"
  const cipher = await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, key, new TextEncoder().encode(String(plainText)));
  return bytesToHex(cipher);
}

// ---------------------------------------------------------------------------------------------------------
// TOTP  (Groovy closures `base32Decode` and `generateTOTP`)
// ---------------------------------------------------------------------------------------------------------
/** RFC 4648 Base32 -> bytes. Padding '=' and whitespace are ignored, case-insensitive. */
export function base32Decode(input) {
  const s = String(input).replace(/=+$/, '').replace(/\s/g, '').toUpperCase();
  const out = [];
  let buffer = 0;
  let bitsLeft = 0;
  for (let i = 0; i < s.length; i++) {
    const val = BASE32_ALPHABET.indexOf(s[i]);
    if (val < 0) throw new Error(`Invalid Base32 character at position ${i} of the TOTP secret key`);
    buffer = (buffer << 5) | val;
    bitsLeft += 5;
    if (bitsLeft >= 8) {
      out.push((buffer >> (bitsLeft - 8)) & 0xff);
      bitsLeft -= 8;
      buffer &= (1 << bitsLeft) - 1;
    }
  }
  return Uint8Array.from(out);
}

/**
 * Generate the 6 digit TOTP for the CURRENT time (call it at execution time, never in the init context,
 * otherwise every login would reuse a stale code).
 * @param {string} secretKey  Base32 secret (CSV column "SecreteKey")
 * @param {number} [nowMs]    override "now" (used by the unit test with RFC 6238 vectors)
 * @returns {string} exactly 6 digits, zero padded
 */
export function generateTOTP(secretKey, nowMs = Date.now()) {
  if (!secretKey || !String(secretKey).trim()) {
    throw new Error('SecreteKey is missing for this user. Check the CSV file.'); // same guard as the Groovy script
  }
  const key = base32Decode(secretKey);

  // counter = floor(unixTime / 30)  -> 8 byte big-endian  (Groovy: ByteBuffer.allocate(8).putLong(counter))
  const counter = Math.floor(nowMs / 1000 / TOTP.periodSeconds);
  const msg = new ArrayBuffer(8);
  const view = new DataView(msg);
  view.setUint32(0, Math.floor(counter / 0x100000000));
  view.setUint32(4, counter >>> 0);

  // HMAC-SHA1(key, counter)  -> k6/crypto returns an ArrayBuffer when the output encoding is 'binary'
  const hash = new Uint8Array(hmac(TOTP.algorithm, key.buffer, msg, 'binary'));

  // RFC 4226 dynamic truncation
  const offset = hash[hash.length - 1] & 0x0f;
  const binary =
    ((hash[offset] & 0x7f) << 24) | ((hash[offset + 1] & 0xff) << 16) | ((hash[offset + 2] & 0xff) << 8) | (hash[offset + 3] & 0xff);

  return String(binary % Math.pow(10, TOTP.digits)).padStart(TOTP.digits, '0');
}

/**
 * Encrypt the 6 digit TOTP exactly like the Groovy script of "mfa-login-verify":
 *   encryptedTotpCode = encryptAES(totp, sessionId)       (IV = sessionId returned by the Login response)
 * @param {string} totp         6 digit code from generateTOTP()
 * @param {string} sessionIdHex the sessionId extracted from the Login response (32 hex chars)
 * @returns {Promise<string>}   hex ciphertext sent as "totpCode"
 */
export function encryptTOTP(totp, sessionIdHex) {
  if (!/^\d{6}$/.test(totp)) throw new Error('TOTP must be exactly 6 digits before encryption');
  return encryptAesCbcHex(totp, sessionIdHex);
}
