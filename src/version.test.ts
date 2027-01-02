import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { VERSION } from './version.js';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// What release-please-config.json moves together, besides the changelog
it.each([
  ['package.json', /^ {2}"version": "(.+)",$/m],
  ['web/package.json', /^ {2}"version": "(.+)",$/m],
  ['learner/pyproject.toml', /^\[project\]\nname = "stralgo-learner"\nversion = "(.+)"$/m],
  ['learner/uv.lock', /^\[\[package\]\]\nname = "stralgo-learner"\nversion = "(.+)"$/m],
  ['Dockerfile', /^LABEL org\.opencontainers\.image\.version="(.+)"$/m],
])('%s has the version of every package', (path, version) => {
  expect(version.exec(read(path))?.[1]).toBe(VERSION);
});
