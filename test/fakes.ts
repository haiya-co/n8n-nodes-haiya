import type { IDataObject, IHttpRequestOptions, INode } from 'n8n-workflow';

export const API_KEY = 'hy_live_made_up_for_tests';

export const NODE: INode = {
	id: '1',
	name: 'Haiya Trigger',
	type: 'n8n-nodes-haiya.haiyaTrigger',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

export interface Answer {
	status: number;
	body?: unknown;
}

/**
 * n8n's `httpRequestWithAuthentication`, answering from a list. Like the real one, a refusal
 * rejects with an error that carries the request, key included, unless the caller asked for
 * the status.
 */
export function fakeHttp(answers: Array<Answer | Error>) {
	const requests: IHttpRequestOptions[] = [];
	const httpRequestWithAuthentication = async function (
		this: unknown,
		credential: string,
		options: IHttpRequestOptions,
	) {
		if (credential !== 'haiyaApi') throw new Error(`unexpected credential ${credential}`);
		requests.push(options);
		const answer = answers.shift();
		if (!answer) throw new Error(`unexpected request ${options.method} ${options.url}`);
		const config = { headers: { Authorization: `Bearer ${API_KEY}` } };
		if (answer instanceof Error) throw Object.assign(answer, { config });
		if (answer.status >= 300 && !options.ignoreHttpStatusErrors) {
			throw Object.assign(new Error(`Request failed with status code ${answer.status}`), {
				config,
				response: { status: answer.status, data: answer.body },
			});
		}
		const body = answer.body ?? '';
		return options.returnFullResponse ? { statusCode: answer.status, headers: {}, body } : body;
	};
	return { requests, httpRequestWithAuthentication };
}

/** The members every n8n context has and these nodes use. */
export function baseContext(answers: Array<Answer | Error>, baseUrl = 'https://api.haiya.co') {
	const http = fakeHttp(answers);
	return {
		requests: http.requests,
		context: {
			getNode: () => NODE,
			getCredentials: async () => ({ apiKey: API_KEY, baseUrl }),
			helpers: { httpRequestWithAuthentication: http.httpRequestWithAuthentication },
		},
	};
}

/** A JSON:API refusal, as /connect/v1 answers it. */
export function refusal(status: number, code: string, detail: string): Answer {
	return { status, body: { errors: [{ status: String(status), code, title: 'Refused', detail }] } };
}

/** A subscription, as /connect/v1 answers it. */
export function subscription(
	id: string,
	attributes: IDataObject,
	signingKey?: string,
): IDataObject {
	return {
		data: { type: 'business-event-subscriptions', id, attributes },
		...(signingKey ? { meta: { signingKey } } : {}),
	};
}

/** Haiya's 404 on /connect: a code and a title, no sentence. */
export const GONE: Answer = {
	status: 404,
	body: { errors: [{ status: '404', code: 'not_found', title: 'Not found' }] },
};

/** Answers that are not Haiya's, as a wrong base URL would give. */
export const NOT_HAIYA =
	"This address did not answer like the Haiya API. Check the 'Base URL' in your Haiya credential.";

/** GET /connect/v1/me, for a workspace with these numbers. */
export function connection(...numbers: IDataObject[]): Answer {
	return {
		status: 200,
		body: { data: { type: 'connections', id: 'key1', attributes: { keyName: 'n8n', numbers } } },
	};
}

/** A connected number, as /connect/v1/me lists it. */
export const SHOP: IDataObject = {
	phoneNumberId: '106540352242922',
	wabaId: '102290129340398',
	displayPhoneNumber: '+254700000000',
	name: 'Baobab Books',
	active: true,
};

/** One page of templates, as /whatsapp lists them. `name|language`, or a name alone for English. */
export function templatePage(names: string[], after?: string): Answer {
	return {
		status: 200,
		body: {
			data: names.map((given) => {
				const [name, language = 'en'] = given.split('|');
				return { id: `id_${given}`, name, language, status: 'APPROVED' };
			}),
			paging: { cursors: { before: 'MA', ...(after ? { after } : {}) } },
		},
	};
}

/** A refusal in Meta's shape, as /whatsapp answers it. */
export function whatsappRefusal(code: number, message: string, details: string): Answer {
	return {
		status: 400,
		body: { error: { message, type: 'OAuthException', code, error_data: { details } } },
	};
}
