import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INode, INodeParameters } from 'n8n-workflow';
import { NodeHelpers } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { I10 } from '../nodes/I10/I10.node';
import { I10Trigger } from '../nodes/I10/I10Trigger.node';

interface ExampleNode {
  name: string;
  type: string;
  typeVersion: number;
  parameters: INodeParameters;
  credentials?: Record<string, unknown>;
}

const types = {
  'n8n-nodes-i10.i10': new I10(),
  'n8n-nodes-i10.i10Trigger': new I10Trigger(),
};
const folder = join(process.cwd(), 'examples');
const files = readdirSync(folder).filter((file) => file.endsWith('.json'));

describe.each(files)('example %s', (file) => {
  const { nodes } = JSON.parse(readFileSync(join(folder, file), 'utf8')) as {
    nodes: ExampleNode[];
  };
  const ours = nodes.filter((node) => node.type.startsWith('n8n-nodes-i10.'));

  it('has i10 nodes that n8n accepts as they are', () => {
    expect(ours.length).toBeGreaterThan(0);
    for (const node of ours) {
      const type = types[node.type as keyof typeof types];
      const versions = [type.description.version].flat();
      expect(node.typeVersion, node.name).toBe(Math.max(...versions));
      const settled = NodeHelpers.getNodeParameters(
        type.description.properties,
        node.parameters,
        true,
        false,
        node,
        type.description,
      );
      const issues = NodeHelpers.getNodeParametersIssues(
        type.description.properties,
        { ...node, parameters: settled ?? {} } as INode,
        type.description,
      );
      expect(issues, node.name).toBeNull();
      // Every setting of the example is one that the node still has.
      expect(settled, node.name).toMatchObject(node.parameters);
      const known = type.description.credentials?.map(({ name }) => name);
      for (const name of Object.keys(node.credentials ?? {})) {
        expect(known, node.name).toContain(name);
      }
    }
  });
});
