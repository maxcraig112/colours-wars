// Rules and seat constants shared by the engine, the agents and the online code.

export const EMPTY = 0;
export const CRITICAL_MASS = 4;

export const DEFAULT_SIZE = 5;
export const MIN_SIZE = 4;
export const MAX_SIZE = 10;
export const STARTING_DOTS = 3;
export const MAX_CHAIN_WAVES = 1000;
// Dots a cell can hold. A long chain multiplies dots (a burst gives every neighbour dots - 3), so without a ceiling
// they overflow the board's 32-bit counts and wrap negative.
export const MAX_DOTS = 1_000_000;

export const DEFAULT_SEATS = [
  ["Red", "R"],
  ["Blue", "B"],
  ["Green", "G"],
  ["Yellow", "Y"],
];

export function seatName(seat) {
  return DEFAULT_SEATS[(seat - 1) % DEFAULT_SEATS.length][0];
}
