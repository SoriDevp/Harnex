import { describe, expect, it } from 'vitest';
import { RingBuffer } from '../src/server/core/ring-buffer.js';

interface TestEntry {
  readonly id: number;
  readonly text: string;
}

describe('RingBuffer', () => {
  it('throws on non-positive capacity', () => {
    expect(() => new RingBuffer<TestEntry>(0)).toThrow(RangeError);
    expect(() => new RingBuffer<TestEntry>(-3)).toThrow(RangeError);
  });

  it('stores entries up to capacity and overwrites oldest entries in order', () => {
    const buffer = new RingBuffer<TestEntry>(3);
    buffer.push({ id: 1, text: 'a' });
    buffer.push({ id: 2, text: 'b' });
    buffer.push({ id: 3, text: 'c' });
    buffer.push({ id: 4, text: 'd' });

    expect(buffer.size).toBe(3);
    expect(buffer.capacity).toBe(3);
    expect(buffer.getAll().map((item) => item.id)).toEqual([2, 3, 4]);
  });

  it('returns only entries strictly newer than sinceId', () => {
    const buffer = new RingBuffer<TestEntry>(5);
    buffer.push({ id: 10, text: 'x' });
    buffer.push({ id: 11, text: 'y' });
    buffer.push({ id: 12, text: 'z' });

    expect(buffer.getSince(10).map((item) => item.id)).toEqual([11, 12]);
    expect(buffer.getSince(12)).toEqual([]);
  });

  it('clears all stored entries', () => {
    const buffer = new RingBuffer<TestEntry>(2);
    buffer.push({ id: 1, text: 'a' });
    buffer.clear();

    expect(buffer.size).toBe(0);
    expect(buffer.getAll()).toEqual([]);
  });
});
