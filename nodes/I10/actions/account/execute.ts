import { createOperationRouter } from '../../transport';

import * as getUsage from './getUsage.operation';
import * as listGrants from './listGrants.operation';
import * as revokeGrant from './revokeGrant.operation';

export const execute = createOperationRouter(
  { getUsage, revokeGrant },
  { listGrants },
);
