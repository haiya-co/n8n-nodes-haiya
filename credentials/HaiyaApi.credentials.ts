import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	Icon,
	INodeProperties,
} from 'n8n-workflow';

/** The same rule as `baseUrlFrom` in `shared/client.ts`: https, or http to this machine. */
const ALLOWED =
	/^(https:\/\/[^\s/?#@\\]+|http:\/\/(localhost|127\.0\.0\.1|\[::1\]|host\.docker\.internal)(:\d+)?)(\/[^\s?#\\]*)?$/i;

const TYPED = "String($credentials.baseUrl ?? '').trim()";

/**
 * The base URL for the credential test. n8n's declarative test can hold no code, so the rule is an
 * expression. A wrong base URL becomes an empty one: n8n then says ERR_INVALID_URL and sends no key.
 */
const TEST_BASE_URL = `={{ ${ALLOWED}.test(${TYPED}) ? ${TYPED}.replace(/\\/+$/, '') : '' }}`;

export class HaiyaApi implements ICredentialType {
	name = 'haiyaApi';

	displayName = 'Haiya API';

	icon: Icon = { light: 'file:../icons/haiya.svg', dark: 'file:../icons/haiya.dark.svg' };

	documentationUrl = 'https://haiya.co/integrations/n8n/';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'Make one in Haiya: Settings → WhatsApp API. For the Haiya Trigger, tick "Receive business events" when you make it.',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://api.haiya.co',
			required: true,
			description:
				'Leave this as it is, unless Haiya support gives you another address. It must start with https://.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: TEST_BASE_URL,
			url: '/connect/v1/me',
		},
		rules: [
			{
				type: 'responseCode',
				properties: {
					value: 401,
					message:
						'This API key is not valid or has been revoked. Check it in Haiya: Settings → WhatsApp API.',
				},
			},
			{
				type: 'responseCode',
				properties: {
					value: 403,
					message:
						'Haiya refused this key. Check that your workspace is active and that its plan includes webhooks.',
				},
			},
			{
				// Fails when the answer has no `data.type`: a web page, or another service's JSON.
				type: 'responseSuccessBody',
				properties: {
					key: 'data.type',
					value: undefined,
					message:
						"This address did not answer like the Haiya API. Check the 'Base URL' in your Haiya credential.",
				},
			},
			// n8n's type allows one kind of rule per test; n8n itself reads each rule by its kind.
		] as ICredentialTestRequest['rules'],
	};
}
