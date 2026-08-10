import { describe, it, expect } from 'vitest';
import { withLock } from './keyed-lock.js';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('withLock', () => {
  it('runs a single task and returns its result', async () => {
    const result = await withLock('k', () => 42);
    expect(result).toBe(42);
  });

  it('serializes two calls sharing the same key — the second never starts before the first finishes', async () => {
    const order: string[] = [];
    const first = withLock('shared', async () => {
      order.push('first-start');
      await wait(20);
      order.push('first-end');
    });
    const second = withLock('shared', async () => {
      order.push('second-start');
      await wait(1);
      order.push('second-end');
    });
    await Promise.all([first, second]);
    expect(order).toEqual(['first-start', 'first-end', 'second-start', 'second-end']);
  });

  it('does not serialize calls with DIFFERENT keys — they run concurrently', async () => {
    const order: string[] = [];
    const a = withLock('a', async () => {
      order.push('a-start');
      await wait(20);
      order.push('a-end');
    });
    const b = withLock('b', async () => {
      order.push('b-start');
      await wait(1);
      order.push('b-end');
    });
    await Promise.all([a, b]);
    // b (shorter) finishes before a (longer) because they run concurrently —
    // if they were serialized, b-start would never appear before a-end.
    expect(order.indexOf('b-start')).toBeLessThan(order.indexOf('a-end'));
  });

  it('a task that throws does not wedge the queue for the next caller with the same key', async () => {
    await expect(withLock('fails', () => { throw new Error('boom'); })).rejects.toThrow('boom');
    const result = await withLock('fails', () => 'recovered');
    expect(result).toBe('recovered');
  });
});
