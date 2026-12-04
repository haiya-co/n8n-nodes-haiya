import { describe, expect, it } from 'vitest';

import {
	mediaBody,
	recipientFrom,
	templateBody,
	templateFrom,
	textBody,
} from '../nodes/Haiya/shared/messages';

const AMINA = { to: '254722555046' };
const TO_AMINA = {
	messaging_product: 'whatsapp',
	recipient_type: 'individual',
	to: '254722555046',
};
const CUSTOMER_ID = '01jq8z4m6t2v9x3c5b7n8k1h0d';

describe('recipientFrom', () => {
	it.each([
		[254722555046, '254722555046'],
		[2.54722555046e11, '254722555046'],
		['254722555046', '254722555046'],
		[' +254 722 555-046\n', '+254 722 555-046'],
	])('sends the phone number %j as text', (value, to) => {
		expect(recipientFrom('phone', value)).toStrictEqual({ to });
	});

	it.each([null, undefined, '', '  '])('says when there is no phone number: %j', (value) => {
		expect(() => recipientFrom('phone', value)).toThrow(
			'This item has no phone number to send to.',
		);
	});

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
				'Write the template as name|language, for example order_update|en.',
			);
		},
	);
});
