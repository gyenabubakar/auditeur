const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const MAX_TIME = 2 ** 48 - 1;

let lastTime = -1;
let lastRandom: number[] = [];

/**
 * A ULID: 48 bits of milliseconds since 1970, then 80 random bits, in Crockford base32.
 * Monotonic within one process: ids made in the same millisecond count up from the first,
 * so they sort in the order they were made.
 */
export function ulid(now: number = Date.now()): string {
  if (!Number.isSafeInteger(now) || now < 0 || now > MAX_TIME) {
    throw new RangeError(`ulid: time ${now} is out of range`);
  }

  if (now <= lastTime) {
    increment(lastRandom);
  } else {
    lastTime = now;
    lastRandom = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte & 31);
  }

  return encodeTime(lastTime) + lastRandom.map((digit) => CROCKFORD[digit]).join('');
}

export function isUlid(value: string): boolean {
  return /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(value);
}

function encodeTime(time: number): string {
  let text = '';

  for (let rest = time, i = 0; i < 10; i++, rest = Math.floor(rest / 32)) {
    text = CROCKFORD[rest % 32] + text;
  }

  return text;
}

function increment(digits: number[]): void {
  for (let i = digits.length - 1; i >= 0; i--) {
    if (digits[i]! < 31) {
      digits[i]! += 1;

      return;
    }

    digits[i] = 0;
  }

  throw new RangeError('ulid: more than 2^80 ids in one millisecond');
}
