import { describe, expect, it } from 'vitest';

import {
	idempotencyKeyFrom,
	mediaBody,
	recipientFrom,
	templateBody,
	templateFrom,
	textBody,
} from '../nodes/Haiya/shared/messages';

const AMINA = { to: '254700000000' };
const TO_AMINA = {
	messaging_product: 'whatsapp',
	recipient_type: 'individual',
	to: '254700000000',
};
const CUSTOMER_ID = '01jq8z4m6t2v9x3c5b7n8k1h0d';

describe('recipientFrom', () => {
	it.each([
		[254700000000, '254700000000'],
		[2.547e11, '254700000000'],
		['254700000000', '254700000000'],
		[' +254 700 000-000\n', '+254 700 000-000'],
	])('sends the phone number %j as text', (value, to) => {
		expect(recipientFrom('phone', value)).toStrictEqual({ to });
	});

	it.each([null, undefined, '', '  '])('says when there is no phone number: %j', (value) => {
		expect(() => recipientFrom('phone', value)).toThrow(
			'This item has no phone number to send to.',
		);
	});

	// No Kenyan number starts with 000, so these reach nobody. They end in digits other than 0.
	it.each([
		['254000123456.0', '254000123456'],
		['+254000123456.000', '+254000123456'],
		['254 000 123 456.0', '254 000 123 456'],
		['254000123456.0.', '254000123456'],
		['254000123456.0..', '254000123456'],
		['+254000123456.0.', '+254000123456'],
		['254000123456.0 .', '254000123456'],
		['(254000123456.0.)', '(254000123456'],
		['254000123456.', '254000123456'],
		['.254000123456.00', '.254000123456'],
		['.+254000123456.0', '.+254000123456'],
	])('drops the decimals of a whole number: %j', (value, to) => {
		expect(recipientFrom('phone', value)).toStrictEqual({ to });
	});

	it.each([
		'254.000.123.456',
		'254.000.123.000',
		'+33.6.39.98.00.00',
		'+1.2025550123',
		'254000123.456',
		'00254000123.456',
	])('keeps dots that group the digits: %j', (value) => {
		expect(recipientFrom('phone', value)).toStrictEqual({ to: value });
	});

	it.each([
		254000123456.5,
		-254000123456,
		0,
		NaN,
		Infinity,
		1e21,
		2.5e22,
		'254000123456.5',
		'+254000123456.50',
		'254 000 123 456.5',
		'254000123456.123',
		'254.000.123.456.5',
		'254.000.123.456.0',
		'254000123456.0.0',
		'254000123456.0.00',
		'254000123456.5.',
		// Either a short number with decimals, or a longer one that ends in 000.
		'254000123.000',
	])('refuses %j, which would be read as another number', (value) => {
		expect(() => recipientFrom('phone', value)).toThrow(
			"This is not a phone number: check the 'To' field. Use the full number with the country code, for example 254700000000.",
		);
	});

	it.each(['+254*****0000', ' +254 ***** 0000 ', '254*****0000.0'])(
		'says what to do with the masked phone of an event: %j',
		(value) => {
			expect(() => recipientFrom('phone', value)).toThrow(
				"This phone number is masked. Set 'Send To' to 'Customer ID' and use the event's personId.",
			);
		},
	);

	it('names a customer by ID, trimmed and otherwise as given', () => {
		expect(recipientFrom('customer', ` ${CUSTOMER_ID} `)).toStrictEqual({ recipient: CUSTOMER_ID });
	});

	it.each([null, undefined, '', '  '])('says when there is no customer ID: %j', (value) => {
		expect(() => recipientFrom('customer', value)).toThrow(
			'This item has no customer ID. A lead added by hand has none until the customer writes to you.',
		);
	});
});

describe('textBody', () => {
	it('is a text message to a phone number or a customer', () => {
		expect(textBody(AMINA, 'Your order is ready.', true)).toStrictEqual({
			...TO_AMINA,
			type: 'text',
			text: { body: 'Your order is ready.', preview_url: true },
		});
		expect(textBody({ recipient: CUSTOMER_ID }, 'Asante!', false)).toStrictEqual({
			messaging_product: 'whatsapp',
			recipient_type: 'individual',
			recipient: CUSTOMER_ID,
			type: 'text',
			text: { body: 'Asante!', preview_url: false },
		});
	});
});

describe('mediaBody', () => {
	const link = 'https://example.com/file';
	const all = { link, caption: 'October', filename: 'invoice.pdf' };

	it.each(['image', 'video'] as const)('gives %s a caption and no filename', (type) => {
		expect(mediaBody(AMINA, { type, ...all })).toStrictEqual({
			...TO_AMINA,
			type,
			[type]: { link, caption: 'October' },
		});
	});

	it('gives a document a caption and a filename', () => {
		expect(mediaBody(AMINA, { type: 'document', ...all })).toStrictEqual({
			...TO_AMINA,
			type: 'document',
			document: all,
		});
	});

	it('drops the caption and filename of audio, which WhatsApp does not take', () => {
		expect(mediaBody(AMINA, { type: 'audio', ...all })).toStrictEqual({
			...TO_AMINA,
			type: 'audio',
			audio: { link },
		});
	});

	it('leaves out an empty caption and filename', () => {
		expect(mediaBody(AMINA, { type: 'document', link, caption: '', filename: '' })).toStrictEqual({
			...TO_AMINA,
			type: 'document',
			document: { link },
		});
	});
});

describe('templateBody', () => {
	const order = { name: 'order_update', language: 'en' };

	it('puts an image header, two values in order and a URL button where Meta wants them', () => {
		const body = templateBody(AMINA, {
			...order,
			header: { type: 'image', value: 'https://example.com/parcel.jpg' },
			bodyValues: [{ value: 'Amina' }, { value: 'KES 2,400' }],
			urlButton: { position: 2, value: 'orders/1042' },
		});
		expect(body).toStrictEqual({
			...TO_AMINA,
			type: 'template',
			template: {
				name: 'order_update',
				language: { code: 'en' },
				components: [
					{
						type: 'header',
						parameters: [{ type: 'image', image: { link: 'https://example.com/parcel.jpg' } }],
					},
					{
						type: 'body',
						parameters: [
							{ type: 'text', text: 'Amina' },
							{ type: 'text', text: 'KES 2,400' },
						],
					},
					{
						type: 'button',
						sub_type: 'url',
						index: '1',
						parameters: [{ type: 'text', text: 'orders/1042' }],
					},
				],
			},
		});
	});

	it('names a value of a template with named values', () => {
		const body = templateBody(AMINA, {
			...order,
			bodyValues: [{ name: 'first_name', value: 'Amina' }],
		});
		expect(body.template).toMatchObject({
			components: [
				{
					type: 'body',
					parameters: [{ type: 'text', parameter_name: 'first_name', text: 'Amina' }],
				},
			],
		});
	});

	it('sends a text header as text', () => {
		const body = templateBody(AMINA, {
			...order,
			header: { type: 'text', value: 'Order 1042' },
			bodyValues: [],
		});
		expect(body.template).toMatchObject({
			components: [{ type: 'header', parameters: [{ type: 'text', text: 'Order 1042' }] }],
		});
	});

	it.each([undefined, null, NaN, 0, 11, 1.5, -1])(
		'refuses %j as the position of the URL button',
		(position) => {
			const urlButton = { position: position as number, value: 'orders/1042' };
			expect(() => templateBody(AMINA, { ...order, bodyValues: [], urlButton })).toThrow(
				"The 'Position' of the 'URL Button' must be a whole number from 1 to 10.",
			);
		},
	);

	it('has no components when there are no values', () => {
		const body = templateBody(AMINA, { ...order, bodyValues: [] });
		expect(body.template).toStrictEqual({ name: 'order_update', language: { code: 'en' } });
	});
});

describe('templateFrom', () => {
	it.each([
		['order_update|en', { name: 'order_update', language: 'en' }],
		[' order_update | en_US ', { name: 'order_update', language: 'en_US' }],
		['Sale | May|sw', { name: 'Sale | May', language: 'sw' }],
	])('reads %j', (value, template) => {
		expect(templateFrom(value)).toStrictEqual(template);
	});

	it.each(['order_update', 'order_update|', '|en', '', null])(
		'names the format when it gets %j',
		(value) => {
			expect(() => templateFrom(value)).toThrow(
				"Write the 'Template' as name|language, for example order_update|en.",
			);
		},
	);
});

describe('idempotencyKeyFrom', () => {
	it.each([
		[' order-1042 ', 'order-1042'],
		['50% off/Amina #7', '50% off/Amina #7'],
		[1043, '1043'],
		[null, ''],
		['  ', ''],
	])('sends %j as typed, trimmed', (value, key) => {
		expect(idempotencyKeyFrom(value)).toBe(key);
	});

	it.each(['طلب-١', 'ትዕዛዝ-1', '📦 1042', 'reçu 50%', 'two\nlines'])(
		'encodes %j, which a header cannot hold',
		(value) => {
			const key = idempotencyKeyFrom(value);
			expect(key).toMatch(/^[\x21-\x7e]+$/);
			expect(decodeURIComponent(key)).toBe(value);
			expect(idempotencyKeyFrom(value)).toBe(key);
		},
	);

	it('keeps different keys different', () => {
		expect(idempotencyKeyFrom('طلب-١')).not.toBe(idempotencyKeyFrom('طلب-٢'));
	});

	it('says when a key has half a character', () => {
		expect(() => idempotencyKeyFrom('order \ud83d')).toThrow(
			"The 'Idempotency Key' has a broken character. Use letters and digits.",
		);
	});

	it('says when a key is too long, encoded or not, and does not cut it', () => {
		const tooLong = /^The 'Idempotency Key' is too long\./;
		expect(idempotencyKeyFrom('k'.repeat(255))).toHaveLength(255);
		expect(() => idempotencyKeyFrom('k'.repeat(256))).toThrow(tooLong);
		expect(idempotencyKeyFrom('ط'.repeat(42))).toHaveLength(252);
		expect(() => idempotencyKeyFrom('ط'.repeat(43))).toThrow(tooLong);
	});
});
