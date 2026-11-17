import { canRequestOptOut, offerState } from '../offer-state.js';

describe('offerState', () => {
  it('is ACTIVE while on sale', () => {
    expect(offerState({ isActive: true, terminatedAt: null })).toBe('ACTIVE');
  });

  it('is INACTIVE when the owner switched it off', () => {
    expect(offerState({ isActive: false, terminatedAt: null })).toBe(
      'INACTIVE',
    );
  });

  it('is TERMINATED once an opt-out was approved, whatever the switch says', () => {
    const at = new Date();
    expect(offerState({ isActive: false, terminatedAt: at })).toBe(
      'TERMINATED',
    );
    expect(offerState({ isActive: true, terminatedAt: at })).toBe('TERMINATED');
  });
});

describe('canRequestOptOut', () => {
  it('is allowed while opted in, switched on or off', () => {
    expect(canRequestOptOut('ACTIVE')).toBe(true);
    expect(canRequestOptOut('INACTIVE')).toBe(true);
  });

  it('is pointless once already terminated', () => {
    expect(canRequestOptOut('TERMINATED')).toBe(false);
  });
});
