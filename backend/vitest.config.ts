import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Argon2id cố tình chậm: cho mỗi test tối đa 20s.
    testTimeout: 20_000,
  },
});
