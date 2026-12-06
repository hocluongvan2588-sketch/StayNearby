/**
 * The `?next=` return path used by `/login` and `/register`.
 *
 * Only a same-origin path is accepted. `//host` and `/\host` also start with a
 * slash but browsers resolve them as protocol-relative URLs, so accepting them
 * would turn the sign-in pages into an open redirect.
 */
export function resolveNextPath(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return '';
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '';
  return value;
}
