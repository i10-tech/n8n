import type { ICredentialType, INodeProperties } from 'n8n-workflow';

export class I10WebhookSigningSecretApi implements ICredentialType {
  name = 'i10WebhookSigningSecretApi';
  displayName = 'I10 Webhook Signing Secret API';
  documentationUrl = 'https://docs.i10.tech';
  icon = {
    light: 'file:i10-icon-black.svg',
    dark: 'file:i10-icon-white.svg',
  } as const;
  properties: INodeProperties[] = [
    {
      displayName: 'Webhook Signing Secret',
      name: 'webhookSigningSecret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description:
        'The signing secret of your webhook. It starts with whsec_, and i10 shows it only when you create the webhook or rotate its secret.',
    },
  ];
}
