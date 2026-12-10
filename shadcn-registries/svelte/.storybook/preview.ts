import type { Preview } from '@storybook/svelte-vite';

import '../src/app.css';

const preview: Preview = {
  parameters: {
    layout: 'padded',
    // The a11y panel fails a story on any axe violation, as the tests do.
    a11y: { test: 'error' },
  },
};

export default preview;
