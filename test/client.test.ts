import type { IHookFunctions } from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { GRAPH_VERSION, haiyaRequest } from '../nodes/Haiya/shared/client';
import type { Answer } from './fakes';
import { API_KEY, baseContext, NOT_HAIYA, refusal } from './fakes';

function setup(answers: Array<Answer | Error>, baseUrl?: string) {
	const { requests, context } = baseContext(answers, baseUrl);
	return { requests, context: context as unknown as IHookFunctions };
}

/** Every string inside a value, hidden members included: all that n8n could show, log or store. */
function allText(value: unknown, seen = new Set<unknown>()): string {
	if (typeof value !== 'object' || value === null) return String(value);
	if (seen.has(value)) return '';
	seen.add(value);
	return Reflect.ownKeys(value)
		.map((key) => `${String(key)}: ${allText(Reflect.get(value, key), seen)}`)
		.join('\n');
}

async function failure(answer: Answer | Error, path = '/connect/v1/me'): Promise<NodeApiError> {
	const { context } = setup([answer]);
	const error = await haiyaRequest.call(context, 'GET', path).then(
		() => undefined,
		(e: unknown) => e,
	);
	expect(error).toBeInstanceOf(NodeApiError);
	expect(allText(error)).not.toContain(API_KEY);
	return error as NodeApiError;
}

describe('haiyaRequest', () => {
	it.each([
		'https://api.haiya.co',
		'https://api.haiya.co/',
		'https://api.haiya.co//',
		' https://api.haiya.co ',
	])('joins the path to the base URL %j with one slash', async (baseUrl) => {
		const { requests, context } = setup([{ status: 200, body: { data: {} } }], baseUrl);
		await haiyaRequest.call(context, 'GET', '/connect/v1/me');
		expect(requests[0].url).toBe('https://api.haiya.co/connect/v1/me');
	});

	it('sends the method, body, query and headers, and returns the answer', async () => {
		const { requests, context } = setup([{ status: 200, body: { messages: [{ id: 'm1' }] } }]);
		const answer = await haiyaRequest.call(
			context,
			'POST',
			`/whatsapp/${GRAPH_VERSION}/1/messages`,
			{ body: { type: 'text' }, qs: { limit: 5 }, headers: { 'Idempotency-Key': 'order-7' } },
		);
		expect(answer).toEqual({ messages: [{ id: 'm1' }] });
		expect(requests[0]).toMatchObject({
			method: 'POST',
			url: 'https://api.haiya.co/whatsapp/v27.0/1/messages',
			body: { type: 'text' },
			qs: { limit: 5 },
			headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'order-7' },
		});
	});

	it('speaks JSON:API to /connect', async () => {
		const { requests, context } = setup([{ status: 201, body: {} }]);
		await haiyaRequest.call(context, 'POST', '/connect/v1/subscriptions', { body: { data: {} } });
		expect(requests[0].headers).toMatchObject({
			Accept: 'application/vnd.api+json',
			'Content-Type': 'application/vnd.api+json',
		});
	});

	it('returns an empty object for an answer with no body', async () => {
		const { context } = setup([{ status: 204 }]);
		expect(await haiyaRequest.call(context, 'DELETE', '/connect/v1/subscriptions/s1')).toEqual({});
	});

	it('shows the details of a /whatsapp refusal', async () => {
		const details = 'This customer has not written in the last 24 hours. Send a template.';
		const error = await failure(
			{
				status: 400,
				body: {
					error: {
						message: '(#131047) Re-engagement message',
						type: 'OAuthException',
						code: 131047,
						error_data: { messaging_product: 'whatsapp', details },
					},
				},
			},
			`/whatsapp/${GRAPH_VERSION}/1/messages`,
		);
		expect(error.message).toBe(details);
		expect(error.description).toBe('(#131047) Re-engagement message');
		expect(error.httpCode).toBe('400');
	});

	it('falls back to the message of a /whatsapp refusal without details', async () => {
		const error = await failure({
			status: 400,
			body: { error: { message: 'Not a valid number' } },
		});
		expect(error.message).toBe('Not a valid number');
	});

	it.each([
		[
			401,
			'invalid_api_key',
			'This API key is not valid or has been revoked. Check it in Haiya: Settings → WhatsApp API.',
		],
		[
			403,
			'events_not_allowed',
			"This API key can't receive business events. Make a new key in Settings → WhatsApp API and tick Receive business events.",
		],
		[
			403,
			'forbidden',
			"The connector needs a live Haiya plan that includes webhooks. This workspace's plan does not.",
		],
		[
			409,
			'duplicate',
			'A subscription made in Haiya already sends events to that URL. Remove it there, or use another URL.',
		],
		[
			409,
			'limit',
			'A workspace can have at most 50 subscriptions made by connectors. Remove one to add another.',
		],
	])('shows the sentence of a /connect refusal: %i %s', async (status, code, detail) => {
		const error = await failure(refusal(status, code, detail));
		expect(error.message).toBe(detail);
		expect(error.httpCode).toBe(String(status));
	});

	it('still says something when the refusal has no sentence', async () => {
		const error = await failure({ status: 502, body: '<html>Bad gateway</html>' });
		expect(error.httpCode).toBe('502');
		expect(error.message).toMatch(/gateway/i);
	});

	it.each([
		['a web page', '<html>A web page</html>'],
		['nothing', undefined],
	])('says when the base URL is not Haiya: it answers 200 with %s', async (_case, body) => {
		const error = await failure({ status: 200, body });
		expect(error.message).toBe(NOT_HAIYA);
	});

	it('reports a connection failure without the request it was part of', async () => {
		const refused = Object.assign(new Error('connect ECONNREFUSED 192.0.2.1:443'), {
			code: 'ECONNREFUSED',
		});
		const error = await failure(refused);
		expect(error.message).toMatch(/refused the connection/i);
	});
});
