"""Generate a date-independent navigation test in a disposable desktop checkout."""
from pathlib import Path
import sys

directory = Path(sys.argv[1]) / 'apps/desktop/tests/e2e'
source = (directory / 'period-picker.spec.ts').read_text(encoding='utf8')
single = "    await calendar.getByRole('button', { name: 'Previous month' }).click();"
pos = source.index(single, source.index("await choose('From'"))
step = """    for (let i = 0; i < 120; i++) {
      if (await calendar.getByRole('button', { name: '2026-10-01', exact: true }).count()) break;
      await calendar.getByRole('button', { name: 'Previous month' }).click();
    }"""
updated = source[:pos] + step + source[pos + len(single):]
updated = updated.replace('i < 24 &&', 'i < 120 &&')
assert source.count('expect(') == updated.count('expect(')
(directory / 'fixture-period.spec.ts').write_text(updated, encoding='utf8')
