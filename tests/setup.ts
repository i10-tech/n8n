import { afterEach, expect } from 'vitest';
import { takeProblems } from './helpers/requests';

afterEach(() => {
  expect(takeProblems(), 'requests that the i10 API does not take').toEqual([]);
});
