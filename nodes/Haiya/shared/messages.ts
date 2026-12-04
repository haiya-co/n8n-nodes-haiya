import type { IDataObject } from 'n8n-workflow';

/** Who a message goes to: a phone number, or a customer's ID in Haiya. */
export type Recipient = { to: string } | { recipient: string };

/** Haiya's limit on the Idempotency-Key header. */
const KEY_MAX = 255;

type MediaType = 'image' | 'document' | 'video' | 'audio';

interface Media {
	type: MediaType;
	link: string;
	caption?: string;
	filename?: string;
}

interface Template {
	name: string;
	language: string;
	header?: { type: 'text' | 'image' | 'document' | 'video'; value: string };
	/** In order. A value has a name only when the template's values are named. */
	bodyValues: Array<{ name?: string; value: string }>;
	/** The position counts from 1, over all the template's buttons. */
	urlButton?: { position: number; value: string };
}

/** A field's value as text. An expression can also give a number, or nothing. */
export function asText(value: unknown): string {
	return value === null || value === undefined ? '' : String(value);
}

/**
 * A phone number as Haiya can read it. Haiya ignores spaces, dashes, brackets and dots, so they can
 * stay, but a decimal point must not: "254700000000.0" from a spreadsheet would become the number
 * of somebody else, 2547000000000.
 */
function phoneFrom(value: unknown): string {
	// Without what comes after the last digit, so that "254700000000.0." is judged like the same
	// text without its last dot.
	const text = asText(value)
		.trim()
		.replace(/[\s().-]+$/, '');
	if (!text) throw new Error('This item has no phone number to send to.');

	if (text.includes('*')) {
		throw new Error(
			"This phone number is masked. Set 'Send To' to 'Customer ID' and use the event's personId.",
		);
	}
	const wrong = new Error(
		"This is not a phone number: check the 'To' field. Use the full number with the country code, for example 254700000000.",
	);
	if (typeof value === 'number' && !(Number.isSafeInteger(value) && value > 0)) throw wrong;

	const bare = text.replace(/[\s()-]/g, '').replace(/^[+.]*(00)?\.*/, '');
	if (!/^[\d.]*\.\d+$/.test(bare)) return text; // No dot to judge. Haiya checks the rest.
	const groups = bare.split(/\.+/);
	const last = groups[groups.length - 1];
	const oneDot = groups.length === 2;
	// Ten digits are a full number, so a dot after them is a decimal point.
	const grouped =
		groups.slice(0, -1).every(({ length }) => length < 10) && last.length >= (oneDot ? 3 : 2);
	const zeroDecimals = oneDot && /^0+$/.test(last);
	// Both: a short number with decimals, or a longer one that ends in 000. Neither: a fraction.
	if (grouped === zeroDecimals) throw wrong;
	return grouped ? text : text.slice(0, text.lastIndexOf('.'));
}

export function recipientFrom(kind: 'phone' | 'customer', value: unknown): Recipient {
	if (kind === 'phone') return { to: phoneFrom(value) };
	const recipient = asText(value).trim();
	if (recipient) return { recipient };
	throw new Error(
		'This item has no customer ID. A lead added by hand has none until the customer writes to you.',
	);
}

/**
 * The Idempotency-Key header, empty for none. A header holds only ASCII safely, so a key in another
 * script is percent-encoded: different keys stay different, and a key always gives the same header.
 */
export function idempotencyKeyFrom(value: unknown): string {
	const typed = asText(value).trim();
	if (/\p{Surrogate}/u.test(typed)) {
		throw new Error("The 'Idempotency Key' has a broken character. Use letters and digits.");
	}
	const key = /^[\x20-\x7e]*$/.test(typed) ? typed : encodeURIComponent(typed);
	if (key.length > KEY_MAX) {
		throw new Error(
			`The 'Idempotency Key' is too long. It can have ${KEY_MAX} characters, and a letter outside plain English counts as 6 or more.`,
		);
	}
	return key;
}

/** Reads the Template field: `name|language`. A language never has a `|`, a name may. */
export function templateFrom(value: unknown): { name: string; language: string } {
	const text = asText(value);
	const split = text.lastIndexOf('|');
	const name = text.slice(0, Math.max(split, 0)).trim();
	const language = text.slice(split + 1).trim();
	if (name && language) return { name, language };
	throw new Error("Write the 'Template' as name|language, for example order_update|en.");
}

function message(recipient: Recipient, type: string, content: IDataObject): IDataObject {
	return {
		messaging_product: 'whatsapp',
		recipient_type: 'individual',
		...recipient,
		type,
		[type]: content,
	};
}

export function textBody(r: Recipient, text: string, previewUrl: boolean): IDataObject {
	return message(r, 'text', { body: text, preview_url: previewUrl });
}

export function mediaBody(r: Recipient, m: Media): IDataObject {
	const content: IDataObject = { link: m.link };
	if (m.caption && m.type !== 'audio') content.caption = m.caption;
	if (m.filename && m.type === 'document') content.filename = m.filename;
	return message(r, m.type, content);
}

export function templateBody(r: Recipient, t: Template): IDataObject {
	const components: IDataObject[] = [];
	if (t.header) {
		const { type, value } = t.header;
		const content = type === 'text' ? value : { link: value };
		components.push({ type: 'header', parameters: [{ type, [type]: content }] });
	}
	if (t.bodyValues.length > 0) {
		components.push({
			type: 'body',
			parameters: t.bodyValues.map(({ name, value }) => ({
				type: 'text',
				...(name ? { parameter_name: name } : {}),
				text: value,
			})),
		});
	}
	if (t.urlButton) {
		const { position, value } = t.urlButton;
		if (!Number.isInteger(position) || position < 1 || position > 10) {
			throw new Error("The 'Position' of the 'URL Button' must be a whole number from 1 to 10.");
		}
		components.push({
			type: 'button',
			sub_type: 'url',
			index: String(position - 1),
			parameters: [{ type: 'text', text: value }],
		});
	}
	return message(r, 'template', {
		name: t.name,
		language: { code: t.language },
		...(components.length > 0 ? { components } : {}),
	});
}
