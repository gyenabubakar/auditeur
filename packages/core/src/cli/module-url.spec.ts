import { describe, expect, it } from 'vitest';
import { moduleUrl } from './module-url.ts';

describe('moduleUrl', () => {
  it('keeps # and ? in the path instead of reading them as a fragment or query', () => {
    const url = new URL(moduleUrl('/app/a#b?c/audit.js'));

    expect(url.hash).toBe('');
    expect(url.search).toBe('');
    // On Windows the path gets the current drive in front: /C:/app/...
    expect(decodeURIComponent(url.pathname)).toMatch(/^(\/[A-Za-z]:)?\/app\/a#b\?c\/audit\.js$/);
  });

  it('turns a relative path into an absolute file URL', () => {
    const url = moduleUrl('./lib/../audit.js');

    expect(url).toMatch(/^file:\/\/\/(.+\/)?audit\.js$/);
    expect(url).toBe(moduleUrl('audit.js'));
  });
});
