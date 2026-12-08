// Jest transform for the ESM-only packages the suites load (Nest 12): compiles them to CommonJS, so Jest's CommonJS
// runtime can require them on any supported Node, without --experimental-vm-modules. ts-jest does the same for
// JavaScript, but leaves a file that reads import.meta as ESM; this one rewrites import.meta.url to the file's own URL
// first, the only import.meta these packages read. jest's transformIgnorePatterns name the packages it gets.
const crypto = require('node:crypto');
const ts = require('typescript');

const compilerOptions = {
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2022,
  allowJs: true,
  esModuleInterop: true,
  inlineSourceMap: true,
};

module.exports = {
  process(sourceText, sourcePath) {
    const source = sourceText.replace(/\bimport\.meta\.url\b/g, "require('node:url').pathToFileURL(__filename).href");
    const { outputText } = ts.transpileModule(source, { fileName: sourcePath, compilerOptions });
    return { code: outputText };
  },
  getCacheKey(sourceText, sourcePath) {
    return crypto
      .createHash('sha256')
      .update(ts.version)
      .update('\0')
      .update(sourcePath)
      .update('\0')
      .update(sourceText)
      .digest('hex');
  },
};
