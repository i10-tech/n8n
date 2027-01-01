import type { INodeProperties } from 'n8n-workflow';

import * as getUsage from './getUsage.operation';
import * as listGrants from './listGrants.operation';
import * as revokeGrant from './revokeGrant.operation';

export { execute } from './execute';
export { getUsage, listGrants, revokeGrant };

const operationOptions: INodeProperties['options'] = [
  {
    name: 'Get Usage',
    value: 'getUsage',
    description:
      "Retrieve the account's current email, contact, and segment usage along with its plan limits",
    action: 'Get account usage',
  },
  {
    name: 'List Grants',
    value: 'listGrants',
    description:
      'Retrieve the OAuth grants issued by your team, including revoked ones',
    action: 'List oauth grants',
  },
  {
    name: 'Revoke Grant',
    value: 'revokeGrant',
    description:
      'Revoke an OAuth grant by ID, immediately disconnecting that OAuth client',
    action: 'Revoke an oauth grant',
  },
];

export const operations: INodeProperties[] = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['account'],
      },
    },
    options: operationOptions,
    default: 'getUsage',
  },
];

export const descriptions: INodeProperties[] = [
  ...operations,
  ...getUsage.description,
  ...listGrants.description,
  ...revokeGrant.description,
];
