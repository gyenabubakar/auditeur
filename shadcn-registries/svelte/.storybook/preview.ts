import { withThemeByClassName } from '@storybook/addon-themes';
import type { Preview } from '@storybook/svelte-vite';

import '../src/app.css';

const preview: Preview = {
  parameters: {
    layout: 'padded',
    // The a11y panel fails a story on any axe violation, as the tests do.
    a11y: { test: 'error' },
  },
  // A light and dark switch in the toolbar: shadcn's dark theme is the `dark` class on <html>.
  decorators: [
    withThemeByClassName({
      themes: { light: '', dark: 'dark' },
      defaultTheme: 'light',
      parentSelector: 'html',
    }),
  ],
};

export default preview;
