import { fileURLToPath } from 'node:url';

/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  // The monorepo root, so Next resolves the workspace packages.
  turbopack: { root: fileURLToPath(new URL('../..', import.meta.url)) },
};
