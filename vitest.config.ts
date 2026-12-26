import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    // Whole flights are calculated here, which takes a laptop on battery a while.
    testTimeout: 20_000,
  },
});
