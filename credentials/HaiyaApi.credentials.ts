import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	Icon,
	INodeProperties,
} from 'n8n-workflow';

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
			description: 'Leave this as it is, unless Haiya support gives you another address',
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
			baseURL: '={{$credentials.baseUrl}}',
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
						'This address did not answer like the Haiya API. Check the base URL in your Haiya credential.',
				},
			},
			// n8n's type allows one kind of rule per test; n8n itself reads each rule by its kind.
		] as ICredentialTestRequest['rules'],
	};
}
