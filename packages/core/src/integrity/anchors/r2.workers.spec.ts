import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { r2BindingAnchor } from './r2.ts';
import type { R2BucketBinding } from './r2.ts';

// Runs only in workerd (vitest.workers.config.ts), against a local R2 bucket.
describe('r2BindingAnchor', () => {
  it('stores copies through the binding and lists them back', async () => {
    const anchor = r2BindingAnchor({ bucket: env.ANCHORS as R2BucketBinding });
    const copy = {
      tenantId: 'tenant_acme',
      sequence: 7,
      headHash: 'b'.repeat(64),
      createdAt: '2026-03-01T00:00:00.000Z',
      keyId: 'sig_1',
      signature: 'sig7',
    };

    await anchor.publish(copy);

    const listed = [];

    for await (const item of anchor.list!('tenant_acme')) listed.push(item);

    expect(listed).toEqual([copy]);
    expect(await anchor.fetch!('tenant_acme', 7)).toEqual(copy);
    expect(await anchor.fetch!('tenant_acme', 8)).toBeNull();
  });
});
