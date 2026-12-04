import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INode,
	INodeListSearchResult,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { GRAPH_VERSION, haiyaRequest, notHaiyaError } from './client';
import { asText } from './messages';

/** The most templates Haiya gives at once. */
const PAGE_SIZE = 100;

type Context = IExecuteFunctions | ILoadOptionsFunctions;

/** A WhatsApp number as GET /connect/v1/me lists it. */
export interface WhatsAppNumber {
	phoneNumberId: string;
	/** Its WhatsApp account. Empty until the number is connected. */
	wabaId: string | null;
	displayPhoneNumber: string;
	name: string;
	active: boolean;
}

interface TemplatePage {
	templates: Array<IDataObject & { name: string; language: string }>;
	/** Where the next page starts, when there is one. */
	after?: string;
}

export async function readNumbers(this: Context): Promise<WhatsAppNumber[]> {
	const { data } = await haiyaRequest.call(this, 'GET', '/connect/v1/me');
	const list = (data as { attributes?: { numbers?: WhatsAppNumber[] } } | undefined)?.attributes
		?.numbers;
	if (!Array.isArray(list)) throw notHaiyaError(this.getNode());
	return list;
}

/** The phone number ID in From Number. */
export function phoneNumberIdFrom(node: INode, value: unknown): string {
	const id = asText(value).trim();
	if (id) return id;
	throw new NodeOperationError(node, "Choose a number in 'From Number' first.", {
		description:
			'An expression there must give a phone number ID. If it needs data from earlier nodes, run those first.',
	});
}

/** One page of the approved templates on a number's WhatsApp account. */
async function templatePage(
	this: Context,
	wabaId: string,
	qs: { limit: number; name?: string; after?: string },
): Promise<TemplatePage> {
	const path = `/whatsapp/${GRAPH_VERSION}/${encodeURIComponent(wabaId)}/message_templates`;
	const { data, paging } = await haiyaRequest.call(this, 'GET', path, {
		qs: { status: 'APPROVED', ...qs },
	});
	if (!Array.isArray(data)) throw notHaiyaError(this.getNode());
	return {
		templates: data as TemplatePage['templates'],
		after: (paging as { cursors?: { after?: string } } | undefined)?.cursors?.after,
	};
}

/** The WhatsApp account of one of the workspace's numbers. */
export function wabaIdOf(node: INode, numbers: WhatsAppNumber[], phoneNumberId: string): string {
	const number = numbers.find((n) => n.phoneNumberId === phoneNumberId);
	if (!number) {
		throw new NodeOperationError(
			node,
			`Your Haiya workspace has no WhatsApp number with the ID ${phoneNumberId}.`,
			{ description: "Choose the number from the list in 'From Number'." },
		);
	}
	if (!number.wabaId) {
		throw new NodeOperationError(node, "This number isn't connected to WhatsApp yet.");
	}
	return number.wabaId;
}

/** The approved templates on a WhatsApp account, at most `limit` of them. */
export async function approvedTemplates(
	this: Context,
	wabaId: string,
	limit: number,
): Promise<IDataObject[]> {
	const found: IDataObject[] = [];
	let after: string | undefined;
	do {
		const page = await templatePage.call(this, wabaId, {
			limit: Math.min(PAGE_SIZE, limit - found.length),
			after,
		});
		found.push(...page.templates);
		after = page.after;
	} while (after && found.length < limit);
	return found;
}

/** The list in From Number: the active numbers, by name or phone. */
export async function searchNumbers(
	this: ILoadOptionsFunctions,
	filter?: string,
): Promise<INodeListSearchResult> {
	const comparable = (text: string) => text.toLowerCase().replace(/\s/g, '');
	const wanted = comparable(filter ?? '');
	return {
		results: (await readNumbers.call(this))
			.filter(({ active }) => active)
			.map(({ name, displayPhoneNumber, phoneNumberId }) => ({
				name: name ? `${name} (${displayPhoneNumber})` : displayPhoneNumber,
				value: phoneNumberId,
			}))
			.filter(({ name }) => comparable(name).includes(wanted)),
	};
}

/** The list in Template: what the number in From Number can send, by name. */
export async function searchTemplates(
	this: ILoadOptionsFunctions,
	filter?: string,
	paginationToken?: string,
): Promise<INodeListSearchResult> {
	let fromNumber: unknown;
	try {
		fromNumber = this.getNodeParameter('fromNumber', '', { extractValue: true });
	} catch {
		// An expression on data that the editor does not have yet. The same as no number.
	}
	const phoneNumberId = phoneNumberIdFrom(this.getNode(), fromNumber);
	const wabaId = wabaIdOf(this.getNode(), await readNumbers.call(this), phoneNumberId);
	const { templates, after } = await templatePage.call(this, wabaId, {
		limit: PAGE_SIZE,
		name: filter?.trim() || undefined,
		after: paginationToken,
	});
	return {
		results: templates.map(({ name, language }) => ({
			name: `${name} (${language})`,
			value: `${name}|${language}`,
		})),
		paginationToken: after,
	};
}
