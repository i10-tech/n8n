# i10 for n8n

The [i10](https://i10.tech) node for [n8n](https://n8n.io). Send emails, manage contacts, segments and broadcasts, set up domains, and start workflows when something happens in i10.

> i10 does not receive email yet. The **Inbox** and **Receiving Email** operations exist, and stay empty until it does.

## Installation

1. In n8n, open **Settings → Community Nodes** and select **Install**.
2. Enter `n8n-nodes-i10`.

It works with n8n 2.7 and newer.

## Credentials

Create an API key in the [i10 Console](https://dash.i10.tech) and add it in n8n as an **I10 API** credential. A key that can only send emails works for sending, but n8n's connection test needs full access.

The **i10 Trigger** has its own setup, described in [i10 Trigger](#i10-trigger).

## Human in the Loop

**Email → Send and Wait for Response** sends an email and pauses the workflow until the recipient answers, with approval buttons or a short form for a free-text reply. Set **Limit Wait Time** to stop waiting after a while.

You'll also find it in the nodes panel under **Human in the Loop → i10**.

## i10 Trigger

The **i10 Trigger** starts a workflow when i10 sends an event, such as an email being delivered or bounced, or a contact changing. It verifies each request's signature before starting the workflow.

Set **Webhook Setup** to one of these:

- **Automatic** (the default): choose an **I10 API** credential. n8n creates the webhook in i10 when you activate the workflow, and deletes it when you deactivate it.
- **Manual**: add the trigger's webhook URL in the i10 Console yourself. Then copy the webhook's signing secret, which starts with `whsec_`, into an **I10 Webhook Signing Secret** credential.

i10 shows a signing secret only when you create a webhook or rotate its secret. After you rotate the secret of a webhook that n8n created, deactivate the workflow and activate it again within 24 hours, so that it gets a new one.

To switch a trigger from Automatic to Manual, deactivate the workflow first, so n8n deletes the webhook it created.

## Attachments

Attach files from a previous node or from a URL. With a URL, n8n downloads the file and sends its content with the email. An email can be up to 40 MB, attachments included.

## Moving from Resend

The operations and their settings are the same, so your workflows can move as they are:

1. Install `n8n-nodes-i10` and add an **I10 API** credential.
2. Download each workflow (**⋯ → Download**) and replace these names in the file:

   | Find | Replace with |
   | --- | --- |
   | `n8n-nodes-resend.resendTrigger` | `n8n-nodes-i10.i10Trigger` |
   | `n8n-nodes-resend.resend` | `n8n-nodes-i10.i10` |

3. Import the file, open each i10 node and select your **I10 API** credential.
4. Deactivate the old workflow and activate the new one. A trigger with manual setup needs a webhook in i10 and its new signing secret.

These do not exist in i10: signing in with OAuth2 and the **Disconnect** operation, **Domain → Enable Forge** and the Forge scope, the **Region** of a domain, the **Filter** of a segment, and **Segment → Get Metrics**.

### Older workflows

Nodes saved by version 2 or older of `n8n-nodes-resend` show a notice that links here.

| Change | What to do |
| --- | --- |
| **Workflow** resource renamed to **Automation** | Select **Automation**, pick the operation again, re-enter the ID in **Automation ID**. **List Run Steps** and **Get Run Step** are gone; use **Get Run**. |
| **Tracking Domain** operations removed | Use the **Tracking Subdomain** option on **Domain → Create / Update**. |
| List operations (such as **Contact → List**) run once per execution, not once per input item | If you need one result set per input item, put the node in a **Loop Over Items**. Lists that take an ID (such as **Segment → List Contacts**) still run per item. |
| **Automation → List Runs** returns up to 50 runs | Turn on **Return All** to get every run. |

## Examples

[examples](examples) has workflows that you can import.

## Development

Requires Node.js 24 or newer and [pnpm](https://pnpm.io/).

```bash
pnpm install
pnpm build
pnpm lint && pnpm lint:n8n
pnpm test
```

- `pnpm scan` runs n8n's community package scanner, which has to pass for n8n to verify the node.
- `pnpm test:e2e` runs the built package in a real n8n, in Docker, against a small local server that plays the i10 API. It never contacts i10.
- `e2e/openapi.json` is a copy of the [description of the i10 API](https://docs.i10.tech/api-reference/openapi.json). Every test compares the node's requests with it.

To release, change the version in `package.json`. When that reaches `main`, CI tests it and publishes it to npm with provenance.

## License

[MIT](LICENSE.md). Based on Resend's node for n8n.
