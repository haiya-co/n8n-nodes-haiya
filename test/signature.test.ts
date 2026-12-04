import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { signatureMatches } from '../nodes/Haiya/shared/signature';

const KEY = 'a made-up signing key';
const BODY = Buffer.from('{"answer":"Café ☕"}');
const sign = (body: Buffer, key = KEY) =>
	`sha256=${createHmac('sha256', key).update(body).digest('hex')}`;

describe('signatureMatches', () => {
	it('accepts the signature of the exact bytes received', () => {
		expect(signatureMatches(BODY, sign(BODY), KEY)).toBe(true);
	});

	it('refuses the same JSON encoded another way', () => {
		const escaped = Buffer.from('{"answer":"Caf\\u00e9 ☕"}');
		expect(JSON.parse(escaped.toString())).toEqual(JSON.parse(BODY.toString()));
		expect(signatureMatches(escaped, sign(BODY), KEY)).toBe(false);
	});

	it.each([
		['a missing header', undefined],
		['an empty header', ''],
		['no sha256= prefix', sign(BODY).slice('sha256='.length)],
		['short hex', sign(BODY).slice(0, -2)],
		['long hex', `${sign(BODY)}00`],
		['not hex', `sha256=${'z'.repeat(64)}`],
		['characters of more than one byte', `sha256=${'é'.repeat(64)}`],
		['the wrong key', sign(BODY, 'another key')],
	])('refuses %s without throwing', (_case, header) => {
		expect(signatureMatches(BODY, header, KEY)).toBe(false);
	});

	it('refuses an empty key, which anyone could sign with', () => {
		expect(signatureMatches(BODY, sign(BODY, ''), '')).toBe(false);
	});
});
