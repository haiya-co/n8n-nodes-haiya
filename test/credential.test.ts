import type { IHookFunctions, INodeTypes, IWorkflowDataProxyAdditionalKeys } from 'n8n-workflow';
import { Workflow } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { HaiyaApi } from '../credentials/HaiyaApi.credentials';
import { HaiyaTrigger } from '../nodes/Haiya/HaiyaTrigger.node';
import { haiyaRequest } from '../nodes/Haiya/shared/client';
import { baseContext, NODE, NOT_HAIYA } from './fakes';

describe('the credential test', () => {
	const { request, rules } = new HaiyaApi().test;

	/** Where n8n would send the key, worked out by n8n's own expression code. */
	function testUrl(baseUrl: unknown): string {
		const workflow = new Workflow({
			nodes: [NODE],
			connections: {},
			active: false,
			nodeTypes: { getByNameAndVersion: () => new HaiyaTrigger() } as unknown as INodeTypes,
		});
		const base = workflow.expression.getSimpleParameterValue(
			NODE,
			request.baseURL as string,
			'internal',
			{ $credentials: { baseUrl } } as IWorkflowDataProxyAdditionalKeys,
		);
		return `${base}${request.url}`;
	}

	/** Where the nodes would send it, or nothing when they refuse the base URL. */
	async function nodeUrl(baseUrl: string): Promise<string | undefined> {
		const { requests, context } = baseContext([{ status: 200, body: {} }], baseUrl);
		const call = haiyaRequest.call(context as unknown as IHookFunctions, 'GET', '/connect/v1/me');
		await call.catch(() => undefined);
		return requests[0]?.url;
	}

	it.each([
		['https://api.haiya.co', 'https://api.haiya.co/connect/v1/me'],
		['  https://api.haiya.co//\n', 'https://api.haiya.co/connect/v1/me'],
		['https://api.haiya.co:8443/gateway/', 'https://api.haiya.co:8443/gateway/connect/v1/me'],
		['http://localhost:8080', 'http://localhost:8080/connect/v1/me'],
		['http://127.0.0.1', 'http://127.0.0.1/connect/v1/me'],
		['http://[::1]:8080/', 'http://[::1]:8080/connect/v1/me'],
		['http://host.docker.internal:8080', 'http://host.docker.internal:8080/connect/v1/me'],
	])('asks Haiya who the key is, at the same address as the nodes: %j', async (baseUrl, url) => {
		expect(testUrl(baseUrl)).toBe(url);
		expect(await nodeUrl(baseUrl)).toBe(url);
	});

	it.each([
		'',
		'api.haiya.co',
		'localhost:8080',
		'ftp://api.haiya.co',
		'http://api.haiya.co',
		'http://localhost.example.com',
		'http://localhost@example.com',
		'http://localhost:80@example.com',
		'http://localhost\\@example.com',
		'http://127.0.0.1.example.com/',
		'https://',
		'https://api haiya',
		'https://api.haiya.co?key=1',
		'https://api.haiya.co/#top',
		'https://amina:made-up-secret@api.haiya.co',
	])('gives the key no address to go to, as the nodes do: %j', async (baseUrl) => {
		expect(testUrl(baseUrl)).toBe('/connect/v1/me');
		expect(await nodeUrl(baseUrl)).toBeUndefined();
	});

	it('gives it none either when the base URL is missing', () => {
		expect(testUrl(undefined)).toBe('/connect/v1/me');
	});

	it('refuses a 200 that holds no Haiya connection', () => {
		// n8n fails the test when the member at `key` equals `value`: here, when it is not there.
		expect(rules).toContainEqual({
			type: 'responseSuccessBody',
			properties: { key: 'data.type', value: undefined, message: NOT_HAIYA },
		});
	});
});
