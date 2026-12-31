import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';

// Two test projects:
//  - unit: pure TypeScript (settings, presets, palettes, forcing), runs in Node.
//  - gpu:  the WebGL2 solver's shaders, run in a real headless Chrome so the
//          numerics are tested on the same code path the art piece uses.
// The gpu project launches the installed Google Chrome by default. Set
// PLAYWRIGHT_CHANNEL=chromium (after `npx playwright install chromium`) to use
// Playwright's bundled build instead.
const channel = process.env.PLAYWRIGHT_CHANNEL ?? 'chrome';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'gpu',
          include: ['tests/gpu/**/*.test.ts'],
          testTimeout: 60_000,
          browser: {
            enabled: true,
            headless: true,
            screenshotFailures: false,
            provider: playwright({
              launchOptions: {
                channel: channel === 'chromium' ? undefined : channel,
                args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
              },
            }),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
});
