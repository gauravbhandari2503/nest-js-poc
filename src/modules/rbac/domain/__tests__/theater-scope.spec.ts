import { canAccessTheater } from '../theater-scope.js';

describe('canAccessTheater', () => {
  it('lets an unscoped caller reach every theater', () => {
    expect(canAccessTheater({ all: true }, 't1')).toBe(true);
  });

  it('limits a scoped caller to the assigned theaters', () => {
    const scope = { all: false, theaterIds: ['t1', 't2'] } as const;
    expect(canAccessTheater(scope, 't2')).toBe(true);
    expect(canAccessTheater(scope, 't3')).toBe(false);
  });

  it('gives a scoped caller with no assignments nothing', () => {
    expect(canAccessTheater({ all: false, theaterIds: [] }, 't1')).toBe(false);
  });
});
