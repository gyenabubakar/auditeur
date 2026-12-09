import axe from 'axe-core';
import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Greeting from '$lib/_test/greeting.svelte';

import '$lib/../app.css';

it('renders a Svelte 5 component in a real browser, with the theme and no axe violations', async () => {
  const screen = await render(Greeting, { name: 'Zoë' });

  await screen.getByRole('button').click();
  await expect.element(screen.getByRole('button')).toHaveTextContent('Clicked 1');
  expect(getComputedStyle(document.body).getPropertyValue('--background')).not.toBe('');
  expect(screen.container.querySelector('main')?.className).toBe('p-2');

  const results = await axe.run(screen.container);

  expect(results.violations).toEqual([]);
});
