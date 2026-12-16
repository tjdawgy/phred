import { describe, expect, it } from 'vitest';
import { formatDuration, kmhToMph, kmToMiles, metersToFeet, paceKmToMile } from '../util/units';

describe('US display units', () => {
  it('converts metric to US', () => {
    expect(kmToMiles(2.85)).toBeCloseTo(1.771, 3);
    expect(kmhToMph(10)).toBeCloseTo(6.214, 3);
    expect(metersToFeet(100)).toBeCloseTo(328.084, 3);
    expect(paceKmToMile(918)).toBeCloseTo(1477.4, 1); // 15:18 /km ≈ 24:37 /mi
  });
  it('formats durations', () => {
    expect(formatDuration(2966)).toBe('49:26');
    expect(formatDuration(3723)).toBe('1:02:03');
    expect(formatDuration(5)).toBe('0:05');
  });
});
