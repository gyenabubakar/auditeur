import { describe, expect, it } from 'vitest';
import { moduleUrl } from './module-url.ts';

describe('moduleUrl', () => {
  it('keeps # and ? in the path instead of reading them as a fragment or query', () => {
    const url = new URL(moduleUrl('/app/a#b?c/audit.js'));

    expect(url.hash).toBe('');
    expect(url.search).toBe('');
    expect(decodeURIComponent(url.pathname)).toBe('/app/a#b?c/audit.js');
  });

  it('resolves a relative path against the working folder', () => {
    expect(moduleUrl('audit.js')).toBe(new URL('audit.js', `file://${process.cwd()}/`).href);
  });
});
