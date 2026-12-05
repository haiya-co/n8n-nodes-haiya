import { createHmac } from 'node:crypto';
import type {
	IDataObject,
	IHookFunctions,
	IWebhookFunctions,
	WorkflowActivateMode,
} from 'n8n-workflow';
import { NodeApiError, ObservableObject } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { HaiyaTrigger } from '../nodes/Haiya/HaiyaTrigger.node';
import type { Answer } from './fakes';
import { baseContext, GONE, NOT_HAIYA, refusal, subscription } from './fakes';

const LIVE = 'https://n8n.example.com/webhook/6f1c/webhook';
const TEST = 'https://n8n.example.com/webhook-test/6f1c/webhook';
const EVENTS = ['payment.received', 'order.placed'];
const LIVE_ENTRY = { id: 'sub_live', signingKey: 'live signing key' };
const TEST_ENTRY = { id: 'sub_test', signingKey: 'test signing key' };

const OTHER_404S: Array<[string, unknown]> = [
	['a web page', '<html>Not found</html>'],
	['other JSON', { message: 'Not found' }],
	['another code', { errors: [{ status: '404', code: 'route_missing', title: 'Not found' }] }],
];

const trigger = new HaiyaTrigger();
const { checkExists, create, delete: remove } = trigger.webhookMethods.default;

interface HookSetup {
	url?: string;
	stored?: IDataObject;
	answers?: Array<Answer | Error>;
	workflowName?: string;
	events?: string[];
	activation?: WorkflowActivateMode;
	baseUrl?: string;
}

function hook({
	url = LIVE,
	stored,
	answers = [],
	workflowName = 'Thank you',
	events = EVENTS,
	activation = 'activate',
	baseUrl,
}: HookSetup) {
	const { requests, context } = baseContext(answers, baseUrl);
	// n8n saves static data only when this object notices a change.
	const staticData = ObservableObject.create(
		stored ? { subscriptions: stored } : {},
	) as IDataObject;
	return {
		requests,
		staticData,
		saved: () => staticData.__dataChanged === true,
		context: {
			...context,
			getNodeWebhookUrl: () => url,
			getActivationMode: () => activation,
			getNodeParameter: () => events,
			getWorkflow: () => ({ id: 'w1', name: workflowName, active: true }),
			getWorkflowStaticData: () => staticData,
		} as unknown as IHookFunctions,
	};
}

const live = (changes: IDataObject = {}): Answer => ({
	status: 200,
	body: subscription('sub_live', { url: LIVE, events: EVENTS, active: true, ...changes }),
});

describe('checkExists', () => {
	it('is false with nothing stored for this URL, without asking Haiya', async () => {
		const empty = hook({});
		expect(await checkExists.call(empty.context)).toBe(false);
		const onlyTest = hook({ stored: { [TEST]: TEST_ENTRY } });
		expect(await checkExists.call(onlyTest.context)).toBe(false);
		expect([...empty.requests, ...onlyTest.requests]).toEqual([]);
	});

	it('is false when the stored signing key is missing, so that a new one is made', async () => {
		const { context, requests } = hook({ stored: { [LIVE]: { id: 'sub_live' } } });
		expect(await checkExists.call(context)).toBe(false);
		expect(requests).toEqual([]);
	});

	it('is true when Haiya still has the same subscription, in any order of events', async () => {
		const { context, requests } = hook({
			stored: { [LIVE]: LIVE_ENTRY },
			answers: [live({ events: [...EVENTS].reverse() })],
		});
		expect(await checkExists.call(context)).toBe(true);
		expect(requests).toHaveLength(1);
		expect(requests[0]).toMatchObject({
			method: 'GET',
			url: 'https://api.haiya.co/connect/v1/subscriptions/sub_live',
		});
	});

	it.each([
		['gone', GONE],
		['switched off by Haiya', live({ active: false, disabledReason: 'breaker' })],
		['signed with another key by now', live({ signingKeyHint: 'f00d' })],
		['for another URL', live({ url: TEST })],
		['for fewer events', live({ events: ['payment.received'] })],
		['for more events', live({ events: [...EVENTS, 'form.completed'] })],
		['for other events', live({ events: ['payment.received', 'form.completed'] })],
	])('is false when the subscription is %s', async (_case, answer) => {
		const { context } = hook({ stored: { [LIVE]: LIVE_ENTRY }, answers: [answer] });
		expect(await checkExists.call(context)).toBe(false);
	});

	it('is true when the signing key is still the stored one', async () => {
		const { context } = hook({
			stored: { [LIVE]: LIVE_ENTRY },
			answers: [live({ signingKeyHint: LIVE_ENTRY.signingKey.slice(-4) })],
		});
		expect(await checkExists.call(context)).toBe(true);
	});

	it.each([null, undefined])(
		'is true when the owner switched it off in Haiya (disabledReason %s)',
		async (disabledReason) => {
			const { context, requests } = hook({
				stored: { [LIVE]: LIVE_ENTRY },
				answers: [live({ active: false, disabledReason })],
			});
			expect(await checkExists.call(context)).toBe(true);
			expect(requests).toHaveLength(1);
		},
	);

	it.each([
		['nothing', undefined],
		['an empty object', {}],
		['other JSON', { data: { id: '7' }, ok: true }],
		['JSON without the events', subscription('sub_live', { url: LIVE, active: true })],
	])('says the base URL is wrong when the answer is %s', async (_case, body) => {
		const { context } = hook({ stored: { [LIVE]: LIVE_ENTRY }, answers: [{ status: 200, body }] });
		await expect(checkExists.call(context)).rejects.toThrow(NOT_HAIYA);
	});

	it.each(OTHER_404S)("throws on a 404 that is not Haiya's: %s", async (_case, body) => {
		const { context } = hook({ stored: { [LIVE]: LIVE_ENTRY }, answers: [{ status: 404, body }] });
		await expect(checkExists.call(context)).rejects.toBeInstanceOf(NodeApiError);
	});

	it('throws when the key is refused', async () => {
		const { context } = hook({
			stored: { [LIVE]: LIVE_ENTRY },
			answers: [refusal(401, 'invalid_api_key', 'This API key is not valid or has been revoked.')],
		});
		await expect(checkExists.call(context)).rejects.toThrow('not valid or has been revoked');
	});
});

describe('create', () => {
	it.each([201, 200])('subscribes and keeps the id and signing key (%i)', async (status) => {
		const { context, requests, staticData, saved } = hook({
			answers: [
				{ status, body: subscription('sub_live', { active: true }, LIVE_ENTRY.signingKey) },
			],
		});
		expect(await create.call(context)).toBe(true);
		expect(requests).toHaveLength(1);
		expect(requests[0]).toMatchObject({
			method: 'POST',
			url: 'https://api.haiya.co/connect/v1/subscriptions',
			body: {
				data: {
					type: 'business-event-subscriptions',
					attributes: { name: 'n8n: Thank you', url: LIVE, events: EVENTS },
				},
			},
		});
		expect(staticData.subscriptions).toEqual({ [LIVE]: LIVE_ENTRY });
		expect(saved()).toBe(true);
	});

	it.each([
		['a test run on localhost', 'http://localhost:5678/webhook-test/abc/webhook'],
		['a live workflow without https', 'http://n8n.example.com/webhook/abc/webhook'],
	])('names N8N_WEBHOOK_URL, without asking Haiya, for %s', async (_case, url) => {
		const { context, requests, staticData } = hook({ url });
		await expect(create.call(context)).rejects.toThrow(/N8N_WEBHOOK_URL/);
		expect(requests).toEqual([]);
		expect(staticData.subscriptions).toBeUndefined();
	});

	it('keeps the live entry when a test subscribes', async () => {
		const { context, staticData } = hook({
			url: TEST,
			stored: { [LIVE]: LIVE_ENTRY },
			answers: [{ status: 201, body: subscription('sub_test', {}, TEST_ENTRY.signingKey) }],
		});
		await create.call(context);
		expect(staticData.subscriptions).toEqual({ [LIVE]: LIVE_ENTRY, [TEST]: TEST_ENTRY });
	});

	it.each([
		['a long name', 'Payment received '.repeat(10)],
		['an emoji at the cut', `${'x'.repeat(54)}🎉🎉`],
	])('cuts the name to 60 characters: %s', async (_case, workflowName) => {
		const { context, requests } = hook({
			workflowName,
			answers: [{ status: 201, body: subscription('s', {}, 'k') }],
		});
		await create.call(context);
		const { data } = requests[0].body as { data: { attributes: { name: string } } };
		const { name } = data.attributes;
		expect([...name].length).toBeLessThanOrEqual(60);
		expect([...name].length).toBeGreaterThanOrEqual(59);
		expect(`n8n: ${workflowName}`.startsWith(name)).toBe(true);
		expect(name).not.toMatch(/[\uD800-\uDBFF]$/); // half an emoji
	});

	it.each([
		['Thank you', 'n8n: Thank you (test)'],
		['x'.repeat(80), `n8n: ${'x'.repeat(48)} (test)`],
		['x'.repeat(48), `n8n: ${'x'.repeat(48)} (test)`],
		[`${'x'.repeat(47)}🎉🎉`, `n8n: ${'x'.repeat(47)}🎉 (test)`],
		[`${'x'.repeat(47)} more`, `n8n: ${'x'.repeat(47)} (test)`],
	])('names the destination of a test run, whatever its URL: %j', async (workflowName, name) => {
		const { context, requests } = hook({
			// N8N_ENDPOINT_WEBHOOK_TEST can give the path another name.
			url: 'https://n8n.example.com/try/6f1c/webhook',
			activation: 'manual',
			workflowName,
			answers: [{ status: 201, body: subscription('s', {}, 'k') }],
		});
		await create.call(context);
		expect(requests[0].body).toMatchObject({ data: { attributes: { name } } });
		expect([...name].length).toBeLessThanOrEqual(60);
	});

	it.each(['init', 'create', 'update', 'activate', 'leadershipChange'] as const)(
		'does not call a published workflow a test (%s)',
		async (activation) => {
			const { context, requests } = hook({
				activation,
				answers: [{ status: 201, body: subscription('s', {}, 'k') }],
			});
			await create.call(context);
			expect(requests[0].body).toMatchObject({
				data: { attributes: { name: 'n8n: Thank you' } },
			});
		},
	);

	it('says what is wrong with the base URL, and sends nothing', async () => {
		const { context, requests } = hook({
			stored: { [LIVE]: LIVE_ENTRY },
			baseUrl: 'http://api.haiya.co',
		});
		for (const method of [create, checkExists, remove]) {
			await expect(method.call(context)).rejects.toThrow('must start with https://');
		}
		expect(requests).toEqual([]);
	});

	it("shows Haiya's refusal and keeps nothing", async () => {
		const { context, staticData } = hook({
			answers: [refusal(403, 'events_not_allowed', "This API key can't receive business events.")],
		});
		await expect(create.call(context)).rejects.toThrow("can't receive business events");
		expect(staticData.subscriptions).toBeUndefined();
	});

	it('refuses an answer without a signing key', async () => {
		const { context, staticData } = hook({
			answers: [{ status: 201, body: subscription('sub_live', {}) }],
		});
		await expect(create.call(context)).rejects.toThrow('signing key');
		expect(staticData.subscriptions).toBeUndefined();
	});
});

describe('delete', () => {
	it.each([
		['204', { status: 204 }],
		['404', GONE],
	])('removes the entry on %s', async (_case, answer) => {
		const { context, requests, staticData, saved } = hook({
			stored: { [LIVE]: LIVE_ENTRY },
			answers: [answer],
		});
		expect(await remove.call(context)).toBe(true);
		expect(requests[0]).toMatchObject({
			method: 'DELETE',
			url: 'https://api.haiya.co/connect/v1/subscriptions/sub_live',
		});
		expect(staticData.subscriptions).toEqual({});
		expect(saved()).toBe(true);
	});

	it.each<[string, Answer | Error]>([
		['a server error', { status: 500, body: { errors: [{ title: 'Internal server error' }] } }],
		['no connection', new Error('socket hang up')],
		['200 with an empty object', { status: 200, body: {} }],
		['200 with nothing', { status: 200 }],
		...OTHER_404S.map(
			([name, body]) => [`a 404 with ${name}`, { status: 404, body }] as [string, Answer],
		),
	])('throws and keeps the entry on %s', async (_case, answer) => {
		const { context, staticData } = hook({ stored: { [LIVE]: LIVE_ENTRY }, answers: [answer] });
		await expect(remove.call(context)).rejects.toBeInstanceOf(NodeApiError);
		expect(staticData.subscriptions).toEqual({ [LIVE]: LIVE_ENTRY });
	});

	it('leaves the live subscription alone when a test stops', async () => {
		const { context, requests, staticData } = hook({
			url: TEST,
			stored: { [LIVE]: LIVE_ENTRY, [TEST]: TEST_ENTRY },
			answers: [{ status: 204 }],
		});
		expect(await remove.call(context)).toBe(true);
		expect(requests).toHaveLength(1);
		expect(requests[0].url).toMatch(/\/sub_test$/);
		expect(staticData.subscriptions).toEqual({ [LIVE]: LIVE_ENTRY });
	});

	it('has nothing to do when nothing is stored', async () => {
		const { context, requests } = hook({});
		expect(await remove.call(context)).toBe(true);
		expect(requests).toEqual([]);
	});
});

describe('webhook', () => {
	const EVENT = {
		id: 'evt_1',
		event: 'form.completed',
		occurredAt: '2026-12-04T09:00:00Z',
		workspaceId: 'ws_1',
		data: { formId: 'f1', answers: { drink: 'Café ☕' }, phone: '+254*****0000' },
	};
	const RAW = Buffer.from(JSON.stringify(EVENT));
	const sign = (key: string) => `sha256=${createHmac('sha256', key).update(RAW).digest('hex')}`;

	function delivery(
		header: string | undefined,
		changes: { stored?: IDataObject; rawBody?: Buffer } = {},
	) {
		const { stored, rawBody } = { stored: { [LIVE]: LIVE_ENTRY }, rawBody: RAW, ...changes };
		const response = {
			statusCode: 200,
			ended: false,
			status(code: number) {
				this.statusCode = code;
				return this;
			},
			send() {
				return this;
			},
			end() {
				this.ended = true;
				return this;
			},
		};
		const context = {
			// What n8n gives a webhook, also while a test is running.
			getNodeWebhookUrl: () => LIVE,
			getHeaderData: () => (header === undefined ? {} : { 'x-haiya-signature-256': header }),
			getRequestObject: () => ({ rawBody }),
			getResponseObject: () => response,
			getBodyData: () => EVENT,
			getWorkflowStaticData: () => (stored ? { subscriptions: stored } : {}),
		} as unknown as IWebhookFunctions;
		return { context, response };
	}

	it('starts the workflow with the event as one item', async () => {
		const { context, response } = delivery(sign(LIVE_ENTRY.signingKey));
		expect(await trigger.webhook.call(context)).toEqual({ workflowData: [[{ json: EVENT }]] });
		expect(response.ended).toBe(false);
	});

	it('accepts a delivery to the test URL, for which n8n names the live one', async () => {
		const { context } = delivery(sign(TEST_ENTRY.signingKey), { stored: { [TEST]: TEST_ENTRY } });
		expect(await trigger.webhook.call(context)).toEqual({ workflowData: [[{ json: EVENT }]] });
	});

	it.each([
		['a bad signature', delivery(sign('another key'))],
		['no signature', delivery(undefined)],
		['no stored subscription', delivery(sign(LIVE_ENTRY.signingKey), { stored: undefined })],
		[
			'a stored entry without a key',
			delivery(sign(''), { stored: { [LIVE]: { id: 'sub_live' } } }),
		],
		['no raw body', delivery(sign(LIVE_ENTRY.signingKey), { rawBody: undefined })],
	])('answers 401 and starts nothing: %s', async (_case, { context, response }) => {
		expect(await trigger.webhook.call(context)).toEqual({ noWebhookResponse: true });
		expect(response).toMatchObject({ statusCode: 401, ended: true });
	});
});

describe('description', () => {
	it('offers the eight events Haiya sends', () => {
		const events = trigger.description.properties.find((p) => p.name === 'events');
		expect(events).toMatchObject({ type: 'multiOptions', required: true });
		const values = (events?.options ?? []).map((o) => ('value' in o ? o.value : undefined));
		expect([...values].sort()).toEqual([
			'form.completed',
			'lead.created',
			'lead.owner_assigned',
			'lead.stage_changed',
			'order.placed',
			'payment.received',
			'request.opened',
			'request.status_changed',
		]);
	});
});
