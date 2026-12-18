import { soldAtTheater } from '../food-rules.js';

describe('food rules', () => {
  it('sells a company-wide item at every theater and a theater item only at its own', () => {
    expect(soldAtTheater(null, 't1')).toBe(true);
    expect(soldAtTheater(null, 't2')).toBe(true);
    expect(soldAtTheater('t1', 't1')).toBe(true);
    expect(soldAtTheater('t1', 't2')).toBe(false);
  });
});
