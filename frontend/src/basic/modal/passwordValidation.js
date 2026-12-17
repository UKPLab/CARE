/**
 * Check a new password and its confirmation the same way everywhere a password is set in the frontend.
 * The backend checks the password content again.
 *
 * @param {string} password
 * @param {string} confirmPassword
 * @returns {string|null} i18n key of the problem, or null if the password is fine
 */
export function newPasswordError(password, confirmPassword) {
  if (password !== confirmPassword) {
    return "errors.validation.auth.passwordsDoNotMatch";
  }
  const hasInvalidCharacter = [...(password || "")].some((c) => {
    const codePoint = c.codePointAt(0) || 0;
    return codePoint <= 31 || codePoint === 127 || codePoint > 0xFFFF;
  });
  if (/^\s*$/.test(password || "") || hasInvalidCharacter) {
    return "errors.validation.auth.passwordInvalidChars";
  }
  return null;
}
