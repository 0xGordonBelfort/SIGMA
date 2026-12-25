// Sigma's mark as ONE OUTLINE: the four blocks of public/sigma-mark.svg, for
// the places that draw it in a flat colour of their own (the Position card,
// on screen and as the picture that is shared). Everywhere else the mark is
// ui/SigmaMark, in its own gradient.
//
// sigmaMarkShape.check.ts holds the two together: the outline here is the
// file's, block for block.

export const SIGMA_MARK_W = 164;
export const SIGMA_MARK_H = 296;

/** The top bar, the two chevrons, the bottom bar. */
export const SIGMA_MARK_PATH = [
  "M8 3H154A6 6 0 0 1 160 9V59A6 6 0 0 1 154 65H8A6 6 0 0 1 2 59V9A6 6 0 0 1 8 3Z",
  "M7.76 81.90Q5 79 9.00 79.00L68.00 79.00Q72 79 74.83 81.83L131.17 138.17Q134 141 130.00 141.00L68.00 141.00Q64 141 61.24 138.10Z",
  "M61.29 155.94Q64 153 68.00 153.00L129.00 153.00Q133 153 130.26 155.92L75.74 214.08Q73 217 69.00 217.00L9.00 217.00Q5 217 7.71 214.06Z",
  "M8 229H154A6 6 0 0 1 160 235V287A6 6 0 0 1 154 293H8A6 6 0 0 1 2 287V235A6 6 0 0 1 8 229Z",
].join("");
