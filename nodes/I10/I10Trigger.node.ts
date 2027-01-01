import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  type ICredentialsDecrypted,
  type ICredentialTestFunctions,
  type IDataObject,
  type IHookFunctions,
  type IHttpRequestMethods,
  type INode,
  type INodeCredentialTestResult,
  type INodeType,
  type INodeTypeDescription,
  type IWebhookFunctions,
  type IWebhookResponseData,
  type JsonObject,
  NodeApiError,
  NodeConnectionTypes,
  NodeOperationError,
} from 'n8n-workflow';
import { webhookEventOptions } from './actions/webhook/events';

const WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000;

function getHeaderValue(
  headers: Record<string, unknown>,
  name: string,
): string {
  const exactMatch = headers[name];
  const titleCaseMatch =
    headers[
      name
        .split('-')
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join('-')
    ];
  const raw = exactMatch ?? titleCaseMatch;
  return ((Array.isArray(raw) ? raw[0] : raw) as string) || '';
}

function parseTimestamp(timestamp: string): number | null {
  const numeric = Number(timestamp);
  if (!Number.isFinite(numeric)) {
    return null;
  }
  return numeric > 1e12 ? numeric : numeric * 1000;
}

function isTimestampFresh(webhookTimestamp: string): boolean {
  const timestampMs = parseTimestamp(webhookTimestamp);
  return (
    !!timestampMs && Math.abs(Date.now() - timestampMs) <= WEBHOOK_TOLERANCE_MS
  );
}

/** Throws unless the delivery was signed with one of the secrets. */
function verifySignature(
  payload: string,
  webhookId: string,
  webhookTimestamp: string,
  webhookSignature: string,
  webhookSigningSecrets: string[],
  node: INode,
): void {
  if (!isTimestampFresh(webhookTimestamp)) {
    throw new NodeOperationError(
      node,
      'Webhook signature timestamp is outside the allowed tolerance',
    );
  }

  const signatures = webhookSignature
    .split(' ')
    .map((entry) => entry.split(','))
    .filter(([version, signature]) => version === 'v1' && signature)
    .map(([, signature]) => Buffer.from(signature, 'base64'));
  const signedPayload = `${webhookId}.${webhookTimestamp}.${payload}`;

  for (const secret of webhookSigningSecrets) {
    const secretBytes = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
    if (secretBytes.length === 0) {
      continue;
    }
    const expected = createHmac('sha256', secretBytes)
      .update(signedPayload)
      .digest();
    if (
      signatures.some(
        (signature) =>
          signature.length === expected.length &&
          timingSafeEqual(signature, expected),
      )
    ) {
      return;
    }
  }
  throw new NodeOperationError(node, 'Invalid webhook signature');
}

async function i10ApiRequest(
  this: IHookFunctions | IWebhookFunctions,
  method: IHttpRequestMethods,
  endpoint: string,
  body?: IDataObject,
): Promise<IDataObject> {
  return (await this.helpers.httpRequestWithAuthentication.call(
    this,
    'i10Api',
    {
      url: `https://api.i10.tech${endpoint}`,
      method,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'n8n-nodes-i10',
      },
      json: true,
      ...(body ? { body } : {}),
    },
  )) as IDataObject;
}

/** The signing secret in i10's reply about a webhook, if any. */
function readSigningSecret(response: IDataObject): string | undefined {
  const secret =
    response.signing_secret ??
    (response.data as IDataObject | undefined)?.signing_secret;
  return typeof secret === 'string' ? secret : undefined;
}

function isNotFoundError(error: unknown): boolean {
  const e = error as {
    httpCode?: string | number;
    statusCode?: string | number;
    response?: { status?: number };
  };
  const code = e?.httpCode ?? e?.statusCode ?? e?.response?.status;
  return String(code) === '404';
}

type WebhookSetup = 'automatic' | 'manual';

function getWebhookSetup(
  context: IHookFunctions | IWebhookFunctions,
): WebhookSetup {
  return context.getNodeParameter('webhookSetup', 'manual') === 'automatic'
    ? 'automatic'
    : 'manual';
}

const webhookSetupOptions = [
  {
    name: 'Automatic',
    value: 'automatic',
    description:
      'Use an i10 API key to create the webhook in i10 when the workflow is activated and delete it when it is deactivated. The signing secret is stored automatically.',
  },
  {
    name: 'Manual',
    value: 'manual',
    description:
      'Copy the webhook URL into your i10 Console yourself and add its signing secret as a credential. i10 shows the secret only when you create the webhook or rotate its secret.',
  },
];

export class I10Trigger implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'i10 Trigger',
    name: 'i10Trigger',
    icon: {
      light: 'file:i10-icon-black.svg',
      dark: 'file:i10-icon-white.svg',
    },
    group: ['trigger'],
    version: [1, 1.1],
    description:
      'Triggers workflows when i10 events occur, such as emails being sent, delivered, opened, or bounced or contacts and domains changing. Includes secure webhook signature verification.',
    subtitle:
      '={{(() => { const events = $parameter["events"] ?? []; const actionLabels = { created: "create", deleted: "delete", updated: "update", sent: "send", opened: "open", clicked: "click", bounced: "bounce", complained: "complain", delivered: "deliver", delivery_delayed: "delay", failed: "fail", received: "receive", scheduled: "schedule", suppressed: "suppress", added: "add", removed: "remove", assigned: "assign", unassigned: "unassign" }; return events.map((event) => { const parts = event.split("."); const action = parts.pop(); const resource = parts.join("."); if (!resource || !action) { return event; } const actionLabel = actionLabels[action] ?? action.replace(/_/g, " "); return actionLabel + ": " + resource; }).join(", "); })() }}',
    defaults: {
      name: 'i10 Trigger',
    },
    credentials: [
      {
        name: 'i10Api',
        required: true,
        displayOptions: {
          show: {
            webhookSetup: ['automatic'],
          },
        },
      },
      {
        name: 'i10WebhookSigningSecretApi',
        required: false,
        testedBy: 'i10WebhookSigningSecretTest',
        displayOptions: {
          show: {
            webhookSetup: ['manual'],
          },
        },
      },
    ],
    triggerPanel: {
      header:
        'With Webhook Setup set to Automatic, the webhook is created in i10 when you listen for a test event or activate the workflow. With Manual, copy the webhook URL below into your i10 Console webhook configuration.',
      executionsHelp: {
        inactive:
          'Webhooks have two modes: test and production.<br><br><b>Use test mode while you build your workflow</b>. Click the "Listen for test event" button, then paste the test URL into your i10 webhook configuration. The webhook executions will show up in the editor.<br><br><b>Use production mode to run your workflow automatically</b>. Activate the workflow, then paste the production URL into your i10 webhook configuration. These executions will show up in the executions list, but not in the editor.',
        active:
          'Webhooks have two modes: test and production.<br><br><b>Use test mode while you build your workflow</b>. Click the "Listen for test event" button, then paste the test URL into your i10 webhook configuration. The webhook executions will show up in the editor.<br><br><b>Use production mode to run your workflow automatically</b>. Since the workflow is activated, you can paste the production URL into your i10 webhook configuration. These executions will show up in the executions list, but not in the editor.',
      },
      activationHint:
        "Once you've finished building your workflow, activate it to use the production webhook URL in your i10 Console.",
    },
    inputs: [],
    outputs: [NodeConnectionTypes.Main],
    webhooks: [
      {
        name: 'default',
        httpMethod: 'POST',
        responseMode: 'onReceived',
        path: '={{$parameter["path"]}}',
        isFullPath: true,
      },
    ],
    properties: [
      {
        displayName: 'Webhook Setup',
        name: 'webhookSetup',
        type: 'options',
        noDataExpression: true,
        required: true,
        options: webhookSetupOptions,
        default: 'manual',
        description: 'How the webhook is registered in i10',
        displayOptions: {
          show: {
            '@version': [1],
          },
        },
      },
      {
        displayName: 'Webhook Setup',
        name: 'webhookSetup',
        type: 'options',
        noDataExpression: true,
        required: true,
        options: webhookSetupOptions,
        default: 'automatic',
        description: 'How the webhook is registered in i10',
        displayOptions: {
          show: {
            '@version': [{ _cnd: { gte: 1.1 } }],
          },
        },
      },
      {
        displayName: 'Path',
        name: 'path',
        type: 'string',
        default: 'i10',
        placeholder: 'i10',
        required: true,
        description:
          'The path for the webhook URL. This will completely replace the UUID segment in the webhook URL. For example, if you set this to "test1", your webhook URL will be https://your-n8n-domain/webhook-test/test1',
      },
      {
        displayName: 'Events',
        name: 'events',
        type: 'multiOptions',
        required: true,
        default: ['email.sent'],
        options: webhookEventOptions,
        description: 'Select the i10 event types to listen for',
      },
    ],
  };

  methods = {
    credentialTest: {
      async i10WebhookSigningSecretTest(
        this: ICredentialTestFunctions,
        credential: ICredentialsDecrypted,
      ): Promise<INodeCredentialTestResult> {
        const secret =
          typeof credential.data?.webhookSigningSecret === 'string'
            ? credential.data.webhookSigningSecret.trim()
            : '';
        if (!secret.startsWith('whsec_')) {
          return {
            status: 'Error',
            message:
              'Signing secret must start with "whsec_". i10 shows it when you create the webhook and when you rotate its secret.',
          };
        }
        const encoded = secret.slice('whsec_'.length);
        if (!encoded || Buffer.from(encoded, 'base64').length === 0) {
          return {
            status: 'Error',
            message: 'Signing secret is not valid base64',
          };
        }
        return { status: 'OK', message: 'Signing secret format is valid' };
      },
    },
  };

  webhookMethods = {
    default: {
      async checkExists(this: IHookFunctions): Promise<boolean> {
        if (getWebhookSetup(this) === 'manual') {
          return true;
        }
        const webhookData = this.getWorkflowStaticData('node');
        if (!webhookData.webhookId) {
          return false;
        }
        try {
          await i10ApiRequest.call(
            this,
            'GET',
            `/webhooks/${encodeURIComponent(String(webhookData.webhookId))}`,
          );
          return true;
        } catch (error) {
          if (isNotFoundError(error)) {
            delete webhookData.webhookId;
            delete webhookData.webhookSigningSecret;
            return false;
          }
          throw new NodeApiError(this.getNode(), error as JsonObject);
        }
      },
      async create(this: IHookFunctions): Promise<boolean> {
        if (getWebhookSetup(this) === 'manual') {
          return true;
        }
        const webhookUrl = this.getNodeWebhookUrl('default');
        const events = this.getNodeParameter('events') as string[];
        const response = await i10ApiRequest.call(this, 'POST', '/webhooks', {
          endpoint: webhookUrl,
          events,
        });
        const webhookId =
          (response.id as string | undefined) ??
          ((response.data as IDataObject | undefined)?.id as
            | string
            | undefined);
        if (!webhookId) {
          throw new NodeOperationError(
            this.getNode(),
            'i10 did not return a webhook ID when creating the webhook',
          );
        }
        const signingSecret = readSigningSecret(response);
        const webhookData = this.getWorkflowStaticData('node');
        webhookData.webhookId = webhookId;
        if (signingSecret) {
          webhookData.webhookSigningSecret = signingSecret;
        }
        return true;
      },
      async delete(this: IHookFunctions): Promise<boolean> {
        const webhookData = this.getWorkflowStaticData('node');
        if (webhookData.webhookId && getWebhookSetup(this) === 'automatic') {
          try {
            await i10ApiRequest.call(
              this,
              'DELETE',
              `/webhooks/${encodeURIComponent(String(webhookData.webhookId))}`,
            );
          } catch (error) {
            if (!isNotFoundError(error)) {
              throw new NodeApiError(this.getNode(), error as JsonObject);
            }
          }
        }
        delete webhookData.webhookId;
        delete webhookData.webhookSigningSecret;
        return true;
      },
    },
  };

  async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
    const bodyData = this.getBodyData();
    const headers = this.getHeaderData();
    const request = this.getRequestObject();
    const subscribedEvents = this.getNodeParameter('events') as string[];
    const webhookData = this.getWorkflowStaticData('node');
    const signingSecrets: string[] = [];
    if (getWebhookSetup(this) === 'manual') {
      const credentials = await this.getCredentials(
        'i10WebhookSigningSecretApi',
      ).catch(() => undefined);
      if (typeof credentials?.webhookSigningSecret === 'string') {
        signingSecrets.push(credentials.webhookSigningSecret.trim());
      }
    }
    if (typeof webhookData.webhookSigningSecret === 'string') {
      signingSecrets.push(webhookData.webhookSigningSecret.trim());
    }
    const candidateSecrets = [...new Set(signingSecrets.filter(Boolean))];
    if (candidateSecrets.length === 0) {
      const res = this.getResponseObject();
      res
        .status(401)
        .json({ error: 'Webhook signing secret is not configured' });
      return {
        noWebhookResponse: true,
      };
    }
    try {
      const rawBody =
        (request as { rawBody?: unknown }).rawBody ??
        (request as { body?: unknown }).body;
      const payload =
        typeof rawBody === 'string'
          ? rawBody
          : Buffer.isBuffer(rawBody)
            ? rawBody.toString('utf8')
            : JSON.stringify(bodyData ?? {});

      const webhookId = getHeaderValue(headers, 'svix-id');
      const webhookTimestamp = getHeaderValue(headers, 'svix-timestamp');
      const webhookSignature = getHeaderValue(headers, 'svix-signature');

      if (!webhookId || !webhookTimestamp || !webhookSignature) {
        const res = this.getResponseObject();
        res.status(401).json({ error: 'Missing signature headers' });
        return {
          noWebhookResponse: true,
        };
      }

      verifySignature(
        payload,
        webhookId,
        webhookTimestamp,
        webhookSignature,
        candidateSecrets,
        this.getNode(),
      );
    } catch {
      const res = this.getResponseObject();
      res.status(401).json({ error: 'Invalid webhook signature' });
      return {
        noWebhookResponse: true,
      };
    }

    if (!bodyData || typeof bodyData !== 'object' || !('type' in bodyData)) {
      return {};
    }

    const eventType = (bodyData as { type: string }).type;

    if (subscribedEvents.includes(eventType)) {
      return {
        workflowData: [this.helpers.returnJsonArray([bodyData])],
      };
    }
    return {};
  }
}
