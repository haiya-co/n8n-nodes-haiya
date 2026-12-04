import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Whether Haiya signed these bytes with this key: `X-Haiya-Signature-256` is `sha256=` and the
 * lower-case hex HMAC-SHA256 of the body exactly as it was received.
 */
export function signatureMatches(
	rawBody: Buffer,
	header: string | undefined,
	key: string,
): boolean {
	// Anyone can sign with an empty key.
	if (!header || !key) return false;
	const expected = Buffer.from(`sha256=${createHmac('sha256', key).update(rawBody).digest('hex')}`);
	const received = Buffer.from(header);
	return received.length === expected.length && timingSafeEqual(received, expected);
}
