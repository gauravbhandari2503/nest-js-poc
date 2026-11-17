import type { City, Theater } from '../../../generated/prisma/client.js';
import type { TheaterDto } from './theater.dto.js';

export const toTheaterDto = (
  theater: Theater & { city: Pick<City, 'id' | 'name' | 'state'> },
): TheaterDto => ({
  id: theater.id,
  name: theater.name,
  address: theater.address,
  pincode: theater.pincode,
  city: {
    id: theater.city.id,
    name: theater.city.name,
    state: theater.city.state,
  },
  createdAt: theater.createdAt,
});

export const THEATER_INCLUDE = {
  city: { select: { id: true, name: true, state: true } },
} as const;
