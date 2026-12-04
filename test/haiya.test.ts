import type {
	IDataObject,
	IExecuteFunctions,
	IGetNodeParameterOptions,
	INodeExecutionData,
	INodeParameters,
	INodePropertyOptions,
} from 'n8n-workflow';
import { NodeApiError, NodeHelpers, NodeOperationError } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { Haiya } from '../nodes/Haiya/Haiya.node';
import type { Answer } from './fakes';
import { API_KEY, baseContext, connection, SHOP, templatePage, whatsappRefusal } from './fakes';

const MESSAGES = 'https://api.haiya.co/whatsapp/v27.0/106540352242922/messages';
const TEMPLATES = 'https://api.haiya.co/whatsapp/v27.0/102290129340398/message_templates';
const CUSTOMER_ID = '01jq8z4m6t2v9x3c5b7n8k1h0d';
const WINDOW_CLOSED =
	'Message failed to send because more than 24 hours have passed since the customer last replied to this number. Send a template instead.';
const FROM = { fromNumber: { __rl: true, mode: 'list', value: '106540352242922' } };
const TEXT = { ...FROM, operation: 'sendText', to: '254700000000', text: 'Asante!' };
const GET_MANY = { ...FROM, resource: 'template', operation: 'getAll' };

const haiya = new Haiya();

const sent = (id: string): Answer => ({
	status: 200,
	body: { messaging_product: 'whatsapp', contacts: [{ input: 'x' }], messages: [{ id }] },
});

/** The fields that the editor shows for these parameters, with defaults for the rest. */
function visible(parameters: object): INodeParameters {
	return NodeHelpers.getNodeParameters(
		haiya.description.properties,
		parameters as INodeParameters,
		true,
		false,
		{ typeVersion: 1 },
		haiya.description,
	) as INodeParameters;
}

/** A run over one item for each set of parameters. As in n8n, hidden fields are missing. */
function run(
	parameters: object | object[],
	answers: Array<Answer | Error>,
	{ continueOnFail = false } = {},
) {
	const { requests, context } = baseContext(answers);
	const items = [parameters].flat().map((values) => {
		const shown = visible(values);
		// An expression can give any type, also one that the field's own check would replace.
		for (const [name, value] of Object.entries(values)) if (name in shown) shown[name] = value;
		return shown;
	});
	const execute = async () =>
		await haiya.execute.call({
			...context,
			getInputData: () => items.map(() => ({ json: {} })),
			continueOnFail: () => continueOnFail,
			getNodeParameter: (
				name: string,
				index: number,
				fallback?: unknown,
				options?: IGetNodeParameterOptions,
			) => {
				// A dotted name is a path, as in n8n.
				const given = name
					.split('.')
					.reduce<unknown>((value, key) => (value as IDataObject | undefined)?.[key], items[index]);
				const value = given === undefined ? fallback : given;
				if (value === undefined) throw new Error(`Could not get parameter "${name}"`);
				return options?.extractValue ? (value as IDataObject).value : value;
			},
		} as unknown as IExecuteFunctions);
	return { requests, execute };
}

async function output(...args: Parameters<typeof run>) {
	const { requests, execute } = run(...args);
	const [items] = await execute();
	return { requests, items };
}

async function failure(...args: Parameters<typeof run>) {
	const { requests, execute } = run(...args);
	const error = await execute().then(
		() => undefined,
		(e: unknown) => e as NodeApiError | NodeOperationError,
	);
	if (!error) throw new Error('it did not fail');
	return { requests, error };
}

describe('sending', () => {
	it('sends a template to a customer, with its values', async () => {
		const { requests, items } = await output(
			{
				...FROM,
				sendTo: 'customer',
				to: CUSTOMER_ID,
				template: { __rl: true, mode: 'list', value: 'thank_you|en' },
				header: { header: { type: 'document', value: ' https://example.com/receipt.pdf ' } },
				bodyValues: { values: [{ value: 2400 }, { value: 'Amina', name: 'first_name' }] },
				urlButton: { button: { position: 1, value: 1042 } },
			},
			[sent('01jq900000000000000000000a')],
		);
		expect(requests).toHaveLength(1);
		expect(requests[0]).toMatchObject({ method: 'POST', url: MESSAGES });
		expect(requests[0].body).toEqual({
			messaging_product: 'whatsapp',
			recipient_type: 'individual',
			recipient: CUSTOMER_ID,
			type: 'template',
			template: {
				name: 'thank_you',
				language: { code: 'en' },
				components: [
					{
						type: 'header',
						parameters: [
							{ type: 'document', document: { link: 'https://example.com/receipt.pdf' } },
						],
					},
					{
						type: 'body',
						parameters: [
							{ type: 'text', text: '2400' },
							{ type: 'text', parameter_name: 'first_name', text: 'Amina' },
						],
					},
					{
						type: 'button',
						sub_type: 'url',
						index: '0',
						parameters: [{ type: 'text', text: '1042' }],
					},
				],
			},
		});
		expect(items).toEqual([
			{
				json: sent('01jq900000000000000000000a').body,
				pairedItem: { item: 0 },
			},
		]);
	});

	it('sends a template without values as just its name and language', async () => {
		const { requests } = await output(
			{
				...FROM,
				to: '254700000000',
				template: { __rl: true, mode: 'id', value: 'thank_you|en' },
			},
			[sent('m1')],
		);
		expect(requests[0].body).toMatchObject({
			template: { name: 'thank_you', language: { code: 'en' } },
		});
		expect(JSON.stringify(requests[0].body)).not.toContain('components');
	});

	it('sends a text, to a phone number that came as a number', async () => {
		const { requests } = await output({ ...TEXT, to: 254700000000 }, [sent('m1')]);
		expect(requests[0]).toMatchObject({ method: 'POST', url: MESSAGES });
		expect(requests[0].body).toEqual({
			messaging_product: 'whatsapp',
			recipient_type: 'individual',
			to: '254700000000',
			type: 'text',
			text: { body: 'Asante!', preview_url: false },
		});
	});

	it('asks for a link preview when it is switched on', async () => {
		const { requests } = await output({ ...TEXT, options: { linkPreview: true } }, [sent('m1')]);
		expect(requests[0].body).toMatchObject({ text: { preview_url: true } });
	});

	it('sends a document by link', async () => {
		const { requests } = await output(
			{
				...FROM,
				operation: 'sendMedia',
				to: '254700000000',
				mediaType: 'document',
				link: ' https://example.com/invoice.pdf ',
				caption: 'October',
				filename: 'invoice.pdf',
			},
			[sent('m1')],
		);
		expect(requests[0]).toMatchObject({ method: 'POST', url: MESSAGES });
		expect(requests[0].body).toMatchObject({
			type: 'document',
			document: {
				link: 'https://example.com/invoice.pdf',
				caption: 'October',
				filename: 'invoice.pdf',
			},
		});
	});

	it('sends audio, which has neither a caption nor a filename field', async () => {
		const { requests } = await output(
			{
				...FROM,
				operation: 'sendMedia',
				to: '254700000000',
				mediaType: 'audio',
				link: 'https://example.com/note.mp3',
			},
			[sent('m1')],
		);
		expect(requests[0].body).toMatchObject({
			type: 'audio',
			audio: { link: 'https://example.com/note.mp3' },
		});
	});

	it('sends Idempotency-Key only when it is filled in', async () => {
		const { requests } = await output(
			[
				{ ...TEXT, options: { idempotencyKey: ' order-1042 ' } },
				{ ...TEXT, options: { idempotencyKey: 1043 } },
				{ ...TEXT, options: { idempotencyKey: ' ' } },
				TEXT,
			],
			[sent('m1'), sent('m2'), sent('m3'), sent('m4')],
		);
		expect(requests.map(({ headers }) => headers?.['Idempotency-Key'])).toEqual([
			'order-1042',
			'1043',
			undefined,
			undefined,
		]);
		expect(Object.keys(requests[3].headers ?? {})).not.toContain('Idempotency-Key');
	});
});

describe('a value that would go wrong unseen', () => {
	it('sends a key in another script as a header can hold it', async () => {
		const { requests } = await output({ ...TEXT, options: { idempotencyKey: 'ትዕዛዝ-1' } }, [
			sent('m1'),
		]);
		expect(requests[0].headers?.['Idempotency-Key']).toBe(encodeURIComponent('ትዕዛዝ-1'));
	});

	const template = { __rl: true, mode: 'list', value: 'thank_you|en' };
	const button = (position: unknown) => ({
		...FROM,
		to: '254700000000',
		template,
		urlButton: { button: { position, value: 'orders/1042' } },
	});

	it('takes a URL button position that an expression gave as text', async () => {
		const { requests } = await output(button('2'), [sent('m1')]);
		expect(requests[0].body).toMatchObject({ template: { components: [{ index: '1' }] } });
	});

	it.each([undefined, null, '', 'second'])(
		'sends nothing when the position is %j',
		async (position) => {
			const { requests, error } = await failure(button(position), []);
			expect(error.message).toMatch(/whole number from 1 to 10/);
			expect(requests).toEqual([]);
		},
	);

	it('sends nothing to a phone number with decimals', async () => {
		const { requests, error } = await failure(
			[TEXT, { ...TEXT, to: 254700000000.5 }],
			[sent('m1')],
		);
		expect(error.message).toMatch(/^This is not a phone number/);
		expect(error.context.itemIndex).toBe(1);
		expect(requests).toHaveLength(1);
	});
});

describe('when an item fails', () => {
	const three = [TEXT, TEXT, TEXT];
	const answers = () => [
		sent('m1'),
		whatsappRefusal(131047, 'Re-engagement message', WINDOW_CLOSED),
		sent('m3'),
	];
	const paired = (items: INodeExecutionData[]) => items.map(({ pairedItem }) => pairedItem);

	it("goes on with Continue On Fail, and puts Haiya's sentence in that item", async () => {
		const { items } = await output(three, answers(), { continueOnFail: true });
		expect(paired(items)).toEqual([{ item: 0 }, { item: 1 }, { item: 2 }]);
		expect(items[1].json).toEqual({ error: WINDOW_CLOSED });
		expect(items[2].json).toMatchObject({ messages: [{ id: 'm3' }] });
	});

	it('stops without it, and names the item', async () => {
		const { requests, error } = await failure(three, answers());
		expect(error).toBeInstanceOf(NodeApiError);
		expect(error.message).toBe(WINDOW_CLOSED);
		expect(error.context.itemIndex).toBe(1);
		expect(requests).toHaveLength(2);
	});

	it('says which item has no customer ID, and sends nothing for it', async () => {
		const { requests, error } = await failure(
			[TEXT, { ...TEXT, sendTo: 'customer', to: null }],
			[sent('m1')],
		);
		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error.message).toMatch(/^This item has no customer ID\./);
		expect(error.context.itemIndex).toBe(1);
		expect(requests).toHaveLength(1);
	});

	it('names the format of a template that was typed wrong', async () => {
		const template = { __rl: true, mode: 'id', value: 'thank_you' };
		const { error } = await failure({ ...FROM, to: '254700000000', template }, []);
		expect(error.message).toMatch(/name\|language/);
	});

	it.each(['', null])('says when From Number is %j, and sends nothing', async (value) => {
		const fromNumber = { __rl: true, mode: 'id', value };
		for (const parameters of [TEXT, GET_MANY]) {
			const { requests, error } = await failure({ ...parameters, fromNumber }, []);
			expect(error.message).toBe("Choose a number in 'From Number' first.");
			expect(error.context.itemIndex).toBe(0);
			expect(requests).toEqual([]);
		}
	});

	it('keeps the API key out of what it shows', async () => {
		const offline = () => Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
		const { items } = await output(TEXT, [offline()], { continueOnFail: true });
		expect(Object.keys(items[0].json)).toEqual(['error']);
		expect(JSON.stringify(items)).not.toContain(API_KEY);
		const { error } = await failure(TEXT, [offline()]);
		expect(JSON.stringify(error)).not.toContain(API_KEY);
	});
});

describe('Template → Get Many', () => {
	const names = (from: number, count: number) =>
		Array.from({ length: count }, (_, i) => `template_${from + i}`);

	it('follows the cursor with Return All, one item for each approved template', async () => {
		const { requests, items } = await output({ ...GET_MANY, returnAll: true }, [
			connection(SHOP),
			templatePage(names(0, 100), 'MTAw'),
			templatePage(names(100, 3)),
		]);
		expect(items).toHaveLength(103);
		expect(items[102]).toEqual({
			json: { id: 'id_template_102', name: 'template_102', language: 'en', status: 'APPROVED' },
			pairedItem: { item: 0 },
		});
		expect(requests.map(({ method, url, qs }) => ({ method, url, qs }))).toEqual([
			{ method: 'GET', url: 'https://api.haiya.co/connect/v1/me', qs: undefined },
			{ method: 'GET', url: TEMPLATES, qs: { status: 'APPROVED', limit: 100 } },
			{ method: 'GET', url: TEMPLATES, qs: { status: 'APPROVED', limit: 100, after: 'MTAw' } },
		]);
	});

	it('gives five with Limit 5, and asks for no more', async () => {
		const { requests, items } = await output({ ...GET_MANY, limit: 5 }, [
			connection(SHOP),
			templatePage(names(0, 5), 'NQ'),
		]);
		expect(items).toHaveLength(5);
		expect(requests[1].qs).toEqual({ status: 'APPROVED', limit: 5 });
		expect(requests).toHaveLength(2);
	});

	it('reads more than one page for a Limit over 100', async () => {
		const { requests, items } = await output({ ...GET_MANY, limit: 120 }, [
			connection(SHOP),
			templatePage(names(0, 100), 'MTAw'),
			templatePage(names(100, 20), 'MTIw'),
		]);
		expect(items).toHaveLength(120);
		expect(requests.slice(1).map(({ qs }) => qs?.limit)).toEqual([100, 20]);
	});

	it('gives 50 at most by default', async () => {
		const { requests } = await output(GET_MANY, [connection(SHOP), templatePage([])]);
		expect(requests[1].qs).toEqual({ status: 'APPROVED', limit: 50 });
	});

	it('gives a template once for each of its languages', async () => {
		const { items } = await output(GET_MANY, [
			connection(SHOP),
			templatePage(['thank_you', 'thank_you|sw']),
		]);
		expect(items.map(({ json }) => [json.name, json.language])).toEqual([
			['thank_you', 'en'],
			['thank_you', 'sw'],
		]);
	});

	it('reads the numbers once for all items, and pairs each answer with its item', async () => {
		const other = { ...SHOP, phoneNumberId: '2', wabaId: '22' };
		const unconnected = { ...SHOP, phoneNumberId: '3', wabaId: null };
		const from = (value: string) => ({
			...GET_MANY,
			fromNumber: { __rl: true, mode: 'id', value },
		});
		const { requests, items } = await output(
			[GET_MANY, from('2'), from('3')],
			[connection(SHOP, other, unconnected), templatePage(['thank_you']), templatePage(['sale'])],
			{ continueOnFail: true },
		);
		expect(items).toMatchObject([
			{ json: { name: 'thank_you' }, pairedItem: { item: 0 } },
			{ json: { name: 'sale' }, pairedItem: { item: 1 } },
			{
				json: { error: "This number isn't connected to WhatsApp yet." },
				pairedItem: { item: 2 },
			},
		]);
		expect(requests.map(({ url }) => url)).toEqual([
			'https://api.haiya.co/connect/v1/me',
			TEMPLATES,
			'https://api.haiya.co/whatsapp/v27.0/22/message_templates',
		]);
	});

	it('reads the numbers again in the next run, and after a failure', async () => {
		const first = await output(GET_MANY, [connection(SHOP), templatePage([])]);
		const next = await output(
			[GET_MANY, GET_MANY],
			[new Error('socket hang up'), connection(SHOP), templatePage(['thank_you'])],
			{ continueOnFail: true },
		);
		expect(first.requests[0].url).toBe(next.requests[0].url);
		expect(next.items).toMatchObject([
			{ json: { error: 'socket hang up' } },
			{ json: { name: 'thank_you' } },
		]);
	});
});

describe('the node', () => {
	it('names its actions without articles, as n8n does', () => {
		const actions = haiya.description.properties
			.filter(({ name }) => name === 'operation')
			.flatMap(({ options }) => options as INodePropertyOptions[])
			.map(({ action }) => action);
		expect(actions).toEqual(['Send media', 'Send template', 'Send text', 'Get many templates']);
	});

	it('can be a tool of an AI agent', () => {
		expect(haiya.description.usableAsTool).toBe(true);
	});

	it('has its fields in order, for each operation', () => {
		const shown = (parameters: object) => Object.keys(visible(parameters));
		expect(shown({})).toEqual([
			'resource',
			'operation',
			'fromNumber',
			'sendTo',
			'to',
			'template',
			'bodyValues',
			'header',
			'urlButton',
			'options',
		]);
		expect(shown({ operation: 'sendText' }).slice(5)).toEqual(['text', 'options']);
		expect(shown({ operation: 'sendMedia' }).slice(5)).toEqual([
			'mediaType',
			'link',
			'caption',
			'options',
		]);
		expect(shown({ resource: 'template', operation: 'getAll' })).toEqual([
			'resource',
			'operation',
			'fromNumber',
			'returnAll',
			'limit',
		]);
	});
});
