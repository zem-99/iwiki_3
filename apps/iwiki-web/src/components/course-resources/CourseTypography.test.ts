import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from '@vue/compiler-sfc';
import postcss from 'postcss';

function styles(name: string) {
  const { descriptor } = parse(readFileSync(`apps/iwiki-web/src/components/course-resources/${name}.vue`, 'utf8'));
  assert.ok(descriptor.styles.every(style => style.scoped), 'course type changes must not affect native documents');
  return postcss.parse(descriptor.styles.map(style => style.content).join('\n'));
}
function declarations(name: string, selector: string) {
  const values: Record<string,string> = {};
  styles(name).walkRules(selector, rule => {
    if (rule.parent?.type !== 'root') return;
    rule.walkDecls(declaration => { values[declaration.prop] = declaration.value; });
  });
  return values;
}

test('course content has a bounded title, section, group and body type scale', () => {
  const root = declarations('CourseDocumentContent', '.course-document');
  assert.equal(root['--course-title-size'], '32px');
  assert.equal(root['--course-section-size'], '22px');
  assert.equal(root['--course-group-size'], '18px');
  assert.equal(root['--course-body-size'], '15px');
  assert.equal(root['--course-aux-size'], '13px');
  for (const [selector, token] of [['.course-document h1','title'], ['.course-document h2','section'], ['.course-document__group h3','group']]) {
    assert.equal(declarations('CourseDocumentContent', selector)['font-size'], `var(--course-${token}-size)`);
  }
  styles('CourseDocumentContent').walkDecls('font-size', declaration => {
    if (/^\d+px$/.test(declaration.value)) assert.ok(parseInt(declaration.value) <= 32, 'a breakpoint must not restore oversized headings');
  });
});

test('course filters fit the content column and keep readable mobile controls', () => {
  const filter = declarations('CourseDocumentContent', '.course-document__filters');
  assert.equal(filter.display, 'grid');
  assert.match(filter['grid-template-columns'], /auto-fit.*min\(100%,\s*180px\)/);
  assert.equal(filter.gap, '12px');
  assert.equal(declarations('CourseDocumentContent', '.course-document__filters select').width, '100%');
  const mobile = styles('CourseDocumentContent').toString().split('@media(max-width:600px)').slice(1).join('\n');
  assert.match(mobile, /\.course-document__filters select\s*\{[^}]*min-height:\s*44px/);
  assert.doesNotMatch(mobile, /max-width:\s*70%|width:\s*205px/);
});

test('private preview inherits a readable local body size without changing shared viewer styles', () => {
  const css = styles('CourseOriginalPreview').toString();
  // 预览是内容本体，不是带大标题的「区块」：没有 h2，只有安静的标签行 + 内联状态
  assert.equal(declarations('CourseOriginalPreview', '.course-original-preview')['font-size'], '15px');
  assert.equal(declarations('CourseOriginalPreview', '.course-original-preview h2')['font-size'], undefined);
  assert.match(css, /\.course-original-preview__label\b/);
  assert.match(css, /\.course-original-preview__state\b/);
  styles('CourseOriginalPreview').walkRules(rule => assert.ok(rule.selector.startsWith('.course-original-preview')));
});
