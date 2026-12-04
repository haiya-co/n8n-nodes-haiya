import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	ILoadOptionsFunctions,
	INode,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

/** The version in Haiya's /whatsapp paths. */
export const GRAPH_VERSION = 'v27.0';

/** Where plain http is safe: a server on this machine, for a self-hosted test setup. */
const HTTP_HOSTS = ['localhost', '127.0.0.1', '[::1]', 'host.docker.internal'];

type Context = IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions;

interface RequestOptions {
	body?: IDataObject;
	qs?: IDataObject;
	headers?: IDataObject;
}

/** Haiya's two error shapes: Meta's on /whatsapp, JSON:API on /connect. */
interface Refusal {
	error?: { message?: string; error_data?: { details?: string } };
	errors?: Array<{ code?: string; detail?: string }>;
}

/** For an answer that is not Haiya's, such as a web page: the base URL is probably wrong. */
export function notHaiyaError(node: INode): NodeApiError {
	const message =
		"This address did not answer like the Haiya API. Check the 'Base URL' in your Haiya credential.";
	return new NodeApiError(node, {}, { message });
}

/**
 * The credential's base URL, without a slash at the end. The credential test has the same rule, in
 * `HaiyaApi.credentials.ts`. A wrong value is never shown: it can hold a password.
 */
function baseUrlFrom(node: INode, value: unknown): string {
	const wrong = (sentence: string) =>
		new NodeOperationError(node, `The 'Base URL' in your Haiya credential ${sentence}`);
	const typed = String(value ?? '').trim();
	if (!typed) throw wrong('is empty. It is usually https://api.haiya.co.');
	if (!/^https?:\/\//i.test(typed)) {
		throw wrong('must start with https://, for example https://api.haiya.co.');
	}
	let url: URL | undefined;
	try {
		// URL would drop a line break and turn a backslash into a slash.
		url = /[\s\\]/.test(typed) ? undefined : new URL(typed);
	} catch {
		url = undefined;
	}
	if (!url) throw wrong('is not a web address. It is usually https://api.haiya.co.');
	if (url.username || url.password) {
		throw wrong('must not have a user name or password in it. Your API key is enough.');
	}
	if (/[?#]/.test(typed)) throw wrong('must not have a ? or # in it.');
	if (url.protocol === 'http:' && !HTTP_HOSTS.includes(url.hostname)) {
		throw wrong('must start with https://. With http, others on the way could read your API key.');
	}
	return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

/** Whether Haiya itself said there is no such thing. Another server's 404 does not count. */
export function isNotFound(error: unknown): boolean {
	return (
		error instanceof NodeApiError &&
		error.httpCode === '404' &&
		error.context.haiyaCode === 'not_found'
	);
}

/** Calls Haiya with the node's credential. A refusal throws a NodeApiError with Haiya's own sentence. */
export async function haiyaRequest(
	this: Context,
	method: IHttpRequestMethods,
	path: string,
	options: RequestOptions = {},
): Promise<IDataObject> {
	return (await haiyaResponse.call(this, method, path, options)).body;
}

/** `haiyaRequest`, for a caller that also needs the status. The body of a 204 is an empty object. */
export async function haiyaResponse(
	this: Context,
	method: IHttpRequestMethods,
	path: string,
	options: RequestOptions = {},
): Promise<{ statusCode: number; body: IDataObject }> {
	const credential = await this.getCredentials<{ baseUrl: string }>('haiyaApi');
	const baseUrl = baseUrlFrom(this.getNode(), credential.baseUrl);
	const mediaType = path.startsWith('/connect/') ? 'application/vnd.api+json' : 'application/json';

	let response: { statusCode: number; body: unknown };
	try {
		response = (await this.helpers.httpRequestWithAuthentication.call(this, 'haiyaApi', {
			method,
			url: `${baseUrl}${path}`,
			headers: { Accept: mediaType, 'Content-Type': mediaType, ...options.headers },
			qs: options.qs,
			body: options.body,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
		})) as typeof response;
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
		const refusal = new NodeApiError(
			this.getNode(),
			{},
			{
				httpCode: String(statusCode),
				message: details ?? error?.message,
				description: details ? error?.message : undefined,
			},
		);
		refusal.context.haiyaCode = errors?.[0]?.code;
		throw refusal;
	}
	if (statusCode === 204) return { statusCode, body: {} };
	if (!isObject) throw notHaiyaError(this.getNode());
	return { statusCode, body: body as IDataObject };
}
