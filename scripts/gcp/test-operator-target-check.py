"""Pin the operator target cross-check at the repository level.

The operator target is resolved from three sources (database admin
extension, live elevate-operator.conf, PARIS env value). These tests pin
the two repository-side invariants that make disagreement impossible to
miss: the composed dialplan has exactly one digit-0 entry, and the
checked-in operator file mirrors the generator's output for admin 100.
"""
import importlib.util
import re
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
ASTERISK = ROOT / 'infra' / 'pbx' / 'asterisk'


def load_script(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


repair = load_script('repair-paris-settings')
voicemail = load_script('configure-owned-voicemail')


def composed_lines(path, seen=None):
    """extensions.conf with its local #includes resolved, in order.

    Includes generated at runtime (provisioner device routes, PARIS inbound)
    do not exist in the repository and contribute nothing here; the checked-in
    files are what this test pins.
    """
    seen = set() if seen is None else seen
    resolved = path.resolve()
    if resolved in seen:
        return []
    seen.add(resolved)
    lines = []
    for line in path.read_text().splitlines():
        match = re.fullmatch(r'#(?:try)?include\s+"?([^"\s]+)"?', line.strip())
        if match:
            target = ASTERISK / match.group(1)
            if target.is_file():
                lines += composed_lines(target, seen)
            continue
        lines.append(line)
    return lines


def extensions_in_context(lines, context):
    """(extension, line) pairs defined under one [context] header."""
    current = None
    found = []
    for line in lines:
        header = re.fullmatch(r'\[([^\]]+)\]', line.strip())
        if header:
            current = header.group(1)
            continue
        match = re.fullmatch(r'exten\s*=>\s*([^,]+),.*', line.strip())
        if match and current == context:
            found.append((match.group(1).strip(), line.strip()))
    return found


class OperatorTargetCheckTests(unittest.TestCase):
    def test_composed_internal_context_has_exactly_one_digit_zero_entry(self):
        lines = composed_lines(ASTERISK / 'extensions.conf')
        internal = extensions_in_context(lines, 'internal')
        zeros = [line for extension, line in internal if extension == '0']
        self.assertEqual(len(zeros), 1, zeros)
        self.assertEqual(zeros[0], 'exten => 0,1,Gosub(elevate-operator,s,1)')
        self.assertTrue(any(extension == '_X.' for extension, _ in internal))

    def test_operator_file_owns_only_the_subroutine_never_a_second_entry(self):
        text = (ASTERISK / 'elevate-operator.conf').read_text()
        self.assertNotIn('\n[internal]\n', text)
        self.assertEqual([line for _, line in extensions_in_context(text.splitlines(), 'internal')], [])
        self.assertEqual([line for _, line in extensions_in_context(text.splitlines(), 'elevate-operator')][0][:len('exten => s,1,GotoIf')],
                         'exten => s,1,GotoIf')

    def test_checked_in_operator_file_mirrors_the_generator_for_admin_100(self):
        checked_in = (ASTERISK / 'elevate-operator.conf').read_text()
        generated = voicemail.operator_template('100')
        self.assertEqual(repair.operator_target(checked_in), '100')
        self.assertEqual(repair.operator_target(generated), '100')
        self.assertEqual(repair.check_operator_target('100', checked_in, '100'), '100')
        # The checked-in copy may carry a longer header comment, but the
        # [elevate-operator] section it ships must be byte-identical to the
        # generator's output for the same admin extension.
        section = lambda text: text[text.index('\n[elevate-operator]\n'):]
        self.assertEqual(section(checked_in), section(generated))

    def test_generator_and_repair_agree_on_the_operator_target(self):
        for admin in ['0', '100', '123']:
            generated = voicemail.operator_template(admin)
            self.assertEqual(repair.operator_target(generated), admin)
            self.assertEqual(repair.check_operator_target(admin, generated, admin), admin)
        with self.assertRaisesRegex(ValueError, 'PARIS_OPERATOR_TARGET_MISMATCH'):
            repair.check_operator_target('100', voicemail.operator_template('101'), '100')


if __name__ == '__main__':
    unittest.main()
