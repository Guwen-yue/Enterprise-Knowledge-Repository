const ts = require('typescript');
// Node 22 can require Nest's ESM dependencies; Jest's VM needs an explicit transform.
module.exports = {
  process(sourceText, sourcePath) {
    return { code: ts.transpileModule(sourceText, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
      fileName: sourcePath,
    }).outputText };
  },
};
