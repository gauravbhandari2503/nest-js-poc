/** A seat as the client sends it: its number in the row, its grid column, optionally its own category. */
export interface LayoutSeatInput {
  number: number;
  col: number;
  categoryId?: string;
}

export interface LayoutRowInput {
  label: string;
  /** Category for every seat of the row that does not name its own. */
  categoryId?: string;
  seats: LayoutSeatInput[];
}

/** One seat of the layout, fully resolved. */
export interface SeatSpec {
  rowLabel: string;
  seatNumber: number;
  colIndex: number;
  categoryId: string;
}

export interface LayoutIssue {
  field: string;
  message: string;
}

export const MAX_SEATS_PER_SCREEN = 1500;

/**
 * Turns the request rows into a flat seat list and reports everything wrong with it:
 * repeated row labels, repeated seat numbers or grid columns inside a row, seats with no
 * category, and a layout that is empty or too large.
 */
export function flattenLayout(rows: readonly LayoutRowInput[]): {
  seats: SeatSpec[];
  issues: LayoutIssue[];
} {
  const seats: SeatSpec[] = [];
  const issues: LayoutIssue[] = [];
  const labels = new Set<string>();

  rows.forEach((row, r) => {
    if (labels.has(row.label)) {
      issues.push({
        field: `rows.${r}.label`,
        message: `row ${row.label} appears more than once`,
      });
    }
    labels.add(row.label);

    const numbers = new Set<number>();
    const columns = new Set<number>();
    row.seats.forEach((seat, s) => {
      const base = `rows.${r}.seats.${s}`;
      if (numbers.has(seat.number)) {
        issues.push({
          field: `${base}.number`,
          message: `seat ${row.label}${seat.number} appears more than once`,
        });
      }
      numbers.add(seat.number);
      if (columns.has(seat.col)) {
        issues.push({
          field: `${base}.col`,
          message: `column ${seat.col} is used twice in row ${row.label}`,
        });
      }
      columns.add(seat.col);

      const categoryId = seat.categoryId ?? row.categoryId;
      if (!categoryId) {
        issues.push({
          field: `${base}.categoryId`,
          message: 'give the seat or its row a categoryId',
        });
        return;
      }
      seats.push({
        rowLabel: row.label,
        seatNumber: seat.number,
        colIndex: seat.col,
        categoryId,
      });
    });
  });

  if (seats.length === 0 && issues.length === 0) {
    issues.push({
      field: 'rows',
      message: 'the layout needs at least one seat',
    });
  }
  if (seats.length > MAX_SEATS_PER_SCREEN) {
    issues.push({
      field: 'rows',
      message: `a screen can have at most ${MAX_SEATS_PER_SCREEN} seats`,
    });
  }
  return { seats, issues };
}

export interface ExistingSeat {
  id: string;
  rowLabel: string;
  seatNumber: number;
  colIndex: number;
  seatCategoryId: string;
  isActive: boolean;
}

export interface LayoutPlan {
  create: SeatSpec[];
  update: { id: string; colIndex: number; categoryId: string }[];
  /** Seats no longer in the layout and never booked: deleted. */
  remove: string[];
  /** Seats no longer in the layout that a booking refers to: kept, switched off. */
  retire: string[];
  unchanged: number;
}

const keyOf = (row: string, number: number) => `${row}\u0000${number}`;

/**
 * What it takes to turn the screen's current seats into the new layout. A seat keeps its
 * id when its row and number stay, so past bookings and show prices keep pointing at it.
 * `referencedIds` are the seats some booking refers to: those are retired, not deleted.
 */
export function planLayoutChange(
  existing: readonly ExistingSeat[],
  desired: readonly SeatSpec[],
  referencedIds: ReadonlySet<string>,
): LayoutPlan {
  const current = new Map(
    existing.map((s) => [keyOf(s.rowLabel, s.seatNumber), s]),
  );
  const wanted = new Set(desired.map((s) => keyOf(s.rowLabel, s.seatNumber)));
  const plan: LayoutPlan = {
    create: [],
    update: [],
    remove: [],
    retire: [],
    unchanged: 0,
  };

  for (const seat of desired) {
    const found = current.get(keyOf(seat.rowLabel, seat.seatNumber));
    if (!found) {
      plan.create.push(seat);
    } else if (
      found.isActive &&
      found.colIndex === seat.colIndex &&
      found.seatCategoryId === seat.categoryId
    ) {
      plan.unchanged++;
    } else {
      plan.update.push({
        id: found.id,
        colIndex: seat.colIndex,
        categoryId: seat.categoryId,
      });
    }
  }
  for (const seat of existing) {
    if (wanted.has(keyOf(seat.rowLabel, seat.seatNumber)) || !seat.isActive) {
      continue;
    }
    (referencedIds.has(seat.id) ? plan.retire : plan.remove).push(seat.id);
  }
  return plan;
}
