import ts from 'typescript';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = fileURLToPath(new URL('../', import.meta.url));
const internal =
  /\b(?:[QDW]-\d{2,}|DECISIONS\s+[A-Z]-\d+|docs\/[\w./-]+\.md|approved provisionally|not decided yet|policy pending|installer milestone|[Ss]chema v(?:ersion)?\b|set SUPPORT_CONTACT|TODO:|FIXME:)/;

// Parse literals and JSX text only. Engineering comments and tests may cite design decisions.
function check(dir) {
  for (const item of readdirSync(join(base, dir), { withFileTypes: true })) {
    const file = join(dir, item.name);
    if (item.isDirectory()) {
      if (!['test', '__tests__', 'review', 'fixtures'].includes(item.name)) check(file);
      continue;
    }
    if (!/\.tsx?$/.test(file) || /\.(test|spec|d)\.tsx?$/.test(file)) continue;
    const source = ts.createSourceFile(
      file,
      readFileSync(join(base, file), 'utf8'),
      ts.ScriptTarget.Latest,
    );
    function visit(node) {
      if (
        (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) &&
        internal.test(node.text)
      ) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        console.error(file + ':' + (line + 1) + ' — remove internal references from client copy.');
        process.exitCode = 1;
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
}
for (const dir of [
  'src',
  'electron/main',
  'electron/preload',
  '../../packages/contracts/src',
  '../../packages/domain/src',
])
  check(dir);
