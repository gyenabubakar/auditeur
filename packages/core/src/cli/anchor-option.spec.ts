import { afterEach, describe, expect, it, vi } from 'vitest';
import { anchorFrom } from './anchor-option.ts';

describe('anchorFrom', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('signs S3 requests with AWS_SESSION_TOKEN when it is set', async () => {
    const headers: Headers[] = [];

    vi.stubGlobal('fetch', async (_url: unknown, init?: RequestInit) => {
      headers.push(new Headers(init?.headers));

      return new Response('<ListVersionsResult/>');
    });

    const env = { AWS_ACCESS_KEY_ID: 'AKID', AWS_SECRET_ACCESS_KEY: 'secret' };

    await anchorFrom('s3://audit/', env).fetch!('t', 1);
    await anchorFrom('s3://audit/', { ...env, AWS_SESSION_TOKEN: '' }).fetch!('t', 1);
    await anchorFrom('s3://audit/', { ...env, AWS_SESSION_TOKEN: 'tok' }).fetch!('t', 1);

    expect(headers.map((h) => h.get('x-amz-security-token'))).toEqual([null, null, 'tok']);
  });
});
