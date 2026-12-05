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

import { haiyaRequest, haiyaResponse, isNotFound, notHaiyaError } from './shared/client';
import { signatureMatches } from './shared/signature';

const SUBSCRIPTIONS = '/connect/v1/subscriptions';
const SUBSCRIPTION_TYPE = 'business-event-subscriptions';
const NAME_MAX = 60;
const TEST_SUFFIX = ' (test)';

/**
 * The workflow's subscriptions in Haiya, by webhook URL. A live workflow and a test run have
 * different URLs, so a test never touches the live subscription.
 */
type Subscriptions = Record<string, { id: string; signingKey: string } | undefined>;

/** A subscription as Haiya answers it. */
interface SubscriptionAttributes {
	url: string;
	events: string[];
	active: boolean;
	/** `breaker` when Haiya switched it off after a week of failed deliveries. */
	disabledReason?: string | null;
	/** The last four characters of the key Haiya signs with now. */
	signingKeyHint?: string;
}

function attributesOf(answer: IDataObject): SubscriptionAttributes | undefined {
	const data = answer.data as { type?: string; attributes?: SubscriptionAttributes } | undefined;
	const attributes = data?.type === SUBSCRIPTION_TYPE ? data.attributes : undefined;
	return Array.isArray(attributes?.events) ? attributes : undefined;
}

function storedSubscriptions(context: IHookFunctions | IWebhookFunctions): Subscriptions {
	return (context.getWorkflowStaticData('node').subscriptions ?? {}) as Subscriptions;
}

/** Replaces the whole map: n8n saves static data only when one of its own members is set. */
function storeSubscriptions(context: IHookFunctions, subscriptions: Subscriptions): void {
	context.getWorkflowStaticData('node').subscriptions = subscriptions as IDataObject;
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
				let answer: IDataObject;
				try {
					answer = await haiyaRequest.call(this, 'GET', `${SUBSCRIPTIONS}/${stored.id}`);
				} catch (error) {
					if (isNotFound(error)) return false;
					throw new NodeApiError(this.getNode(), error as JsonObject);
				}
				const attributes = attributesOf(answer);
				if (!attributes) throw notHaiyaError(this.getNode());
				// Creating again switches a subscription back on. That mends one Haiya switched off
				// after failed deliveries, but n8n also asks this each time it starts, and a restart
				// must not undo the owner's choice to switch it off in Haiya.
				if (!attributes.active) return attributes.disabledReason !== 'breaker';
				// With another key in use, every delivery would be refused. Older servers send no hint.
				const { signingKeyHint } = attributes;
				if (signingKeyHint && signingKeyHint !== stored.signingKey.slice(-4)) return false;
				return (
					attributes.url === url &&
					sameEvents(attributes.events, this.getNodeParameter('events') as string[])
				);
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default') as string;
				// Haiya sends events only to https. Behind a tunnel or proxy, n8n builds this address
				// from N8N_WEBHOOK_URL, and test runs don't fall back to the older WEBHOOK_URL.
				if (!url.startsWith('https://')) {
					throw new NodeOperationError(
						this.getNode(),
						`Haiya sends events only to a public https address, and n8n's address for this workflow is ${url}. Set N8N_WEBHOOK_URL to your n8n's public https address and restart n8n.`,
					);
				}
				// A test run in the editor has its own destination next to the live one.
				const suffix = this.getActivationMode() === 'manual' ? TEST_SUFFIX : '';
				// Counted in characters, as Haiya does, so an emoji is never cut in half.
				const start = [...`n8n: ${this.getWorkflow().name ?? ''}`]
					.slice(0, NAME_MAX - suffix.length)
					.join('')
					.trim();
				const name = `${start}${suffix}`;
				const { data, meta } = await haiyaRequest.call(this, 'POST', SUBSCRIPTIONS, {
					body: {
						data: {
							type: SUBSCRIPTION_TYPE,
							attributes: { name, url, events: this.getNodeParameter('events') as string[] },
						},
					},
				});
				const id = (data as IDataObject | undefined)?.id as string | undefined;
				const signingKey = (meta as IDataObject | undefined)?.signingKey as string | undefined;
				if (!id || !signingKey) {
					throw new NodeOperationError(
						this.getNode(),
						"Haiya answered without a signing key. Try again, and check the 'Base URL' in your Haiya credential.",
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
					const path = `${SUBSCRIPTIONS}/${stored.id}`;
					const { statusCode } = await haiyaResponse.call(this, 'DELETE', path);
					if (statusCode !== 204) throw notHaiyaError(this.getNode());
				} catch (error) {
					if (!isNotFound(error)) throw new NodeApiError(this.getNode(), error as JsonObject);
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
