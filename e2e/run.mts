/**
 * Runs the built package in a real n8n, in Docker, against `server.mts`.
 * The containers share a network without a way out, so nothing reaches i10.
 *
 *   pnpm build && pnpm test:e2e
 *   N8N_IMAGE=n8nio/n8n:2.7.0 pnpm test:e2e
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

type Json = Record<string, unknown>;

interface Operation {
  resource: string;
  operation: string;
  parameters: Json;
  request: {
    method: string;
    path: string;
    query?: Record<string, string>;
    body?: unknown;
  };
}

interface LogEntry {
  method?: string;
  path?: string;
  body?: unknown;
  userAgent?: string;
  problems?: string[];
  delivery?: string;
  status?: number;
  approval?: number;
  error?: string;
}

const IMAGE = process.env.N8N_IMAGE ?? 'n8nio/n8n:latest';
const root = join(import.meta.dirname, '..');
const name = `n8n-nodes-i10-e2e-${process.pid}`;
const api = `${name}-api`;
const setup = mkdtempSync(join(tmpdir(), 'n8n-nodes-i10-'));
// mkdtemp makes it 0700, and n8n in its container is another user.
chmodSync(setup, 0o755);
const operations: Operation[] = JSON.parse(
  readFileSync(join(root, 'e2e/operations.json'), 'utf8'),
);

const docker = (...args: string[]): string =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const inN8n = (...args: string[]) => docker('exec', name, 'n8n', ...args);

const serverLog = (): LogEntry[] =>
  docker('logs', api)
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as LogEntry);

async function waitFor<T>(what: string, find: () => T | undefined): Promise<T> {
  for (let i = 0; i < 90; i++) {
    const found = find();
    if (found) return found;
    await sleep(1000);
  }
  throw new Error(
    `Timed out: ${what}\n${docker('logs', '--tail', '60', name)}`,
  );
}

const credentials = { i10Api: { id: 'i10key', name: 'i10' } };
const label = ({ resource, operation }: Operation) =>
  `${resource} ${operation}`;

function chain(nodes: Json[]): Json {
  const connections = Object.fromEntries(
    nodes
      .slice(1)
      .map((node, i) => [
        nodes[i].name,
        { main: [[{ node: node.name, type: 'main', index: 0 }]] },
      ]),
  );
  return {
    nodes: nodes.map((node, i) => ({
      id: `node-${i}`,
      position: [i * 200, 0],
      typeVersion: 1,
      parameters: {},
      ...node,
    })),
    connections,
    settings: { executionOrder: 'v1' },
  };
}

const i10Node = (nodeName: string, parameters: Json): Json => ({
  name: nodeName,
  type: 'n8n-nodes-i10.i10',
  typeVersion: 2.1,
  credentials,
  parameters,
});

/** One workflow that runs every operation, one after the other. */
function operationsWorkflow(): Json {
  const nodes: Json[] = [
    { name: 'Start', type: 'n8n-nodes-base.manualTrigger' },
  ];
  for (const entry of operations) {
    const needsFile = /"data"/.test(JSON.stringify(entry.parameters));
    if (needsFile) {
      nodes.push(
        {
          name: `Text for ${label(entry)}`,
          type: 'n8n-nodes-base.set',
          typeVersion: 3.4,
          parameters: { mode: 'raw', jsonOutput: '{"text":"file content"}' },
        },
        {
          name: `File for ${label(entry)}`,
          type: 'n8n-nodes-base.convertToFile',
          typeVersion: 1.1,
          parameters: {
            operation: 'toText',
            sourceProperty: 'text',
            options: { fileName: 'contacts.csv' },
          },
        },
      );
    }
    nodes.push({
      ...i10Node(label(entry), {
        resource: entry.resource,
        operation: entry.operation,
        ...entry.parameters,
      }),
      executeOnce: true,
      alwaysOutputData: true,
      onError: 'continueRegularOutput',
    });
  }
  return {
    id: 'operations',
    name: 'Every operation',
    active: false,
    ...chain(nodes),
  };
}

/** An event starts it, a person approves by email, and a last call shows both. */
const triggerWorkflow = (): Json => ({
  id: 'trigger',
  name: 'Trigger and approval',
  active: false,
  ...chain([
    {
      name: 'Event',
      type: 'n8n-nodes-i10.i10Trigger',
      typeVersion: 1.1,
      credentials,
      webhookId: 'i10-e2e',
      parameters: {
        webhookSetup: 'automatic',
        path: 'i10',
        events: ['email.delivered'],
      },
    },
    i10Node('Ask', {
      resource: 'email',
      operation: 'sendAndWait',
      sendFrom: 'hello@example.com',
      sendTo: 'ada@example.com',
      subject: 'Approve?',
      message: 'Please approve.',
      responseType: 'approval',
    }),
    i10Node('Result', {
      resource: 'email',
      operation: 'retrieve',
      emailId: {
        mode: 'id',
        value:
          "={{ $('Event').first().json.data.email_id }}-{{ $json.data.approved }}",
      },
    }),
  ]),
});

function start() {
  const modules = join(setup, 'nodes/node_modules/n8n-nodes-i10');
  mkdirSync(modules, { recursive: true });
  // npm 11 prints an array of pack results; npm 12 prints an object keyed by package name.
  const packed = JSON.parse(
    execFileSync(
      'npm',
      ['pack', '--json', '--ignore-scripts', '--pack-destination', setup],
      {
        cwd: root,
        encoding: 'utf8',
      },
    ),
  ) as Array<{ filename: string }> | Record<string, { filename: string }>;
  const [{ filename }] = Array.isArray(packed) ? packed : Object.values(packed);
  execFileSync('tar', [
    'xzf',
    join(setup, filename),
    '--strip-components=1',
    '-C',
    modules,
  ]);
  writeFileSync(
    join(setup, 'nodes/package.json'),
    JSON.stringify({ name: 'installed-nodes', private: true }),
  );
  writeFileSync(
    join(setup, 'credentials.json'),
    JSON.stringify([
      {
        id: 'i10key',
        name: 'i10',
        type: 'i10Api',
        data: { apiKey: 'i10_test_e2e' },
      },
    ]),
  );
  writeFileSync(
    join(setup, 'workflows.json'),
    JSON.stringify([operationsWorkflow(), triggerWorkflow()]),
  );
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=api.i10.tech',
      '-addext',
      'subjectAltName=DNS:api.i10.tech,DNS:files.example.com',
      '-keyout',
      join(setup, 'key.pem'),
      '-out',
      join(setup, 'cert.pem'),
    ],
    { stdio: 'ignore' },
  );

  docker('network', 'create', '--internal', name);
  docker(
    'run',
    '-d',
    '--name',
    api,
    '--network',
    name,
    '--network-alias',
    'api.i10.tech',
    '--network-alias',
    'files.example.com',
    '--user',
    'root',
    '--entrypoint',
    'node',
    '-v',
    `${root}:/repo:ro`,
    '-v',
    `${setup}:/setup:ro`,
    '-w',
    '/repo',
    process.env.NODE_IMAGE ?? 'n8nio/n8n:latest',
    'e2e/server.mts',
  );
  docker(
    'run',
    '-d',
    '--name',
    name,
    '--network',
    name,
    '--network-alias',
    'n8n',
    '-v',
    `${setup}:/setup:ro`,
    '-e',
    'NODE_EXTRA_CA_CERTS=/setup/cert.pem',
    '-e',
    'WEBHOOK_URL=https://n8n.example.com/',
    '-e',
    'N8N_DIAGNOSTICS_ENABLED=false',
    '-e',
    'N8N_VERSION_NOTIFICATIONS_ENABLED=false',
    '-e',
    'N8N_TEMPLATES_ENABLED=false',
    '--entrypoint',
    'sh',
    IMAGE,
    '-c',
    'mkdir -p ~/.n8n && cp -R /setup/nodes ~/.n8n/nodes && exec n8n start',
  );
}

function checkNodeTypes() {
  inN8n('export:nodes', '--output=/tmp/nodes.json');
  const types = JSON.parse(
    docker('exec', name, 'cat', '/tmp/nodes.json'),
  ) as Array<{ name: string; displayName: string; properties: unknown[] }>;
  const ours = types.filter((type) => type.name.startsWith('n8n-nodes-i10.'));
  for (const type of ours) {
    console.log(
      `n8n loaded ${type.name} (${type.displayName}, ${type.properties.length} properties)`,
    );
  }
  for (const expected of ['i10', 'i10Trigger', 'i10Tool']) {
    assert.ok(
      ours.some((type) => type.name === `n8n-nodes-i10.${expected}`),
      `n8n did not load ${expected}`,
    );
  }
}

function checkOperations() {
  // A second n8n process beside the server, so its broker needs its own port.
  const output = docker(
    'exec',
    '-e',
    'N8N_RUNNERS_BROKER_PORT=5690',
    name,
    'n8n',
    'execute',
    '--id=operations',
    '--rawOutput',
  );
  const requests = serverLog();
  const run = JSON.parse(output.slice(output.indexOf('{'))) as {
    data: {
      resultData: { runData: Record<string, [{ data: Json; error?: Json }]> };
    };
  };
  const failures: string[] = [];
  for (const entry of operations) {
    const { method, path, query, body } = entry.request;
    const sent = requests.find((request) => {
      const url = new URL(request.path ?? '/', 'https://api.i10.tech');
      return (
        request.method === method &&
        url.pathname === path &&
        isDeepStrictEqual(Object.fromEntries(url.searchParams), query ?? {})
      );
    });
    const result = run.data.resultData.runData[label(entry)]?.[0];
    const json = (result?.data as { main?: Array<Array<{ json: Json }>> })
      ?.main?.[0]?.[0]?.json;
    if (!sent) {
      failures.push(
        `${label(entry)}: no ${method} ${path} ${JSON.stringify(query ?? {})}. Output: ${JSON.stringify(json ?? result?.error)}`,
      );
      continue;
    }
    if (json?.error) failures.push(`${label(entry)}: ${JSON.stringify(json)}`);
    if (body !== undefined) {
      try {
        assert.deepEqual(sent.body, body);
      } catch (error) {
        failures.push(`${label(entry)}: ${(error as Error).message}`);
      }
    }
  }
  assert.deepEqual(failures, []);
  console.log(`${operations.length} operations made the request they should`);
}

async function checkTrigger() {
  try {
    inN8n('publish:workflow', '--id=trigger');
  } catch {
    inN8n('update:workflow', '--id=trigger', '--active=true');
  }
  docker('restart', name);
  await waitFor('the approval to reach the last node', () =>
    serverLog().find((entry) => entry.path === '/emails/from-the-event-true'),
  );
  const log = serverLog();
  const created = log
    .filter((entry) => entry.method === 'POST' && entry.path === '/webhooks')
    .at(-1);
  assert.deepEqual(created?.body, {
    endpoint: 'https://n8n.example.com/webhook/i10',
    events: ['email.delivered'],
  });
  const deliveries = log.filter((entry) => entry.delivery);
  assert.deepEqual(
    deliveries.map(({ delivery, status }) => [delivery, status]),
    [
      ['wrong signature', 401],
      ['signed', 200],
    ],
  );
  console.log(
    'the trigger took the signed event, refused the other, and the approval came back',
  );
}

try {
  start();
  await waitFor('n8n to start', () => {
    try {
      return docker(
        'exec',
        name,
        'wget',
        '-qO-',
        'http://127.0.0.1:5678/healthz/readiness',
      );
    } catch {
      const running = docker(
        'inspect',
        '-f',
        '{{.State.Running}}',
        name,
      ).trim();
      assert.equal(
        running,
        'true',
        execFileSync('sh', ['-c', `docker logs --tail 60 ${name} 2>&1`], {
          encoding: 'utf8',
        }),
      );
      return undefined;
    }
  });
  console.log(`n8n ${inN8n('--version').trim()} (${IMAGE})`);
  inN8n('import:credentials', '--input=/setup/credentials.json');
  inN8n('import:workflow', '--input=/setup/workflows.json');
  checkNodeTypes();
  checkOperations();
  await checkTrigger();
  const bad = serverLog().filter(
    (entry) =>
      entry.error ||
      entry.problems?.length ||
      (entry.method && entry.userAgent !== 'n8n-nodes-i10'),
  );
  assert.deepEqual(bad, [], 'requests the i10 API does not take');
  console.log('every request fits the description of the i10 API');
} finally {
  if (process.env.KEEP !== '1') {
    for (const container of [name, api]) docker('rm', '-fv', container);
    docker('network', 'rm', name);
    rmSync(setup, { recursive: true, force: true });
  }
}
