// @vitest-environment node
import { themeStyles } from '../../fixtures/games/number-queue/game-styles';
import { globSync, readFileSync } from 'node:fs';
import postcss from 'postcss';
import ts from 'typescript';
import { expect, test } from 'vitest';
import { parse, type SFCTemplateBlock } from 'vue/compiler-sfc';

type TemplateNodes = NonNullable<SFCTemplateBlock['ast']>['children'];

test('inline SVG paint comes from inherited color, a local variable or a track pattern', () => {
  const paint = /^(?:currentColor|none|var\(--[\w-]+\)|url\(#[\w.-]+\))$/;
  function checkBinding(source: string, location: string) {
    const ast = ts.createSourceFile('paint.ts', source, ts.ScriptTarget.Latest);
    function inspectValue(node: ts.Node) {
      if (ts.isConditionalExpression(node)) {
        inspectValue(node.whenTrue);
        inspectValue(node.whenFalse);
        return;
      }
      if (ts.isStringLiteralLike(node)) {
        expect.soft(node.text, location).toMatch(paint);
      }
      if (ts.isTemplateExpression(node)) {
        const value =
          node.head.text + node.templateSpans.map((part) => 'id' + part.literal.text).join('');
        expect.soft(value, location).toMatch(paint);
      }
      ts.forEachChild(node, inspectValue);
    }
    inspectValue(ast);
  }
  function inspect(nodes: TemplateNodes, file: string, insideSvg: boolean) {
    for (const node of nodes) {
      if (!('tag' in node)) {
        continue;
      }
      const isSvg = insideSvg || node.tag === 'svg';
      if (isSvg) {
        for (const prop of node.props) {
          if ('value' in prop && (prop.name === 'fill' || prop.name === 'stroke')) {
            expect.soft(prop.value?.content, file + ': ' + prop.loc.source).toMatch(paint);
          }
          if (
            prop.name === 'bind' &&
            'arg' in prop &&
            /^(fill|stroke)$/.test(prop.arg?.loc.source ?? '')
          ) {
            checkBinding(prop.exp?.loc.source ?? '', file + ': ' + prop.loc.source);
          }
        }
      }
      inspect(node.children, file, isSvg);
    }
  }
  for (const file of globSync('src/**/*.vue')) {
    const { descriptor, errors } = parse(readFileSync(file, 'utf8'));
    expect(errors).toEqual([]);
    inspect(descriptor.template?.ast?.children ?? [], file, false);
  }
});

test('theme feedback pairs each foreground with its normal and forced-colors paint', () => {
  const css = postcss.parse(themeStyles);
  function values(selector: string, property: string, forced = false) {
    const matches: string[] = [];
    css.walkRules((rule) => {
      const parent = rule.parent;
      const isForced =
        parent?.type === 'atrule' &&
        parent.name === 'media' &&
        parent.params === '(forced-colors: active)';
      if (rule.selectors.includes(selector) && (forced ? isForced : parent?.type === 'root')) {
        rule.walkDecls(property, (declaration) => {
          matches.push(declaration.value);
        });
      }
    });
    return matches;
  }
  for (const scope of ['.nq-theme', '.theme-choices']) {
    expect(values(scope, '--nq-theme-ready')).toEqual(['#246746']);
    expect(values(scope, '--nq-icon-contrast')).toEqual(['white']);
    expect(values(scope, '--nq-icon-contrast', true)).toEqual(['Canvas']);
  }
  const danger = '.theme-endpoint > .theme-danger';
  for (const [selector, color] of [
    ['.theme-choice-check', 'var(--nq-theme-ready)'],
    ['.theme-state > svg', 'var(--nq-theme-ready)'],
    ['.nq-theme .fall-marker', 'var(--nq-fall-danger)'],
    [danger, 'var(--nq-theme-error)'],
  ] as const) {
    expect(values(selector, 'color')).toEqual([color]);
    expect(values(selector, 'color', true)).toEqual(['CanvasText']);
  }
  expect(values(danger, 'opacity')).toEqual(['var(--danger)']);
  expect(values(danger + ' ellipse', 'fill', true)).toEqual(['Canvas']);
  expect(values(danger + ' ellipse', 'stroke', true)).toEqual(['currentColor']);
  const arrows = '.nq-theme .speed-arrows';
  expect(values(arrows, 'color')).toEqual(['#ffcb45']);
  expect(values(arrows, 'fill')).toEqual(['currentColor']);
  expect(values(arrows, '--nq-speed-outline')).toEqual(['#653809']);
  expect(values(arrows, 'stroke')).toEqual(['var(--nq-speed-outline)']);
  expect(values(arrows, 'color', true)).toEqual(['Canvas']);
  expect(values(arrows, '--nq-speed-outline', true)).toEqual(['CanvasText']);
});
