import type { IHttpRequestOptions } from 'n8n-workflow';
import { checkRequest } from './api';

const problems: string[] = [];

/** Checks a request that a test's node makes against the API description. */
export function recordRequest(options: IHttpRequestOptions): void {
  const url = new URL(options.url);
  if (url.hostname !== 'api.i10.tech') {
    problems.push(`${url.hostname} is not the i10 API`);
    return;
  }
  for (const [name, value] of Object.entries(options.qs ?? {})) {
    url.searchParams.set(name, String(value));
  }
  const method = options.method ?? 'GET';
  const path = url.pathname + url.search;
  problems.push(
    ...checkRequest({ method, path, body: options.body }).problems.map(
      (problem) => `${method} ${path}: ${problem}`,
    ),
  );
}

export const takeProblems = (): string[] => problems.splice(0);
