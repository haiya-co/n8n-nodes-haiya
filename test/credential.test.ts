import { describe, expect, it } from 'vitest';

import { HaiyaApi } from '../credentials/HaiyaApi.credentials';
import { NOT_HAIYA } from './fakes';

describe('the credential test', () => {
	const { request, rules } = new HaiyaApi().test;

	it('asks Haiya who the key is', () => {
		expect(request).toEqual({ baseURL: '={{$credentials.baseUrl}}', url: '/connect/v1/me' });
	});

	it('refuses a 200 that holds no Haiya connection', () => {
		// n8n fails the test when the member at `key` equals `value`: here, when it is not there.
		expect(rules).toContainEqual({
			type: 'responseSuccessBody',
			properties: { key: 'data.type', value: undefined, message: NOT_HAIYA },
		});
	});
});
