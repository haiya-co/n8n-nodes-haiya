import type { IDataObject } from 'n8n-workflow';

/** Who a message goes to: a phone number, or a customer's ID in Haiya. */
export type Recipient = { to: string } | { recipient: string };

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

/** Haiya reads phone numbers with or without +, spaces, dashes and brackets, so they can stay. */
export function recipientFrom(kind: 'phone' | 'customer', value: unknown): Recipient {
	const text = asText(value).trim();
	if (kind === 'customer') {
		if (text) return { recipient: text };
		throw new Error(
			'This item has no customer ID. A lead added by hand has none until the customer writes to you.',
		);
	}
	if (text) return { to: text };
	throw new Error('This item has no phone number to send to.');
}

/** Reads the Template field: `name|language`. A language never has a `|`, a name may. */
export function templateFrom(value: unknown): { name: string; language: string } {
	const text = asText(value);
	const split = text.lastIndexOf('|');
	const name = text.slice(0, Math.max(split, 0)).trim();
	const language = text.slice(split + 1).trim();
	if (name && language) return { name, language };
	throw new Error('Write the template as name|language, for example order_update|en.');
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
		components.push({
			type: 'button',
			sub_type: 'url',
			index: String(t.urlButton.position - 1),
			parameters: [{ type: 'text', text: t.urlButton.value }],
		});
	}
	return message(r, 'template', {
		name: t.name,
		language: { code: t.language },
		...(components.length > 0 ? { components } : {}),
	});
}
