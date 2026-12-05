<img src="https://raw.githubusercontent.com/haiya-co/n8n-nodes-haiya/main/icons/haiya.svg" alt="Haiya" width="80" height="80">

# n8n-nodes-haiya

This package connects [n8n](https://n8n.io/) to [Haiya](https://haiya.co/), the WhatsApp Business platform for teams: a shared inbox, a CRM, broadcasts and automations, on iPhone, Android and the web. It starts workflows when something happens in Haiya, such as a payment or a new lead, and sends WhatsApp messages from your Haiya number.

- [Install](#install)
- [Connect](#connect)
- [Haiya Trigger](#haiya-trigger)
- [Haiya node](#haiya-node)
- [Example: thank a customer for a payment](#example-thank-a-customer-for-a-payment)
- [Good to know](#good-to-know)
- [Compatibility](#compatibility)
- [Links](#links)

## Install

On a self-hosted n8n, as an owner or admin:

1. Open **Settings > Community nodes** and select **Install**.
2. Enter `n8n-nodes-haiya` as the npm package name.
3. Accept the risks of community nodes and select **Install**.

Until n8n has verified this package, n8n treats it as unverified. Recent n8n versions hide the install option for unverified packages: if you don't see **Install**, set `N8N_UNVERIFIED_PACKAGES_ENABLED=true` in n8n's environment and restart n8n.

n8n's guide: [install a community node](https://docs.n8n.io/integrations/community-nodes/installation-and-management/gui-installation).

n8n Cloud installs only community nodes that n8n has verified. This package will work there once n8n has verified it.

## Connect

You need a Haiya workspace with a connected WhatsApp number. Every Haiya plan includes the API and webhooks, and the plan must be active. A free trial counts. See [Haiya's pricing](https://haiya.co/pricing/).

Only an owner or admin of the workspace can make an API key:

1. In Haiya on the web, open **Settings > WhatsApp API > API keys** and select **New key**.
2. Name the key, for example "n8n".
3. To use the key with the Haiya Trigger, tick **Receive business events (for n8n and similar tools)**. You can't change this later. To change it, make a new key.
4. Copy the key. Haiya shows it once.
5. In n8n, make a **Haiya API** credential and paste the key. Leave the base URL as it is.

A key that receives events can't read or change your block list through Haiya's API. The nodes in this package don't use the block list. If another tool does, give it a key without events.

## Haiya Trigger

Choose one or more events. When you publish the workflow, the node adds a destination for it in Haiya. When you unpublish the workflow, the node removes it. You don't paste any webhook URL.

Haiya sends events only to a public https address. It can't reach an n8n that runs on `localhost` or a private network. If your n8n is behind a reverse proxy or a tunnel, set n8n's `N8N_WEBHOOK_URL` to its public https address. Older n8n versions call it `WEBHOOK_URL`, and test runs in the editor need the new name.

| Event | When it's sent | What `data` has |
| --- | --- | --- |
| Form Completed<br>`form.completed` | A customer completes a WhatsApp form | `formId`, `formVersion`, `answers`, `personId`, `phone` |
| Lead Created<br>`lead.created` | A lead is added, by hand or automatically | `leadId`, `title`, `pipeline`, `stage`, `ownerMemberId`, `personId`, `phone` |
| Lead Owner Assigned<br>`lead.owner_assigned` | A lead gets a new owner in your team | The same as Lead Created |
| Lead Stage Changed<br>`lead.stage_changed` | A lead moves to another stage | The same as Lead Created |
| Order Placed<br>`order.placed` | A customer's order is placed | `orderId`, `reference`, `amountMinor`, `currency`, `state`, `personId` |
| Payment Received<br>`payment.received` | A payment request is paid | `paymentId`, `amountMinor`, `currency`, `reference`, `state`, `personId`, and `orderId` or `requestId` if it was for one |
| Request Opened<br>`request.opened` | A callback, quotation, appointment or site visit is requested | `requestId`, `requestKind`, `status`, `personId`, and `leadId` if it has a lead |
| Request Status Changed<br>`request.status_changed` | A request changes, for example to `confirmed`, `rescheduled` or `completed` | The same as Request Opened |

The node gives the event as Haiya sent it:

```json
{
  "id": "01kbmb2x7r4m8v0q6t3z9c5n1h",
  "event": "lead.created",
  "occurredAt": "2026-12-04T09:15:00.000Z",
  "workspaceId": "01k9f3a7c2e8g4j6m0p5r1t9vb",
  "data": {
    "leadId": "01kbmb2x5d9f1h3k7n2q8s4w6y",
    "title": "Amina Wanjiru, corner sofa",
    "pipeline": "Sales",
    "stage": "New",
    "ownerMemberId": null,
    "personId": "01jq8z4m6t2v9x3c5b7n8k1h0d",
    "phone": "+254*****0000"
  }
}
```

- **Phone numbers are masked.** You see the country code and the last four digits. This keeps your customers' numbers out of workflows and their logs. Payment, order and request events have no phone number.
- **`personId` is the customer's ID in Haiya.** Use it to send the customer a message without the phone number. A lead added by hand, or captured from a form or an ad, can have no customer yet: `personId` is then `null`. In a form event it can be missing. Check for it before you send.
- **`amountMinor` is the amount times 100.** KES 4,500 is `450000`.
- **Events never carry the text of a chat message.** There is no event for a new message.
- **Signatures are checked for you.** Haiya signs each event. The node refuses one with a missing or wrong signature, and the workflow doesn't start.

To try a published workflow, open **Settings > Integrations > Webhooks & events** in Haiya. Find the destination, which is named "n8n:" and then your workflow's name, and select **Send a test**. The workflow starts with sample data for the first event you chose. The sample has no customer, so it can't be used to send a message.

A test run in the n8n editor has a destination of its own, whose name ends in "(test)". Haiya's own messages call a destination a "subscription".

## Haiya node

| Operation | What it does | Fields |
| --- | --- | --- |
| Message: Send Template | Sends an approved WhatsApp template, at any time | Template, Body Values, Header, URL Button |
| Message: Send Text | Sends a text of up to 4,096 characters | Text, Link Preview (in Options) |
| Message: Send Media | Sends an image, document, video or audio file by its public https link | Media Type, Link, Caption (not for audio), File Name (documents) |
| Template: Get Many | Gets the approved templates that a number can send | Return All, Limit |

Every operation has **From Number**, your WhatsApp number in Haiya. Pick it from the list or give its phone number ID. Every message also has **Send To**, **To** and an optional **Idempotency Key**.

**Phone Number or Customer ID.** In Send To, choose how you name the customer:

- **Phone Number**: the full number with the country code, such as `254700000000`. Use this for numbers from your own systems.
- **Customer ID**: the `personId` from a Haiya Trigger event. Use this to answer an event, because its phone number is masked.

**The 24-hour rule.** WhatsApp allows text and media only within 24 hours of the customer's last message to you. After that, send a template.

**The answer.** The message's ID is in `messages[0].id`. When you send to a phone number, it's WhatsApp's ID. When you send to a customer ID, it's Haiya's own ID, because WhatsApp's ID contains the phone number.

**Template variables.** Add one Body Value for each variable, in order. If the template uses names, such as `{{first_name}}`, fill in Name too. Named variables work in the body only, not in a text header or a button's link.

If Haiya refuses a message, n8n shows Haiya's reason.

## Example: thank a customer for a payment

[`examples/payment-thank-you.json`](https://github.com/haiya-co/n8n-nodes-haiya/blob/main/examples/payment-thank-you.json) sends a WhatsApp template to each customer who pays.

1. **Haiya Trigger** starts on Payment Received.
2. **Remove Duplicates** drops an event that has come before.
3. **Filter** goes on only if the event has a `personId`.
4. **Haiya** sends the template, with Send To set to Customer ID and To set to `{{ $json.data.personId }}`.

To use it, copy the file's content and paste it onto an empty n8n canvas. Then, before you publish:

- Choose your Haiya API credential in both Haiya nodes.
- Choose your number in From Number.
- Choose your own approved template. `payment_thank_you|en` is a placeholder.
- Make Body Values match your template. The example gives two, the amount and the payment's reference, for a text like "Thank you. We have received {{1}} for {{2}}."

## Good to know

### Events can arrive twice

Haiya delivers each event at least once. If n8n doesn't answer, or answers with an error, Haiya tries again for up to 7 days, so the same event can arrive twice. Where a repeat would matter, put n8n's [Remove Duplicates](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.removeduplicates) node after the trigger. Set Operation to **Remove Items Processed in Previous Executions** and Value to Dedupe On to `{{ $json.id }}`. A repeated event has the same `id`. The same step also drops a replayed event: one that somebody recorded and sent to your workflow again.

n8n answers Haiya as soon as the event arrives. If the workflow fails after that, Haiya doesn't send the event again.

### Retries can send a message twice

n8n's Retry On Fail setting runs every item again, including those already sent. To stop a second message, set **Idempotency Key** in the Haiya node's options, with a different key for each message, such as `order-1042-ready`. For 24 hours, Haiya repeats its first answer for that key and sends nothing new. It repeats a refusal too, so use a new key to try again after you fix a problem.

### Changing the API key

Revoking a key in Haiya removes the destinations that were made with it, and their workflows stop getting events. To change the key safely:

1. Make the new key in Haiya and put it in your n8n credential.
2. Turn each workflow with a Haiya Trigger off and on: unpublish it, then publish it.
3. Revoke the old key.

### Switching a destination off in Haiya

You can switch a workflow's destination off in Haiya, under Webhooks & events.

- It stays off when n8n restarts.
- Publishing a change to the Haiya Trigger switches it on again. So does turning the workflow off and on.
- If you switch it on in Haiya and events still don't arrive, turn the workflow off and on in n8n.

Haiya itself switches a destination off when every delivery has failed for 7 days. To mend it, turn the workflow off and on.

### Limits

- A workspace can have 50 destinations made by n8n and similar tools. Each Haiya Trigger in a published workflow uses one, and a test in the editor uses one while it runs.
- An API key can make 1,200 requests a minute.

## Compatibility

Tested with n8n 3.4.4.

## Links

- [How to use Haiya with n8n](https://haiya.co/integrations/n8n/)
- [Haiya's API and webhooks](https://haiya.co/apis/)
- [n8n's community nodes documentation](https://docs.n8n.io/integrations/community-nodes/installation-and-management)
- [Report a problem](https://github.com/haiya-co/n8n-nodes-haiya/issues) on GitHub, or write to [support@haiya.co](mailto:support@haiya.co)
- [Changes in each version](https://github.com/haiya-co/n8n-nodes-haiya/blob/main/CHANGELOG.md)

## License

[MIT](https://github.com/haiya-co/n8n-nodes-haiya/blob/main/LICENSE.md)

WhatsApp and n8n are trademarks of their owners. Haiya is not affiliated with n8n.
