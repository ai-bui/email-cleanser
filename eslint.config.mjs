// Next's recommended rules, React's hook rules included, plus TypeScript's. Run with `npm run lint`.
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlatCompat } from '@eslint/eslintrc';

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const config = [
  { ignores: ['.next/**', 'node_modules/**', 'next-env.d.ts', 'screenshots/**', '.claude/**'] }, // .claude holds agents' worktrees
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      // The pictures are the SVG logo and Sleeper's avatars, already small: there's nothing for next/image to shrink.
      '@next/next/no-img-element': 'off',
    },
  },
];

export default config;
