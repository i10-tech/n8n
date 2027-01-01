import type {
  IAuthenticateGeneric,
  ICredentialTestRequest,
  ICredentialType,
  INodeProperties,
} from 'n8n-workflow';

export class I10Api implements ICredentialType {
  name = 'i10Api';
  displayName = 'I10 API';
  documentationUrl = 'https://docs.i10.tech';
  icon = {
    light: 'file:i10-icon-black.svg',
    dark: 'file:i10-icon-white.svg',
  } as const;
  properties: INodeProperties[] = [
    {
      displayName: 'API Key',
      name: 'apiKey',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
    },
  ];
  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        Authorization: '={{"Bearer " + $credentials.apiKey}}',
      },
    },
  };
  test: ICredentialTestRequest = {
    request: {
      baseURL: 'https://api.i10.tech',
      url: '/api-keys',
      method: 'GET',
    },
  };
}
