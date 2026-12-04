import type { IGetNodeParameterOptions, ILoadOptionsFunctions } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { searchNumbers, searchTemplates } from '../nodes/Haiya/shared/lists';
import type { Answer } from './fakes';
import { baseContext, connection, NOT_HAIYA, refusal, SHOP, templatePage } from './fakes';

const BRANCH = {
	...SHOP,
	phoneNumberId: '106540352242933',
	wabaId: '102290129340399',
	displayPhoneNumber: '+221770000000',
	name: 'Baobab Dakar',
};
const PAUSED = { ...SHOP, phoneNumberId: '106540352242944', name: 'Old shop', active: false };
const UNCONNECTED = { ...SHOP, phoneNumberId: '01jq8z4m6t2v9x3c5b7n8k1h0e', wabaId: null };

/** The editor's context. n8n has already worked out an expression in From Number, if it could. */
function editor(answers: Answer[], fromNumber: unknown = '106540352242922', mode = 'list') {
	const { requests, context } = baseContext(answers);
	return {
		requests,
		context: {
			...context,
			getNodeParameter: (name: string, _fallback: unknown, options?: IGetNodeParameterOptions) => {
				if (name !== 'fromNumber') throw new Error(`unexpected parameter ${name}`);
				return options?.extractValue ? fromNumber : { __rl: true, mode, value: fromNumber };
			},
		} as unknown as ILoadOptionsFunctions,
	};
}

describe('searchNumbers', () => {
	it('lists the active numbers by name and phone', async () => {
		const { context, requests } = editor([connection(SHOP, PAUSED, BRANCH)]);
		expect(await searchNumbers.call(context)).toEqual({
			results: [
				{ name: 'Baobab Books (+254700000000)', value: '106540352242922' },
				{ name: 'Baobab Dakar (+221770000000)', value: '106540352242933' },
			],
		});
		expect(requests[0]).toMatchObject({
			method: 'GET',
			url: 'https://api.haiya.co/connect/v1/me',
		});
	});

	it.each(['dakar', '+221 77', ' 770000000 '])('finds a number by %j', async (filter) => {
		const { context } = editor([connection(SHOP, BRANCH)]);
		const { results } = await searchNumbers.call(context, filter);
		expect(results.map(({ value }) => value)).toEqual(['106540352242933']);
	});

	it("shows Haiya's sentence when the key is refused", async () => {
		const { context } = editor([refusal(401, 'invalid_api_key', 'This API key is not valid.')]);
		await expect(searchNumbers.call(context)).rejects.toThrow('This API key is not valid.');
	});

	it('says when the base URL is not Haiya', async () => {
		const { context } = editor([{ status: 200, body: { ok: true } }]);
		await expect(searchNumbers.call(context)).rejects.toThrow(NOT_HAIYA);
	});
});

describe('searchTemplates', () => {
	it.each(['list', 'id'])(
		"lists approved templates of the chosen number's account (%s)",
		async (mode) => {
			const { context, requests } = editor(
				[connection(SHOP, BRANCH), templatePage(['order_update', 'thank_you'])],
				'106540352242933',
				mode,
			);
			expect(await searchTemplates.call(context)).toEqual({
				results: [
					{ name: 'order_update (en)', value: 'order_update|en' },
					{ name: 'thank_you (en)', value: 'thank_you|en' },
				],
				paginationToken: undefined,
			});
			expect(requests[1].url).toBe(
				'https://api.haiya.co/whatsapp/v27.0/102290129340399/message_templates',
			);
			expect(requests[1].qs).toEqual({ status: 'APPROVED', limit: 100 });
		},
	);

	it('lists a template once for each of its languages', async () => {
		const { context } = editor([connection(SHOP), templatePage(['thank_you', 'thank_you|sw'])]);
		expect((await searchTemplates.call(context)).results).toEqual([
			{ name: 'thank_you (en)', value: 'thank_you|en' },
			{ name: 'thank_you (sw)', value: 'thank_you|sw' },
		]);
	});

	it('searches by name and goes on from the page before', async () => {
		const { context, requests } = editor([
			connection(SHOP),
			templatePage(['order_update'], 'MjAw'),
		]);
		const answer = await searchTemplates.call(context, ' order ', 'MTAw');
		expect(answer.paginationToken).toBe('MjAw');
		expect(requests[1].qs).toEqual({
			status: 'APPROVED',
			limit: 100,
			name: 'order',
			after: 'MTAw',
		});
	});

	it('takes a number ID that an expression gave as a number', async () => {
		const { context } = editor([connection(SHOP), templatePage(['thank_you'])], 106540352242922);
		expect((await searchTemplates.call(context)).results).toHaveLength(1);
	});

	it.each(['', null, undefined])('asks for the number first when it is %j', async (value) => {
		const { context, requests } = editor([]);
		Object.assign(context, { getNodeParameter: () => value });
		await expect(searchTemplates.call(context)).rejects.toThrow(
			"Choose a number in 'From Number' first.",
		);
		expect(requests).toEqual([]);
	});

	it('asks for the number when n8n cannot work out its expression yet', async () => {
		const { context } = editor([]);
		const getNodeParameter = () => {
			throw new Error("Node 'Webhook' hasn't been executed");
		};
		Object.assign(context, { getNodeParameter });
		await expect(searchTemplates.call(context)).rejects.toThrow(
			"Choose a number in 'From Number' first.",
		);
	});

	it('says when the number has no WhatsApp account yet', async () => {
		const { context } = editor(
			[connection(SHOP, UNCONNECTED)],
			UNCONNECTED.phoneNumberId as string,
		);
		await expect(searchTemplates.call(context)).rejects.toThrow(
			"This number isn't connected to WhatsApp yet.",
		);
	});

	it('says when the workspace has no such number', async () => {
		const { context } = editor([connection(SHOP)], '999');
		await expect(searchTemplates.call(context)).rejects.toThrow(
			'Your Haiya workspace has no WhatsApp number with the ID 999.',
		);
	});

	it('says when the answer is not a list of templates', async () => {
		const { context } = editor([connection(SHOP), { status: 200, body: { ok: true } }]);
		await expect(searchTemplates.call(context)).rejects.toThrow(NOT_HAIYA);
	});
});
