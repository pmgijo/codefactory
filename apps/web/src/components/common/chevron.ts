/** How far a chevron's point sticks out. */
const POINT = "8px";

/** A step's shape in a row of chevrons: flat on the left for the first, notched for the others. */
export const chevron = (first: boolean) =>
  `polygon(0 0, calc(100% - ${POINT}) 0, 100% 50%, calc(100% - ${POINT}) 100%, 0 100%${
    first ? "" : `, ${POINT} 50%`
  })`;
