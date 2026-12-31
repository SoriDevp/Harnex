export interface SequencedItem {
  readonly id: number;
}

export class RingBuffer<T extends SequencedItem> {
  private readonly items: (T | undefined)[];
  private head = 0;
  private count = 0;

  constructor(private readonly maxCapacity: number) {
    if (!Number.isInteger(maxCapacity) || maxCapacity <= 0) {
      throw new RangeError('RingBuffer capacity must be a positive integer');
    }
    this.items = new Array<T | undefined>(maxCapacity);
  }

  get capacity(): number {
    return this.maxCapacity;
  }

  get size(): number {
    return this.count;
  }

  push(item: T): void {
    this.items[this.head] = item;
    this.head = (this.head + 1) % this.maxCapacity;
    if (this.count < this.maxCapacity) {
      this.count += 1;
    }
  }

  getAll(): T[] {
    if (this.count === 0) {
      return [];
    }
    const result: T[] = [];
    const start = this.count === this.maxCapacity ? this.head : 0;
    for (let i = 0; i < this.count; i += 1) {
      const idx = (start + i) % this.maxCapacity;
      const entry = this.items[idx];
      if (entry !== undefined) {
        result.push(entry);
      }
    }
    return result;
  }

  getSince(sinceId: number): T[] {
    return this.getAll().filter((entry) => entry.id > sinceId);
  }

  clear(): void {
    this.items.fill(undefined);
    this.head = 0;
    this.count = 0;
  }
}
