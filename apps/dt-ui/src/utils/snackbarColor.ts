/**
 * The colour a snackbar shows: only a warning and an error have one, since green would read as "safe"
 * (docs/architecture/frontend/DESIGN_LANGUAGE.md, Status marks).
 */
export function snackbarColor(color: string | undefined): string | undefined {
  return color === 'success' || color === 'info' ? undefined : color
}
