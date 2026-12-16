/**
 * Removes the trailing slash from a path
 *
 * @param {string} path - The path to remove the trailing slash from
 * @returns {string} The path without a trailing slash
 */
exports.removeTrailingSlash = (path) => {
  const i = path.length - 1;
  return path[i] === '/' ? exports.removeTrailingSlash(path.slice(0, i)) : path;
};

/**
 * Maps an environment name to the environment the app shell runs in. Accepts `prod` and `dev` as aliases.
 * An unset value is `production`; an unknown one is `production` with a warning.
 *
 * @param {string} [name]
 * @returns {"production" | "development" | "test"}
 */
exports.normalizeEnvironment = (name) => {
  switch (name || 'production') {
    case 'production':
    case 'prod':
      return 'production';
    case 'development':
    case 'dev':
      return 'development';
    case 'test':
      return 'test';
    default:
      console.warn(`Unknown environment "${name}", defaulting to "production".`);
      return 'production';
  }
};

/**
 * Left-pads a number to ensure it is exactly two characters
 *
 * @param {string | number} num - The number to pad
 * @returns {string} The number as a string, padded to two places
 */
const padToTwoDigits = (num) => {
  return num.toString().padStart(2, '0');
};

exports.getTimestamp = () => {
  const today = new Date();
  const dd = padToTwoDigits;
  return `${today.getFullYear()}${dd(today.getMonth() + 1)}${dd(today.getDate())}`;
};
