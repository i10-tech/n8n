import { describe, expect, it } from 'vitest';
import { I10Api } from '../credentials/I10Api.credentials';
import { I10WebhookSigningSecretApi } from '../credentials/I10WebhookSigningSecretApi.credentials';

describe('I10Api credential', () => {
  const credential = new I10Api();

  it('is named so the nodes can reference it', () => {
    expect(credential.name).toBe('i10Api');
    expect(credential.displayName).toBe('I10 API');
  });

  it('asks for a masked, required API key', () => {
    expect(credential.properties).toHaveLength(1);
    expect(credential.properties[0]).toMatchObject({
      name: 'apiKey',
      type: 'string',
      required: true,
      typeOptions: { password: true },
      default: '',
    });
  });

  it('sends the API key as a bearer token', () => {
    expect(credential.authenticate).toEqual({
      type: 'generic',
      properties: {
        headers: { Authorization: '={{"Bearer " + $credentials.apiKey}}' },
      },
    });
  });

  it('tests the credential against a read-only endpoint', () => {
    expect(credential.test.request).toEqual({
      baseURL: 'https://api.i10.tech',
      url: '/api-keys',
      method: 'GET',
    });
  });
});

describe('I10WebhookSigningSecretApi credential', () => {
  const credential = new I10WebhookSigningSecretApi();

  it('asks for a masked, required signing secret', () => {
    expect(credential.name).toBe('i10WebhookSigningSecretApi');
    expect(credential.properties).toHaveLength(1);
    expect(credential.properties[0]).toMatchObject({
      name: 'webhookSigningSecret',
      required: true,
      typeOptions: { password: true },
    });
  });

  it('links to the signature verification docs', () => {
    expect(credential.documentationUrl).toBe('https://docs.i10.tech');
  });
});
