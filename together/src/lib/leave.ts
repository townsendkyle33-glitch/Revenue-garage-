/** A full page load on purpose: it clears everything held in memory when the signed-in person changes. */
export const leave = (path: string) => { window.location.assign(path); };
