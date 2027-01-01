/**
 * A small i10 API for the end-to-end run. It answers every operation with an
 * example made from the API description, and writes each request with what is
 * wrong with it to standard output, one JSON object a line.
 *
 * When a webhook is created, it delivers one signed event to it and one with a
 * wrong signature. When an email carries an approval button, it opens it.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { checkRequest, resolve } from '../tests/helpers/api.ts';

type Json = Record<string, unknown>;

const N8N = 'http://n8n:5678';
const ID = '3f0c8a52-7d1e-4b6a-9c35-0e8d2f4a6b71';
const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';

const log = (entry: Json) => console.log(JSON.stringify(entry));

/** An example of what a schema describes. */
function example(schema: unknown, name = '', depth = 0): unknown {
  const node = resolve(schema);
  if (node.example !== undefined) return node.example;
  if (Array.isArray(node.enum)) return node.enum[0];
  const branch = ['allOf', 'anyOf', 'oneOf'].find((key) => node[key]);
  if (branch) return example((node[branch] as unknown[])[0], name, depth);
  const type = Array.isArray(node.type) ? node.type[0] : node.type;
  if (type === 'array')
    return depth > 6 ? [] : [example(node.items, name, depth + 1)];
  if (type === 'object') {
    return Object.fromEntries(
      Object.entries((node.properties ?? {}) as Json).map(([key, value]) => [
        key,
        example(value, key, depth + 1),
      ]),
    );
  }
  if (type === 'boolean') return false;
  if (type === 'integer' || type === 'number') return 1;
  if (name.endsWith('_at')) return '2027-01-01T10:00:00.000Z';
  return name === 'id' || name.endsWith('_id') ? ID : name;
}

function answer(operation: Json): { status: number; body: unknown } {
  const [status, response] = Object.entries(
    operation.responses as Record<string, Json>,
  ).find(([code]) => code.startsWith('2')) ?? ['200', {}];
  const content = resolve(response).content as Record<string, Json> | undefined;
  return {
    status: Number(status),
    body: example(content?.['application/json']?.schema),
  };
}

async function deliver(endpoint: string, secret: string, valid: boolean) {
  const body = JSON.stringify({
    type: 'email.delivered',
    created_at: '2027-01-01T10:00:00.000Z',
    data: { email_id: 'from-the-event' },
  });
  const id = 'msg_1';
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', Buffer.from(secret.slice(6), 'base64'))
    .update(`${id}.${timestamp}.${valid ? body : 'another body'}`)
    .digest('base64');
  const signed = {
    id,
    timestamp,
    signature: `v1,${signature}`,
  };
  const headers = Object.fromEntries(
    Object.entries(signed).flatMap(([name, value]) => [
      [`svix-${name}`, value],
      [`webhook-${name}`, value],
    ]),
  );
  const response = await fetch(N8N + new URL(endpoint).pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  });
  log({
    delivery: valid ? 'signed' : 'wrong signature',
    status: response.status,
  });
}

async function approve(html: string) {
  const link = html.match(/href="([^"]*approved=true[^"]*)"/)?.[1];
  if (!link) return;
  const url = new URL(link.replaceAll('&amp;', '&'));
  const response = await fetch(N8N + url.pathname + url.search, {
    headers: { 'user-agent': BROWSER },
  });
  log({ approval: response.status });
}

const later = (task: () => Promise<void>) =>
  setTimeout(
    () => task().catch((error: Error) => log({ error: error.message })),
    3000,
  );

const api: RequestListener = async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks);
  const method = req.method ?? '';
  const path = req.url ?? '';
  const type = req.headers['content-type'] ?? '';

  const body =
    raw.length === 0
      ? undefined
      : type.startsWith('multipart/form-data')
        ? await new Response(raw, {
            headers: { 'content-type': type },
          }).formData()
        : JSON.parse(raw.toString());
  const { operation, problems } = checkRequest({ method, path, body });
  if (req.headers.authorization !== 'Bearer i10_test_e2e') {
    problems.push('the API key is missing');
  }
  log({
    method,
    path,
    body: body instanceof FormData ? [...body.keys()] : body,
    userAgent: req.headers['user-agent'],
    problems,
  });

  const { status, body: reply } = operation
    ? answer(operation)
    : {
        status: 404,
        body: { statusCode: 404, name: 'not_found', message: 'Not found.' },
      };
  if (method === 'POST' && path === '/webhooks') {
    const secret = `whsec_${randomBytes(24).toString('base64')}`;
    Object.assign(reply as Json, { signing_secret: secret });
    const { endpoint } = body as { endpoint: string };
    if (new URL(endpoint).hostname === 'n8n.example.com') {
      later(async () => {
        await deliver(endpoint, secret, false);
        await deliver(endpoint, secret, true);
      });
    }
  }
  if (method === 'POST' && path === '/emails') {
    later(() => approve(String((body as Json).html ?? '')));
  }
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(reply));
};

const server: RequestListener = (req, res) => {
  if (req.headers.host === 'files.example.com') {
    res.end(`file at ${req.url}`);
    return;
  }
  void api(req, res);
};

createServer(server).listen(80);
createTlsServer(
  {
    key: readFileSync('/setup/key.pem'),
    cert: readFileSync('/setup/cert.pem'),
  },
  server,
).listen(443, () => log({ ready: true }));
