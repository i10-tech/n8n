import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';

/**
 * Checks requests against the description of the i10 API in
 * `e2e/openapi.json`, a copy of https://docs.i10.tech/api-reference/openapi.json.
 */

type Json = Record<string, unknown>;

export interface ApiRequest {
  method: string;
  /** The path with its query, such as `/emails?limit=5`. */
  path: string;
  body?: unknown;
}

// The description writes case-insensitive patterns as `^...$/i`, which no
// regular expression matches.
const spec = JSON.parse(
  readFileSync(join(process.cwd(), 'e2e/openapi.json'), 'utf8'),
  (key, value) =>
    key === 'pattern' && typeof value === 'string'
      ? value.replace(/\$\/i$/, '$')
      : value,
) as Json & { paths: Record<string, Json> };

// Tests use ids such as `dom_1`, so formats such as `uuid` are not checked.
const ajv = new Ajv2020({ strict: false, validateFormats: false });
ajv.addSchema(spec, 'api');

const pointer = (...tokens: string[]): string =>
  tokens
    .map((token) => `/${token.replace(/~/g, '~0').replace(/\//g, '~1')}`)
    .join('');

export function resolve(schema: unknown): Json {
  const node = (schema ?? {}) as Json;
  if (typeof node.$ref !== 'string') return node;
  const target = node.$ref
    .slice(2)
    .split('/')
    .reduce<unknown>(
      (value, token) =>
        (value as Json)[token.replace(/~1/g, '/').replace(/~0/g, '~')],
      spec,
    );
  return resolve(target);
}

/** The path in the description that `path` belongs to, literal parts first. */
function findPath(path: string, method: string): string | undefined {
  const parts = path.split('/');
  const isParameter = (part: string) => part.startsWith('{');
  return Object.keys(spec.paths)
    .filter((candidate) => {
      const wanted = candidate.split('/');
      return (
        method in spec.paths[candidate] &&
        wanted.length === parts.length &&
        wanted.every((part, i) =>
          isParameter(part) ? parts[i] !== '' : part === parts[i],
        )
      );
    })
    .sort(
      (a, b) =>
        a.split('/').filter(isParameter).length -
        b.split('/').filter(isParameter).length,
    )[0];
}

/** Fields of `value` that no branch of the schema knows. */
function unknownFields(schema: unknown, value: unknown, at: string): string[] {
  const branches = (node: Json): Json[] => [
    node,
    ...['allOf', 'anyOf', 'oneOf'].flatMap((key) =>
      ((node[key] ?? []) as unknown[]).flatMap((part) =>
        branches(resolve(part)),
      ),
    ),
  ];
  const all = branches(resolve(schema));
  if (Array.isArray(value)) {
    const items = all.find((node) => node.items)?.items;
    return items
      ? value.flatMap((item, i) => unknownFields(items, item, `${at}[${i}]`))
      : [];
  }
  if (!value || typeof value !== 'object') return [];
  const objects = all.filter((node) => node.properties);
  if (
    objects.length === 0 ||
    all.some((node) => node.additionalProperties !== undefined)
  ) {
    return [];
  }
  return Object.entries(value).flatMap(([name, field]) => {
    const known = objects
      .map((node) => (node.properties as Json)[name])
      .filter(Boolean);
    return known.length === 0
      ? [`${at}.${name} is not a field of the API`]
      : unknownFields({ anyOf: known }, field, `${at}.${name}`);
  });
}

const validators = new Map<string, ValidateFunction>();

function validator(ref: string): ValidateFunction {
  const known = validators.get(ref);
  if (known) return known;
  const compiled = ajv.compile({ $ref: ref });
  validators.set(ref, compiled);
  return compiled;
}

/** The operation a request calls, and everything that is wrong with it. */
export function checkRequest({ method, path, body }: ApiRequest): {
  operation?: Json;
  problems: string[];
} {
  const verb = method.toLowerCase();
  const url = new URL(path, 'https://api.i10.tech');
  const template = findPath(url.pathname, verb);
  if (!template) {
    return { problems: [`${method} ${url.pathname} is not in the API`] };
  }
  const operation = spec.paths[template][verb] as Json;
  const problems: string[] = [];

  const queryNames = [
    ...((spec.paths[template].parameters ?? []) as unknown[]),
    ...((operation.parameters ?? []) as unknown[]),
  ]
    .map(resolve)
    .filter((parameter) => parameter.in === 'query')
    .map((parameter) => parameter.name);
  for (const name of url.searchParams.keys()) {
    if (!queryNames.includes(name)) {
      problems.push(`query ${name} is not a parameter of the API`);
    }
  }

  const requestBody = resolve(operation.requestBody);
  const content = (requestBody.content ?? {}) as Record<string, Json>;
  const [type] =
    body instanceof FormData ? ['multipart/form-data'] : ['application/json'];
  if (body === undefined) {
    if (requestBody.required) problems.push('the body is missing');
  } else if (!content[type]) {
    problems.push(`the API takes no ${type} body here`);
  } else if (body instanceof FormData) {
    problems.push(
      ...unknownFields(content[type].schema, Object.fromEntries(body), 'body'),
    );
  } else {
    const valid = validator(
      `api#${pointer('paths', template, verb, 'requestBody', 'content', type, 'schema')}`,
    );
    if (!valid(body)) {
      problems.push(ajv.errorsText(valid.errors, { dataVar: 'body' }));
    }
    problems.push(...unknownFields(content[type].schema, body, 'body'));
  }
  return { operation, problems };
}
