import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { haiyaRequest } from './shared/client';
import { signatureMatches } from './shared/signature';

const SUBSCRIPTIONS = '/connect/v1/subscriptions';
const NAME_MAX = 60;

/**
 * The workflow's subscriptions in Haiya, by webhook URL. A live workflow and a test run have
 * different URLs, so a test never touches the live subscription.
 */
type Subscriptions = Record<string, { id: string; signingKey: string } | undefined>;

function storedSubscriptions(context: IHookFunctions | IWebhookFunctions): Subscriptions {
	return (context.getWorkflowStaticData('node').subscriptions ?? {}) as Subscriptions;
}

/** Replaces the whole map: n8n saves static data only when one of its own members is set. */
function storeSubscriptions(context: IHookFunctions, subscriptions: Subscriptions): void {
	context.getWorkflowStaticData('node').subscriptions = subscriptions as IDataObject;
}

function isGone(error: unknown): boolean {
	return error instanceof NodeApiError && error.httpCode === '404';
}

function sameEvents(a: string[], b: string[]): boolean {
	return a.length === b.length && a.every((event) => b.includes(event));
}

export class HaiyaTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Haiya Trigger',
		name: 'haiyaTrigger',
		icon: { light: 'file:../../icons/haiya.svg', dark: 'file:../../icons/haiya.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts the workflow when something happens in Haiya',
		defaults: { name: 'Haiya Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'haiyaApi', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: [],
				description: 'The events that start this workflow',
				options: [
					{ name: 'Form Completed', value: 'form.completed' },
					{ name: 'Lead Created', value: 'lead.created' },
					{ name: 'Lead Owner Assigned', value: 'lead.owner_assigned' },
					{ name: 'Lead Stage Changed', value: 'lead.stage_changed' },
					{ name: 'Order Placed', value: 'order.placed' },
					{ name: 'Payment Received', value: 'payment.received' },
					{ name: 'Request Opened', value: 'request.opened' },
					{ name: 'Request Status Changed', value: 'request.status_changed' },
				],
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default') as string;
				const stored = storedSubscriptions(this)[url];
				// Without the key no delivery could be checked. Creating again gives a new one.
				if (!stored?.id || !stored.signingKey) return false;
				try {
					const { data } = await haiyaRequest.call(this, 'GET', `${SUBSCRIPTIONS}/${stored.id}`);
					const { attributes } = data as {
						attributes: { url: string; events: string[]; active: boolean };
					};
					return (
						attributes.active &&
						attributes.url === url &&
						sameEvents(attributes.events, this.getNodeParameter('events') as string[])
					);
				} catch (error) {
					if (isGone(error)) return false;
					throw new NodeApiError(this.getNode(), error as JsonObject);
				}
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default') as string;
				// Counted in characters, as Haiya does, so an emoji is never cut in half.
				const name = [...`n8n: ${this.getWorkflow().name ?? ''}`]
					.slice(0, NAME_MAX)
					.join('')
					.trim();
				const { data, meta } = await haiyaRequest.call(this, 'POST', SUBSCRIPTIONS, {
					body: {
						data: {
							type: 'business-event-subscriptions',
							attributes: { name, url, events: this.getNodeParameter('events') as string[] },
						},
					},
				});
				const id = (data as IDataObject | undefined)?.id as string | undefined;
				const signingKey = (meta as IDataObject | undefined)?.signingKey as string | undefined;
				if (!id || !signingKey) {
					throw new NodeOperationError(
						this.getNode(),
						'Haiya answered without a signing key. Try again, and check the base URL in your Haiya credential.',
					);
				}
				storeSubscriptions(this, { ...storedSubscriptions(this), [url]: { id, signingKey } });
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default') as string;
				const { [url]: stored, ...others } = storedSubscriptions(this);
				if (!stored) return true;
				try {
					await haiyaRequest.call(this, 'DELETE', `${SUBSCRIPTIONS}/${stored.id}`);
				} catch (error) {
					if (!isGone(error)) throw new NodeApiError(this.getNode(), error as JsonObject);
				}
				storeSubscriptions(this, others);
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const header = this.getHeaderData()['x-haiya-signature-256'] as string | undefined;
		const { rawBody } = this.getRequestObject();
		// Any key this node holds will do: during a test n8n gives the live URL here, not the test one.
		const signed =
			Buffer.isBuffer(rawBody) &&
			Object.values(storedSubscriptions(this)).some((stored) =>
				signatureMatches(rawBody, header, stored?.signingKey ?? ''),
			);
		if (!signed) {
			this.getResponseObject().status(401).send('The signature is missing or wrong').end();
			return { noWebhookResponse: true };
		}
		return { workflowData: [[{ json: this.getBodyData() }]] };
	}
}
