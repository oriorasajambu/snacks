import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: plain JavaScript script without type declarations
import { releaseNotes } from '../scripts/release-notes.mjs';

const sample = `# Changelog

## Unreleased

## 1.1.0 - 2027-01-02

### Added

- Wrap-around mode.

## 1.0.0 - 2026-12-23

First release.
`;

describe('release notes', () => {
  it('pick the section for one version', () => {
    expect(releaseNotes(sample, '1.1.0')).toBe('### Added\n\n- Wrap-around mode.');
    expect(releaseNotes(sample, '1.0.0')).toBe('First release.');
  });

  it('return null for a missing or empty section', () => {
    expect(releaseNotes(sample, '2.0.0')).toBeNull();
    expect(releaseNotes(sample, 'Unreleased')).toBeNull();
    expect(releaseNotes(sample, '1.0')).toBeNull();
  });

  it('find notes for the current package version', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
    expect(releaseNotes(readFileSync('CHANGELOG.md', 'utf8'), pkg.version)).toBeTruthy();
  });
});
