import {
  type ExistingSeat,
  flattenLayout,
  MAX_SEATS_PER_SCREEN,
  planLayoutChange,
  type SeatSpec,
} from '../seat-layout.js';

describe('flattenLayout', () => {
  it('resolves the row category and lets a seat override it', () => {
    const { seats, issues } = flattenLayout([
      {
        label: 'A',
        categoryId: 'gold',
        seats: [
          { number: 1, col: 1 },
          { number: 2, col: 3, categoryId: 'recliner' },
        ],
      },
    ]);
    expect(issues).toEqual([]);
    expect(seats).toEqual([
      { rowLabel: 'A', seatNumber: 1, colIndex: 1, categoryId: 'gold' },
      { rowLabel: 'A', seatNumber: 2, colIndex: 3, categoryId: 'recliner' },
    ]);
  });

  it('reports a repeated row, seat number, column and a missing category', () => {
    const { issues } = flattenLayout([
      {
        label: 'A',
        categoryId: 'gold',
        seats: [
          { number: 1, col: 1 },
          { number: 1, col: 2 },
          { number: 2, col: 2 },
        ],
      },
      { label: 'A', seats: [{ number: 1, col: 1 }] },
    ]);
    expect(issues.map((i) => i.field)).toEqual([
      'rows.0.seats.1.number',
      'rows.0.seats.2.col',
      'rows.1.label',
      'rows.1.seats.0.categoryId',
    ]);
  });

  it('refuses an empty layout and one over the limit', () => {
    expect(flattenLayout([]).issues[0]?.field).toBe('rows');
    const big = flattenLayout([
      {
        label: 'A',
        categoryId: 'c',
        seats: Array.from({ length: MAX_SEATS_PER_SCREEN + 1 }, (_, i) => ({
          number: i + 1,
          col: i + 1,
        })),
      },
    ]);
    expect(big.issues.map((i) => i.field)).toContain('rows');
  });
});

describe('planLayoutChange', () => {
  const seat = (
    id: string,
    row: string,
    number: number,
    extra: Partial<ExistingSeat> = {},
  ): ExistingSeat => ({
    id,
    rowLabel: row,
    seatNumber: number,
    colIndex: number,
    seatCategoryId: 'gold',
    isActive: true,
    ...extra,
  });
  const spec = (
    row: string,
    number: number,
    extra: Partial<SeatSpec> = {},
  ) => ({
    rowLabel: row,
    seatNumber: number,
    colIndex: number,
    categoryId: 'gold',
    ...extra,
  });

  it('keeps ids for seats that stay and counts them as unchanged', () => {
    const plan = planLayoutChange(
      [seat('1', 'A', 1)],
      [spec('A', 1)],
      new Set(),
    );
    expect(plan).toMatchObject({
      unchanged: 1,
      create: [],
      update: [],
      remove: [],
    });
  });

  it('creates new seats and updates a moved or re-categorised one', () => {
    const plan = planLayoutChange(
      [seat('1', 'A', 1), seat('2', 'A', 2)],
      [
        spec('A', 1, { colIndex: 5 }),
        spec('A', 2, { categoryId: 'silver' }),
        spec('A', 3),
      ],
      new Set(),
    );
    expect(plan.create).toEqual([spec('A', 3)]);
    expect(plan.update).toEqual([
      { id: '1', colIndex: 5, categoryId: 'gold' },
      { id: '2', colIndex: 2, categoryId: 'silver' },
    ]);
  });

  it('deletes unbooked seats that left the layout and retires booked ones', () => {
    const plan = planLayoutChange(
      [seat('1', 'A', 1), seat('2', 'A', 2), seat('3', 'A', 3)],
      [spec('A', 1)],
      new Set(['3']),
    );
    expect(plan.remove).toEqual(['2']);
    expect(plan.retire).toEqual(['3']);
  });

  it('brings a retired seat back when the layout includes it again', () => {
    const plan = planLayoutChange(
      [seat('1', 'A', 1, { isActive: false })],
      [spec('A', 1)],
      new Set(['1']),
    );
    expect(plan.update).toEqual([{ id: '1', colIndex: 1, categoryId: 'gold' }]);
  });

  it('leaves an already retired seat alone when it stays out', () => {
    const plan = planLayoutChange(
      [seat('1', 'A', 1, { isActive: false })],
      [],
      new Set(['1']),
    );
    expect(plan).toMatchObject({ remove: [], retire: [], update: [] });
  });
});
