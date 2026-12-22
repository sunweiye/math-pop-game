import ts from 'typescript';
import { JSDOM } from 'jsdom';
import { parse } from '@vue/compiler-sfc';
import { readFileSync, readdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const files = [];
/**
 * Append project files for subsequent host-language and embedded-code checks.
 *
 * @param {string} directory - Directory to traverse recursively.
 */
function collect(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) {
      collect(file);
    } else {
      files.push(file);
    }
  }
}
for (const directory of ['src', 'tests', 'scripts']) {
  collect(join(root, directory));
}
files.push(join(root, 'index.html'));
for (const name of readdirSync(root)) {
  if (/\.config\.[cm]?[jt]s$/.test(name)) {
    files.push(join(root, name));
  }
}
const snippets = [];
const errors = [];
/**
 * Save an extracted program together with its original diagnostic location.
 *
 * @param {string} file - Absolute host file path.
 * @param {number} line - One-based line number in the host file.
 * @param {string} code - JavaScript to check in isolation.
 */
function add(file, line, code) {
  snippets.push({ file: relative(root, file), line, code });
}
/**
 * Find executable strings in a script without running the code under inspection.
 *
 * @param {string} file - Host path used to resolve local declarations and report failures.
 * @param {string} text - Source file or extracted Vue script block.
 * @param {number} [lineOffset=0] - Lines preceding the script block in the host file.
 */
function inspectScript(file, text, lineOffset = 0) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  let checker;
  /**
   * Resolve the binding in this source file, including the value behind a shorthand property.
   *
   * @param {import('typescript').Identifier} node - Name at the use site.
   * @returns {import('typescript').Declaration | undefined} Local value declaration, if resolved.
   */
  function declarationFor(node) {
    checker ??= ts
      .createProgram(
        [file],
        { allowJs: true, noLib: true, noResolve: true },
        {
          ...ts.createCompilerHost({}),
          getSourceFile: (name) => (name === file ? source : undefined),
        },
      )
      .getTypeChecker();
    const symbol = ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : checker.getSymbolAtLocation(node);
    return symbol?.valueDeclaration;
  }
  /**
   * Check whether normal file lint already covers a referenced function declaration.
   *
   * @param {import('typescript').Node} node - Candidate reference.
   * @returns {boolean} Whether the identifier resolves to a function declaration.
   */
  function isLocalFunction(node) {
    return ts.isIdentifier(node) && ts.isFunctionDeclaration(declarationFor(node) ?? {});
  }
  /**
   * Recognize only the installation probe's two forwarding sites. Their callers supply
   * the executable strings, so inspecting the forwarding parameter again would double count.
   *
   * @param {import('typescript').Node} node - Argument or shorthand identifier at the sink.
   * @returns {boolean} Whether this use forwards a previously inspected expression.
   */
  function isForwardedParameter(node) {
    if (!ts.isIdentifier(node) || relative(root, file) !== 'scripts/manual/install-check.mjs') {
      return false;
    }
    const declaration = declarationFor(node);
    if (
      !declaration ||
      !ts.isParameter(declaration) ||
      declaration.name.getText(source) !== 'expression'
    ) {
      return false;
    }
    const arrow = declaration.parent;
    const owner = arrow.parent;
    if (!ts.isArrowFunction(arrow) || !ts.isVariableDeclaration(owner)) {
      return false;
    }
    if (owner.name.getText(source) === 'wait') {
      return (
        ts.isCallExpression(node.parent) &&
        ts.isIdentifier(node.parent.expression) &&
        node.parent.expression.text === 'evaluate'
      );
    }
    if (
      owner.name.getText(source) === 'evaluate' &&
      ts.isShorthandPropertyAssignment(node.parent)
    ) {
      const call = node.parent.parent.parent;
      return (
        ts.isCallExpression(call) &&
        ts.isIdentifier(call.expression) &&
        call.expression.text === 'send' &&
        ts.isStringLiteral(call.arguments[0]) &&
        call.arguments[0].text === 'Runtime.evaluate'
      );
    }
    return false;
  }
  /**
   * Fold string literals and literal concatenation without evaluating expressions.
   *
   * @param {import('typescript').Node} node - Candidate expression.
   * @returns {string | null} Resolved text, including an empty string, or null for dynamic input.
   */
  function staticText(node) {
    if (ts.isStringLiteralLike(node)) {
      return node.text;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = staticText(node.left);
      const right = staticText(node.right);
      if (left !== null && right !== null) {
        return left + right;
      }
    }
    return null;
  }
  /**
   * Follow local initializers and trailing path arguments to identify generated script files.
   *
   * @param {import('typescript').Node} node - Destination argument of a file write.
   * @returns {boolean} Whether a recognized JavaScript or TypeScript extension was found.
   */
  function codeDestination(node) {
    const literal = staticText(node);
    if (literal !== null) {
      return /\.[cm]?[jt]sx?$/.test(literal);
    }
    if (ts.isCallExpression(node) && node.arguments.length) {
      return codeDestination(node.arguments[node.arguments.length - 1]);
    }
    if (ts.isIdentifier(node)) {
      // Resolve the actual local binding rather than matching another variable with the same name.
      const declaration = declarationFor(node);
      if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer) {
        return codeDestination(declaration.initializer);
      }
    }
    return false;
  }
  /**
   * Record an extraction error at the original host location and continue the scan.
   *
   * @param {import('typescript').Node} node - Syntax responsible for the failure.
   * @param {string} message - Reason extraction could not proceed.
   */
  function failure(node, message) {
    errors.push(
      `${relative(root, file)}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 + lineOffset}: ${message}`,
    );
  }
  /**
   * Classify executable arguments and queue the parts ordinary file lint cannot inspect.
   * Known data and already linted function bodies get syntactic placeholders.
   * Unknown interpolation is reported to avoid silently skipping generated code.
   *
   * @param {import('typescript').Node} node - Expression passed to an execution site.
   */
  function payload(node) {
    let code;
    const literal = staticText(node);
    if (literal !== null) {
      code = literal;
    } else if (ts.isTemplateExpression(node)) {
      code = node.head.text;
      for (const span of node.templateSpans) {
        const expression = span.expression;
        if (
          ts.isCallExpression(expression) &&
          expression.expression.getText(source) === 'JSON.stringify'
        ) {
          code += 'null';
        } else if (
          ts.isCallExpression(expression) &&
          ts.isPropertyAccessExpression(expression.expression) &&
          expression.expression.name.text === 'toString' &&
          isLocalFunction(expression.expression.expression)
        ) {
          // The named local function body is already checked by the ordinary file lint.
          code += 'function() {}';
        } else {
          failure(node, 'Unclassified executable template interpolation');
          return;
        }
        code += span.literal.text;
      }
    } else if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || isLocalFunction(node)) {
      return;
    } else if (isForwardedParameter(node)) {
      // These two local forwarding helpers pass their callers' already inspected strings.
      return;
    } else {
      failure(node, 'Unclassified executable expression');
      return;
    }
    add(
      file,
      source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 + lineOffset,
      code,
    );
  }
  /**
   * Walk the syntax tree for browser evaluation, generated files and protocol expressions.
   *
   * @param {import('typescript').Node} node - Current subtree root.
   */
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (
        (ts.isIdentifier(callee) && ['evaluate', 'wait'].includes(callee.text)) ||
        (ts.isPropertyAccessExpression(callee) &&
          ['evaluate', 'evaluateHandle', 'addInitScript'].includes(callee.name.text))
      ) {
        if (node.arguments[0]) {
          payload(node.arguments[0]);
        }
      }
      if (
        ts.isIdentifier(callee) &&
        ['writeFile', 'writeFileSync'].includes(callee.text) &&
        node.arguments.length >= 2 &&
        codeDestination(node.arguments[0])
      ) {
        const host = relative(root, file);
        const value = node.arguments[1];
        const isTypeProbe =
          [
            'tests/unit/games/number-queue/contracts/readonly-geometry.test.ts',
            'tests/unit/games/number-queue/contracts/difficulty-feedback-contract.test.ts',
          ].includes(host) && node.arguments[0].getText(source) === 'filename';
        let isCheckedCopy = false;
        if (
          ts.isCallExpression(value) &&
          ts.isIdentifier(value.expression) &&
          value.expression.text === 'readFileSync' &&
          value.arguments[0] &&
          ts.isIdentifier(value.arguments[0])
        ) {
          const declaration = declarationFor(value.arguments[0]);
          isCheckedCopy =
            declaration &&
            ts.isVariableDeclaration(declaration) &&
            declaration.initializer &&
            ts.isStringLiteral(declaration.initializer) &&
            files.includes(join(root, declaration.initializer.text));
        }
        if (!isTypeProbe && !isCheckedCopy) {
          payload(value);
        }
      }
      if (
        ((ts.isIdentifier(callee) && callee.text === 'send') ||
          (ts.isPropertyAccessExpression(callee) && callee.name.text === 'send')) &&
        ts.isStringLiteral(node.arguments[0]) &&
        ['Page.addScriptToEvaluateOnNewDocument', 'Runtime.evaluate'].includes(
          node.arguments[0].text,
        ) &&
        ts.isObjectLiteralExpression(node.arguments[1])
      ) {
        for (const member of node.arguments[1].properties) {
          if (
            ts.isPropertyAssignment(member) &&
            ['source', 'expression'].includes(member.name.getText(source))
          ) {
            payload(member.initializer);
          } else if (
            ts.isShorthandPropertyAssignment(member) &&
            member.name.text === 'expression'
          ) {
            payload(member.name);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}
/** Parse without running scripts or loading resources, including inside template fragments. */
function inspectHtml(file) {
  const dom = new JSDOM(readFileSync(file, 'utf8'), { includeNodeLocations: true });
  function collectScripts(root) {
    for (const element of root.querySelectorAll('*')) {
      const line = dom.nodeLocation(element)?.startLine ?? 1;
      if (element.localName === 'template' && element.content) {
        collectScripts(element.content);
      }
      if (element.localName === 'script' && !element.hasAttribute('src')) {
        const type = (element.getAttribute('type') ?? '').split(';')[0].trim().toLowerCase();
        if (['', 'module', 'text/javascript', 'application/javascript'].includes(type)) {
          add(file, line, element.textContent);
        }
      }
      for (const { name, value } of element.attributes) {
        if (name.startsWith('on') && value) {
          add(file, line, '(function(){' + value + '\n})');
        }
      }
    }
  }
  collectScripts(dom.window.document);
  dom.window.close();
}
for (const file of files) {
  if (/\.[cm]?[jt]sx?$/.test(file)) {
    inspectScript(file, readFileSync(file, 'utf8'));
  } else if (file.endsWith('.html')) {
    inspectHtml(file);
  } else if (file.endsWith('.vue')) {
    const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file });
    for (const block of [descriptor.script, descriptor.scriptSetup]) {
      if (block) {
        inspectScript(file, block.content, block.loc.start.line - 1);
      }
    }
  }
}

const temporary = mkdtempSync(join(tmpdir(), 'math-pop-control-lint-'));
try {
  const paths = snippets.map((snippet, index) => {
    const file = join(temporary, `snippet-${index}.js`);
    writeFileSync(file, snippet.code);
    return file;
  });
  if (paths.length) {
    const lint = spawnSync(
      'oxlint',
      [
        '-c',
        join(root, '.oxlintrc.json'),
        '-A',
        'all',
        '-D',
        'curly',
        '-D',
        'no-nested-ternary',
        '--format=json',
        ...paths,
      ],
      { encoding: 'utf8' },
    );
    if (lint.error) {
      errors.push(lint.error.message);
    } else {
      const report = JSON.parse(lint.stdout);
      for (const diagnostic of report.diagnostics) {
        const index = paths.indexOf(diagnostic.filename);
        const snippet = snippets[index];
        errors.push(
          `${snippet?.file ?? diagnostic.filename}:${snippet?.line ?? 1}: ${diagnostic.code ?? 'parse'}: ${diagnostic.message}`,
        );
      }
      if (lint.status !== 0 && !report.diagnostics.length) {
        errors.push(lint.stderr || 'Embedded lint did not complete');
      }
    }
  }
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
for (const error of errors) {
  console.error(error);
}
console.log(`Embedded control flow: ${snippets.length} payloads, ${errors.length} failures.`);
process.exitCode = errors.length ? 1 : 0;
