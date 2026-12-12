import { beforeEach, describe, expect, it } from 'vitest';
import type { FullMove } from '@mansuba/core';
import { keptSearch } from './keptSearch';

const move = (san: string, line = 30): FullMove => ({ uci: 'e2e4', san, games: 100, direct: 0.5, score: 0.6, line: Array.from({ length: line }, () => ({ uci: 'e2e4', san })) });

/** localStorage in memory (the tests run without a browser). */
class MemoryStorage {
  private items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  key(i: number) {
    return [...this.items.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.items.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.items.set(k, v);
  }
  removeItem(k: string) {
    this.items.delete(k);
  }
  clear() {
    this.items.clear();
  }
}

describe('kept searches', () => {
  beforeEach(() => {
    (globalThis as { localStorage?: unknown }).localStorage = new MemoryStorage();
  });

  it('gives back a search for the same position, side and settings, its lines shortened', () => {
    keptSearch('2026-11', ['blitz'], [1400], 'white', 'fen').set([move('e4')]);
    const kept = keptSearch('2026-11', ['blitz'], [1400], 'white', 'fen').get()!;
    expect(kept[0]!.san).toBe('e4');
    expect(kept[0]!.line).toHaveLength(16);
    expect(keptSearch('2026-11', ['blitz'], [1400], 'black', 'fen').get()).toBeNull();
    expect(keptSearch('2026-11', ['rapid'], [1400], 'white', 'fen').get()).toBeNull();
  });

  it('does not give back a search made on other statistics', () => {
    keptSearch('2026-10', ['blitz'], [1400], 'white', 'fen').set([move('e4')]);
    expect(keptSearch('2026-11', ['blitz'], [1400], 'white', 'fen').get()).toBeNull();
  });
});
