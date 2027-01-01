import type {
  IExecuteFunctions,
  INodeExecutionData,
  INodeProperties,
} from 'n8n-workflow';
import { apiRequest } from '../../transport';

export const description: INodeProperties[] = [
  {
    displayName: 'Segment Name',
    name: 'segmentName',
    type: 'string',
    required: true,
    default: '',
    placeholder: 'Registered Users',
    displayOptions: {
      show: {
        resource: ['segments'],
        operation: ['create'],
      },
    },
    description:
      'A descriptive name for the segment (e.g., Active Users, Premium Customers). Used to identify the segment when creating broadcasts.',
  },
];

export async function execute(
  this: IExecuteFunctions,
  index: number,
): Promise<INodeExecutionData[]> {
  const segmentName = this.getNodeParameter('segmentName', index) as string;

  const response = await apiRequest.call(this, 'POST', '/segments', {
    name: segmentName,
  });

  return [{ json: response, pairedItem: { item: index } }];
}
