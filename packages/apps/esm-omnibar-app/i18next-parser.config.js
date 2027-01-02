module.exports = {
  ...require('../../../tools/i18next-parser.config.js'),
  // The slash commands' labels, descriptions and aliases are read by id with translateFrom, so no t()
  // call names them; they're kept rather than dropped.
  keepRemoved: [/(^|:)omnibarCommand(\.|$)/],
};
