import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { GRAPH_VERSION, haiyaRequest } from './shared/client';
import type { WhatsAppNumber } from './shared/lists';
import {
	approvedTemplates,
	phoneNumberIdFrom,
	readNumbers,
	searchNumbers,
	searchTemplates,
	wabaIdOf,
} from './shared/lists';
import {
	asText,
	idempotencyKeyFrom,
	mediaBody,
	recipientFrom,
	templateBody,
	templateFrom,
	textBody,
} from './shared/messages';

/** The body of one item's message, from the fields of its operation. */
function messageBody(this: IExecuteFunctions, i: number): IDataObject {
	const text = (name: string) => asText(this.getNodeParameter(name, i, ''));
	const recipient = recipientFrom(
		this.getNodeParameter('sendTo', i) as 'phone' | 'customer',
		this.getNodeParameter('to', i, ''),
	);
	const operation = this.getNodeParameter('operation', i);

	if (operation === 'sendText') {
		const linkPreview = this.getNodeParameter('options.linkPreview', i, false) as boolean;
		return textBody(recipient, text('text'), linkPreview);
	}
	if (operation === 'sendMedia') {
		return mediaBody(recipient, {
			type: this.getNodeParameter('mediaType', i) as 'image' | 'document' | 'video' | 'audio',
			link: text('link').trim(),
			caption: text('caption'),
			filename: text('filename').trim(),
		});
	}

	const header = this.getNodeParameter('header.header', i, null) as {
		type: 'text' | 'image' | 'document' | 'video';
		value: unknown;
	} | null;
	const bodyValues = this.getNodeParameter('bodyValues.values', i, []) as Array<{
		name?: unknown;
		value: unknown;
	}>;
	const urlButton = this.getNodeParameter('urlButton.button', i, null) as {
		position: unknown;
		value: unknown;
	} | null;
	return templateBody(recipient, {
		...templateFrom(this.getNodeParameter('template', i, '', { extractValue: true })),
		header: header ? { type: header.type, value: asText(header.value).trim() } : undefined,
		bodyValues: bodyValues.map(({ name, value }) => ({
			name: asText(name).trim(),
			value: asText(value),
		})),
		urlButton: urlButton
			? { position: Number(urlButton.position), value: asText(urlButton.value).trim() }
			: undefined,
	});
}

/** What one item gives: the API's answer to its message, or the templates. */
async function runItem(
	this: IExecuteFunctions,
	i: number,
	numbers: () => Promise<WhatsAppNumber[]>,
): Promise<IDataObject[]> {
	const phoneNumberId = phoneNumberIdFrom(
		this.getNode(),
		this.getNodeParameter('fromNumber', i, '', { extractValue: true }),
	);
	if (this.getNodeParameter('resource', i) === 'template') {
		const returnAll = this.getNodeParameter('returnAll', i) as boolean;
		const limit = returnAll ? Infinity : (this.getNodeParameter('limit', i) as number);
		const wabaId = wabaIdOf(this.getNode(), await numbers(), phoneNumberId);
		return await approvedTemplates.call(this, wabaId, limit);
	}
	const path = `/whatsapp/${GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`;
	const key = idempotencyKeyFrom(this.getNodeParameter('options.idempotencyKey', i, ''));
	const answer = await haiyaRequest.call(this, 'POST', path, {
		body: messageBody.call(this, i),
		headers: key ? { 'Idempotency-Key': key } : {},
	});
	return [answer];
}

export class Haiya implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Haiya',
		name: 'haiya',
		icon: { light: 'file:../../icons/haiya.svg', dark: 'file:../../icons/haiya.dark.svg' },
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Send WhatsApp templates, text and media from your Haiya number',
		defaults: { name: 'Haiya' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'haiyaApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				default: 'message',
				options: [
					{ name: 'Message', value: 'message' },
					{ name: 'Template', value: 'template' },
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['message'] } },
				default: 'sendTemplate',
				options: [
					{
						name: 'Send Media',
						value: 'sendMedia',
						action: 'Send media',
						description:
							"Send an image, document, video or audio file by its link. Works only within 24 hours of the customer's last message. After that, send a template.",
					},
					{
						name: 'Send Template',
						value: 'sendTemplate',
						action: 'Send template',
						description: 'Send an approved WhatsApp template. Works at any time.',
					},
					{
						name: 'Send Text',
						value: 'sendText',
						action: 'Send text',
						description:
							"Send a text message. Works only within 24 hours of the customer's last message. After that, send a template.",
					},
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['template'] } },
				default: 'getAll',
				options: [
					{
						name: 'Get Many',
						value: 'getAll',
						action: 'Get many templates',
						description: 'Get the approved templates that a number can send',
					},
				],
			},
			{
				displayName: 'From Number',
				name: 'fromNumber',
				type: 'resourceLocator',
				required: true,
				default: { mode: 'list', value: '' },
				description:
					'Your WhatsApp number in Haiya. Messages are sent from it, and templates belong to its WhatsApp account.',
				modes: [
					{
						displayName: 'From List',
						name: 'list',
						type: 'list',
						placeholder: 'Choose a number…',
						typeOptions: { searchListMethod: 'searchNumbers', searchable: true },
					},
					{
						displayName: 'By ID',
						name: 'id',
						type: 'string',
						placeholder: 'e.g. 106540352242922',
						hint: 'The phone number ID, not the phone number. Haiya shows it in Settings → WhatsApp API.',
					},
				],
			},
			{
				displayName: 'Send To',
				name: 'sendTo',
				type: 'options',
				displayOptions: { show: { resource: ['message'] } },
				default: 'phone',
				description: 'How you name the customer who gets the message',
				options: [
					{ name: 'Phone Number', value: 'phone' },
					{
						name: 'Customer ID',
						value: 'customer',
						description: 'For a customer from a Haiya Trigger, where phone numbers are masked',
					},
				],
			},
			{
				displayName: 'To',
				name: 'to',
				type: 'string',
				required: true,
				displayOptions: { show: { resource: ['message'], sendTo: ['phone'] } },
				default: '',
				placeholder: 'e.g. 254700000000',
				description:
					"The customer's full phone number with the country code, such as 254700000000. Not 0700000000, and not 700000000.",
			},
			{
				displayName: 'To',
				name: 'to',
				type: 'string',
				required: true,
				displayOptions: { show: { resource: ['message'], sendTo: ['customer'] } },
				default: '',
				placeholder: 'e.g. 01jq8z4m6t2v9x3c5b7n8k1h0d',
				description:
					"The customer's ID in Haiya: personId in the data of a Haiya Trigger event. It has 26 lower-case letters and digits.",
			},
			{
				displayName: 'Template',
				name: 'template',
				type: 'resourceLocator',
				required: true,
				displayOptions: { show: { resource: ['message'], operation: ['sendTemplate'] } },
				typeOptions: { loadOptionsDependsOn: ['fromNumber.value'] },
				default: { mode: 'list', value: '' },
				description: "The template to send. The list has the number's approved templates.",
				modes: [
					{
						displayName: 'From List',
						name: 'list',
						type: 'list',
						placeholder: 'Choose a template…',
						typeOptions: { searchListMethod: 'searchTemplates', searchable: true },
					},
					{
						displayName: 'By ID',
						name: 'id',
						type: 'string',
						placeholder: 'e.g. order_update|en',
						hint: "The template's name and language, as name|language",
						validation: [
							{
								type: 'regex',
								properties: {
									regex: '.*\\S.*\\|\\s*\\S+\\s*',
									errorMessage: 'Write it as name|language, for example order_update|en',
								},
							},
						],
					},
				],
			},
			{
				displayName: 'Body Values',
				name: 'bodyValues',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true, sortable: true },
				displayOptions: { show: { resource: ['message'], operation: ['sendTemplate'] } },
				default: {},
				placeholder: 'Add Value',
				description:
					"What to fill in for the template's variables, in order: the first is for {{1}}. Leave it empty if the template's text has no variables.",
				options: [
					{
						displayName: 'Values',
						name: 'values',
						values: [
							{
								displayName: 'Value',
								name: 'value',
								type: 'string',
								default: '',
								placeholder: 'e.g. Amina',
								description: 'The text to put in the message',
							},
							{
								displayName: 'Name',
								name: 'name',
								type: 'string',
								default: '',
								placeholder: 'e.g. first_name',
								description:
									"The variable's name, if the template uses names such as {{first_name}}. Leave it empty for {{1}}, {{2}} and so on.",
							},
						],
					},
				],
			},
			{
				displayName: 'Header',
				name: 'header',
				type: 'fixedCollection',
				displayOptions: { show: { resource: ['message'], operation: ['sendTemplate'] } },
				default: {},
				placeholder: 'Add Header',
				description:
					'Only for a template whose header has a variable, an image, a document or a video',
				options: [
					{
						displayName: 'Header',
						name: 'header',
						values: [
							{
								displayName: 'Type',
								name: 'type',
								type: 'options',
								default: 'text',
								description: "The kind of header, the same as the template's",
								options: [
									{ name: 'Document', value: 'document' },
									{ name: 'Image', value: 'image' },
									{ name: 'Text', value: 'text' },
									{ name: 'Video', value: 'video' },
								],
							},
							{
								displayName: 'Value',
								name: 'value',
								type: 'string',
								default: '',
								placeholder: 'e.g. https://example.com/receipt.pdf',
								description:
									"For Text, what to fill in for the header's variable. For the others, the file's public https link.",
							},
						],
					},
				],
			},
			{
				displayName: 'URL Button',
				name: 'urlButton',
				type: 'fixedCollection',
				displayOptions: { show: { resource: ['message'], operation: ['sendTemplate'] } },
				default: {},
				placeholder: 'Add URL Button',
				description: 'Only for a template with a button whose link has a variable',
				options: [
					{
						displayName: 'Button',
						name: 'button',
						values: [
							{
								displayName: 'Position',
								name: 'position',
								type: 'number',
								typeOptions: { minValue: 1, maxValue: 10 },
								default: 1,
								description:
									"Which of the template's buttons it is. Count all the buttons, from 1 for the first.",
							},
							{
								displayName: 'Value',
								name: 'value',
								type: 'string',
								default: '',
								placeholder: 'e.g. orders/1042',
								description: "What to fill in for the link's variable, not the whole link",
							},
						],
					},
				],
			},
			{
				displayName: 'Text',
				name: 'text',
				type: 'string',
				typeOptions: { rows: 4 },
				required: true,
				displayOptions: { show: { resource: ['message'], operation: ['sendText'] } },
				default: '',
				placeholder: 'e.g. Your order is ready',
				description:
					"The message, up to 4,096 characters. Works only within 24 hours of the customer's last message. After that, send a template.",
			},
			{
				displayName: 'Media Type',
				name: 'mediaType',
				type: 'options',
				displayOptions: { show: { resource: ['message'], operation: ['sendMedia'] } },
				default: 'image',
				description: 'The kind of file to send',
				options: [
					{ name: 'Audio', value: 'audio' },
					{ name: 'Document', value: 'document' },
					{ name: 'Image', value: 'image' },
					{ name: 'Video', value: 'video' },
				],
			},
			{
				displayName: 'Link',
				name: 'link',
				type: 'string',
				required: true,
				displayOptions: { show: { resource: ['message'], operation: ['sendMedia'] } },
				default: '',
				placeholder: 'e.g. https://example.com/invoice.pdf',
				description: "The file's https link. Anyone must be able to open it without signing in.",
			},
			{
				displayName: 'Caption',
				name: 'caption',
				type: 'string',
				displayOptions: {
					show: {
						resource: ['message'],
						operation: ['sendMedia'],
						mediaType: ['document', 'image', 'video'],
					},
				},
				default: '',
				description: 'Text to show with the file',
			},
			{
				displayName: 'File Name',
				name: 'filename',
				type: 'string',
				displayOptions: {
					show: { resource: ['message'], operation: ['sendMedia'], mediaType: ['document'] },
				},
				default: '',
				placeholder: 'e.g. invoice.pdf',
				description: 'The name the customer sees for the document',
			},
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				displayOptions: { show: { resource: ['template'], operation: ['getAll'] } },
				default: false,
				description: 'Whether to return all results or only up to a given limit',
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1 },
				displayOptions: {
					show: { resource: ['template'], operation: ['getAll'], returnAll: [false] },
				},
				default: 50,
				description: 'Max number of results to return',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				displayOptions: { show: { resource: ['message'] } },
				default: {},
				placeholder: 'Add option',
				options: [
					{
						displayName: 'Idempotency Key',
						name: 'idempotencyKey',
						type: 'string',
						default: '',
						placeholder: 'e.g. order-1042-ready',
						description:
							'Stops a customer from getting the same message twice. Retry On Fail runs every item again, so without a key, customers who already have the message get it again. Use a different key for each item, such as its order number. For 24 hours Haiya repeats its first answer for a key, even a refusal, so use a new key to try again.',
					},
					{
						displayName: 'Link Preview',
						name: 'linkPreview',
						type: 'boolean',
						displayOptions: { show: { '/operation': ['sendText'] } },
						default: false,
						description: 'Whether to show a preview of the first link in the text',
					},
				],
			},
		],
	};

	methods = { listSearch: { searchNumbers, searchTemplates } };

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const output: INodeExecutionData[] = [];
		// Read once for the whole run, which has one credential. A failed read is tried again.
		let known: WhatsAppNumber[] | undefined;
		const numbers = async () => (known ??= await readNumbers.call(this));
		for (let i = 0; i < this.getInputData().length; i++) {
			try {
				for (const json of await runItem.call(this, i, numbers)) {
					output.push({ json, pairedItem: { item: i } });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					output.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				const shown =
					error instanceof NodeApiError
						? error
						: new NodeOperationError(this.getNode(), error as Error);
				shown.context.itemIndex = i;
				throw shown;
			}
		}
		return [output];
	}
}
