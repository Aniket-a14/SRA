import coreWebVitals from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";

/** @type {import('eslint').Linter.Config[]} */
const eslintConfig = [
  { ignores: ["playwright-report/**", "test-results/**"] },
  ...coreWebVitals,
  ...typescript,
  {
    rules: {
      "@next/next/no-img-element": "off",
    },
  },
  {
    // app/[...missing] makes this rule read every address as a page. These links leave a
    // static page for an auth page and load it as a new document on purpose, so it gets
    // its own nonce policy.
    files: ["components/landing/**"],
    rules: { "@next/next/no-html-link-for-pages": "off" },
  },
];

export default eslintConfig;
