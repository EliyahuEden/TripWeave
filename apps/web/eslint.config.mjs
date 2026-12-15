import next from "eslint-config-next";

// Next's own rules (hooks, images, links). Every rule is an error: the places that break one on purpose carry a
// disable comment that says why.
export default [
  ...next,
  // Photos come through our own API at a fixed size, with their credit beside them; Next's image optimizer is not used.
  { rules: { "@next/next/no-img-element": "off" } },
  { ignores: [".next/**", "node_modules/**", "playwright-report/**", "test-results/**"] },
];
