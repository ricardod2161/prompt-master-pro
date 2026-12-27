/** Validate the URL shape only. The server must still match the revocable public token. */
export function isValidTableToken(value: unknown): value is string {
  return typeof value === "string" && value.length >= 16 && value.length <= 128 && !/[^A-Za-z0-9_-]/.test(value);
}
