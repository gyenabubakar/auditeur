import { page } from './testing-app-state.svelte.ts';

/** Stands in for SvelteKit's `goto` in tests: it records each call and moves `page.url`. */
export const navigations: string[] = [];

export async function goto(url: URL | string): Promise<void> {
  navigations.push(String(url));
  page.url = new URL(url);
}
