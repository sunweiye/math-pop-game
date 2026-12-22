import ts from 'typescript';

/**
 * Keep the project's standard library for tuple indexing while excluding
 * ambient package globals from the isolated model contract checks.
 */
export function modelOptions(): ts.CompilerOptions {
  const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile);
  if (config.error) {
    throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
  }
  const project = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd());
  const [error] = project.errors;
  if (error) {
    throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  }
  return { ...project.options, types: [] };
}
