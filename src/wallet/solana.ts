const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MAP = new Map([...ALPHABET].map((c, i) => [c, i]));

/** A Solana public key is base58 that decodes to exactly 32 bytes (32–44 chars). */
export function isSolanaAddress(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const s = value.trim();
  if (s.length < 32 || s.length > 44) return false;
  if (!/^[1-9A-HJ-NP-Za-km-z]+$/.test(s)) return false;
  return decodedLength(s) === 32;
}

/** Exact decoded byte length using BigInt (simple and reliable for 32-44 chars). */
export function decodedLength(s: string): number {
  let n = 0n;
  for (const ch of s) {
    const v = MAP.get(ch);
    if (v === undefined) return -1;
    n = n * 58n + BigInt(v);
  }
  let len = 0;
  while (n > 0n) {
    n >>= 8n;
    len++;
  }
  const zeros = s.length - s.replace(/^1+/, '').length;
  return len + zeros;
}
