import { describe, expect, it } from 'vitest';
import { shortenBulbName } from '../../src/lib/domain/lane-label';

describe('lane labels', () => {
  it('drops a leading room name and keeps a bulb that is only the room name', () => {
    expect(shortenBulbName('Living Room FL', 'Living Room')).toBe('FL');
    expect(shortenBulbName('living room — SL', 'Living Room')).toBe('SL');
    expect(shortenBulbName('Living Room: Center', 'Living Room')).toBe('Center');
    expect(shortenBulbName('Desk lamp', 'Living Room')).toBe('Desk lamp');
    expect(shortenBulbName('Living Room', 'Living Room')).toBe('Living Room');
    expect(shortenBulbName('Lamp in Living Room', 'Living Room')).toBe('Lamp in Living Room');
    expect(shortenBulbName('Left', '')).toBe('Left');
  });
});
