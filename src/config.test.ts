import { describe, expect, test } from 'vitest';
import { configSchema, loadConfig } from './config.js';

const alex = { slug: 'alex', name: 'Alex' };
const minimal = { viewers: [alex], region: 'GB' };
const failedPaths = (input: unknown) => configSchema.safeParse(input).error?.issues.map((issue) => issue.path.join('.'));

describe('configSchema', () => {
  test('parses config.example.json', () => {
    const config = loadConfig('config.example.json');
    expect(config.viewers.map((viewer) => viewer.slug)).toEqual(['alex', 'sam']);
  });

  test('fills every default from viewers and region alone', () => {
    expect(configSchema.parse(minimal)).toEqual({
      viewers: [alex],
      region: 'GB',
      releaseRegions: ['GB'],
      language: 'en-US',
      timezone: 'UTC',
      addon: { id: 'community.stralgo', name: 'Stralgo' },
      rows: {
        picked: 'Picked by us',
        shared: 'For Us',
        viewer: 'For {name}',
        single: 'For You',
        picks: "This Week's Picks",
        because: 'Because You Watched',
      },
      curator: { enabled: false, runtime: 'api' },
      dossierRefresh: { enabled: false, runtime: 'api' },
      categories: { enabled: false, runtime: 'api', maxPerRunUsd: 5, maxPerMonthUsd: 10 },
      stremioMarks: {},
      stremioLikes: {},
      schedule: {},
    });
  });

  test('takes Jev for the categories alone', () => {
    expect(configSchema.parse({ ...minimal, categories: { runtime: 'jev' } }).categories.runtime).toBe('jev');
    expect(failedPaths({ ...minimal, curator: { runtime: 'jev' } })).toEqual(['curator.runtime']);
    expect(failedPaths({ ...minimal, dossierRefresh: { runtime: 'jev' } })).toEqual(['dossierRefresh.runtime']);
  });

  test('rejects an empty viewer list', () => {
    expect(failedPaths({ ...minimal, viewers: [] })).toEqual(['viewers']);
  });

  test('rejects a duplicate slug', () => {
    expect(failedPaths({ ...minimal, viewers: [alex, alex] })).toEqual(['viewers.1.slug']);
  });

  test('rejects the slug "us", which names the shared rows', () => {
    const input = { ...minimal, viewers: [{ slug: 'us', name: 'Alex' }] };
    expect(failedPaths(input)).toEqual(['viewers.0.slug']);
    expect(configSchema.safeParse(input).error?.issues[0]?.message).toBe('"us" is reserved for the shared rows');
  });

  test.each(['Europe/Atlantis', '+01:00', ''])('rejects the timezone "%s"', (timezone) => {
    expect(failedPaths({ ...minimal, timezone })).toEqual(['timezone']);
  });

  test.each(['en_GB', 'en-', ''])('rejects the language "%s", naming the field', (language) => {
    expect(failedPaths({ ...minimal, language })).toEqual(['language']);
  });

  test.each(['en-US', 'fr', 'pt-BR'])('accepts the language "%s"', (language) => {
    expect(configSchema.parse({ ...minimal, language }).language).toBe(language);
  });

  test('names a missing region', () => {
    expect(failedPaths({ viewers: [alex] })).toEqual(['region']);
  });

  test.each([0, -1, 'ten'])('refuses %j as a limit of what the categories may cost', (limit) => {
    const config = { viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB', categories: { enabled: true, maxPerRunUsd: limit } };
    expect(configSchema.safeParse(config).success).toBe(false);
  });
});
