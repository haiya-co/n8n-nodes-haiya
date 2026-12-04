import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	ILoadOptionsFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

/** The version in Haiya's /whatsapp paths. */
export const GRAPH_VERSION = 'v27.0';

interface FullResponse {
	statusCode: number;
	body: unknown;
}

/** Haiya's two error shapes: Meta's on /whatsapp, JSON:API on /connect. */
interface Refusal {
	error?: { message?: string; error_data?: { details?: string } };
	errors?: Array<{ detail?: string }>;
}

/** Calls Haiya with the node's credential. A refusal throws a NodeApiError with Haiya's own sentence. */
export async function haiyaRequest(
	this: IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions,
	method: IHttpRequestMethods,
	path: string,
	options: { body?: IDataObject; qs?: IDataObject; headers?: IDataObject } = {},
): Promise<IDataObject> {
	const { baseUrl } = await this.getCredentials<{ baseUrl: string }>('haiyaApi');
	const mediaType = path.startsWith('/connect/') ? 'application/vnd.api+json' : 'application/json';

	let response: FullResponse;
	try {
		response = (await this.helpers.httpRequestWithAuthentication.call(this, 'haiyaApi', {
			method,
			url: `${baseUrl.trim().replace(/\/+$/, '')}${path}`,
			headers: { Accept: mediaType, 'Content-Type': mediaType, ...options.headers },
			qs: options.qs,
			body: options.body,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
		})) as FullResponse;
	} catch (error) {
		// Only the message and code: the error itself holds the request, with the API key in it.
		const { message, code } = error as { message: string; code?: string };
		throw new NodeApiError(this.getNode(), (code ? { message, code } : { message }) as JsonObject);
	}

	const { statusCode, body } = response;
	const isObject = typeof body === 'object' && body !== null;
	if (statusCode < 200 || statusCode > 299) {
		const { error, errors } = (isObject ? body : {}) as Refusal;
		const details = error?.error_data?.details ?? errors?.[0]?.detail;
		throw new NodeApiError(
			this.getNode(),
			{},
			{
				httpCode: String(statusCode),
				message: details ?? error?.message,
				description: details ? error?.message : undefined,
			},
		);
	}
	if (body && !isObject) {
		throw new NodeApiError(
			this.getNode(),
			{},
			{
				message:
					'This address did not answer like the Haiya API. Check the base URL in your Haiya credential.',
			},
		);
	}
	return isObject ? (body as IDataObject) : {};
}
