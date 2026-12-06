/**
 * Content voice guard (owner standard 2026-12-06, docs/CONTENT_VOICE.md).
 * Product copy in this repo must not drift back into slogan or AI voice.
 * This test scans the guest/host-facing source and the seed content for the
 * banned phrases and fails on a hit, so new copy cannot slip past unnoticed.
 * Docs are excluded on purpose: they quote the banned list as the standard.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCAN_ROOTS = [
  'src/app',
  'src/components',
  'src/modules/cms-vietnomad',
  'src/lib/db',
];

const SKIPPED_FILES = [
  // Quotes the cliches in order to ban them for the AI writer.
  'src/modules/ai-gateway.ts',
];

const BANNED = [
  // Vietnamese, verbatim from the owner's list.
  'Kiến tạo trải nghiệm',
  'Nâng tầm cuộc sống',
  'Mở khóa những trải nghiệm mới',
  'Khám phá hành trình của riêng bạn',
  'Đắm mình trong không gian sống',
  'giao hòa',
  'Không chỉ là chỗ ở',
  'Hơn cả một nơi lưu trú',
  'Tái định nghĩa trải nghiệm',
  'tận hưởng theo cách của bạn',
  // Unverifiable superlatives and poetic nouns the 2026-12-06 cleanup removed.
  'số 1 Việt Nam',
  'Island Sanctuary',
  'Eco Sanctuary',
  // English equivalents, in spirit.
  'more than just a place to stay',
  'where work and life meet',
  'redefine your stay',
  'unlock new experiences',
  'immerse yourself',
];

function collectFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) collectFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

describe('content voice standard', () => {
  const files = SCAN_ROOTS.flatMap((root) => collectFiles(root)).filter(
    (f) => !SKIPPED_FILES.some((skip) => f.endsWith(skip)),
  );

  it('scans a meaningful set of product copy files', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  for (const phrase of BANNED) {
    it(`no product copy says "${phrase}"`, () => {
      const lower = phrase.toLowerCase();
      const hits: string[] = [];
      for (const file of files) {
        const text = readFileSync(file, 'utf-8').toLowerCase();
        let at = text.indexOf(lower);
        while (at !== -1) {
          const line = text.slice(0, at).split('\n').length;
          hits.push(`${file}:${line}`);
          at = text.indexOf(lower, at + lower.length);
        }
      }
      expect(hits).toEqual([]);
    });
  }
});
