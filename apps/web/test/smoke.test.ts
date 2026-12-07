import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../src/lib/api.js';

describe('web api client', () => {
  it('preserves status and code on ApiClientError', () => {
    const err = new ApiClientError(401, 'UNAUTHORIZED', 'Authentication is required');
    expect(err.status).toBe(401);
    expect(err.code).toBe('UNAUTHORIZED');
    expect(err.message).toBe('Authentication is required');
  });
});
