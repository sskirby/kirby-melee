// GLSL that more than one shader needs, to paste into their source.

/** Square with this, not pow: GLSL leaves pow of a negative number undefined, and a driver may answer NaN. */
export const SQ = 'float sq(float x) { return x * x; }';
