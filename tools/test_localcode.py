import contextlib
import io
import json
import runpy
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

tool = runpy.run_path(str(Path(__file__).with_name("localcode")))
run = tool["run"]


def edit(old, new):
    return json.dumps({"edits": [{"old": old, "new": new}]})


class LocalCodeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.enterContext(contextlib.chdir(temp.name))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        self.enterContext(contextlib.redirect_stderr(io.StringIO()))
        self.target = Path("src/code.py")
        self.target.parent.mkdir()
        self.target.write_bytes(b"value = 1\r\n")
        self.args = SimpleNamespace(target=str(self.target), context=[], fixture=[],
                                    output=Path("result.patch"), check=None, model="test", task="change value")
        self.generate = Mock(return_value=edit("value = 1", "value = 2"))
        self.enterContext(patch.dict(run.__globals__, generate=self.generate))

    def test_patch_preserves_original_and_crlf(self):
        run(self.args)
        self.assertEqual(self.target.read_bytes(), b"value = 1\r\n")
        subprocess.run(["git", "apply", str(self.args.output)], check=True)
        self.assertEqual(self.target.read_bytes(), b"value = 2\r\n")

    def test_rejects_ambiguous_and_overlapping_edits(self):
        for old in ("a", "", "missing", "aa"):
            with self.assertRaises(ValueError):
                tool["apply_edits"]("aaa", edit(old, "x"))
        self.assertEqual(tool["apply_edits"]("", edit("", "new")), "new")

    def test_stops_after_two_invalid_attempts(self):
        self.generate.return_value = "bad json"
        with self.assertRaisesRegex(ValueError, "two attempts"):
            run(self.args)
        self.assertEqual(self.generate.call_count, 2)
        self.assertFalse(self.args.output.exists())

    def test_concurrent_change(self):
        def change(*args):
            self.target.write_text("new work")
            return edit("1", "2")
        self.generate.side_effect = change
        with self.assertRaisesRegex(ValueError, "changed"):
            run(self.args)
        self.assertEqual(self.target.read_text(), "new work")
        self.assertFalse(self.args.output.exists())

    def test_refuses_symlink_and_parent_paths(self):
        Path("link").symlink_to(self.target)
        for name in ["link", "../other", "/etc/passwd", "src/../link"]:
            with self.assertRaises(ValueError):
                tool["read_file"](name)

    def test_existing_patch_is_not_overwritten(self):
        self.args.output.write_text("original")
        with self.assertRaises(FileExistsError):
            run(self.args)
        self.assertEqual(self.args.output.read_text(), "original")

    def test_isolated_check_and_retry_from_original(self):
        Path("private").write_text("do not share")
        Path("verify.py").write_text("""
import os, pathlib, socket
from src.code import value
assert not pathlib.Path("private").exists()
assert not os.environ.get("LOCALCODE_TEST_SECRET")
assert socket.if_nameindex() == [(1, 'lo')]
try:
    pathlib.Path("src/code.py").write_text("overwritten")
except OSError:
    pass
else:
    raise AssertionError("writable target")
assert value == 3, "expected three"
""")
        self.args.fixture = ["verify.py"]
        self.args.check = ["python3", "verify.py"]
        self.generate.side_effect = [edit("1", "2"), edit("1", "3")]
        with patch.dict("os.environ", LOCALCODE_TEST_SECRET="private"):
            run(self.args)
        first, second = [call.args[1] for call in self.generate.call_args_list]
        self.assertNotIn("expected three", first)
        self.assertIn("expected three", second)
        self.assertIn("+value = 3", self.args.output.read_text())
        self.assertEqual(self.target.read_text(), "value = 1\n")

    def test_failed_checks_never_publish(self):
        self.args.check = ["false"]
        with self.assertRaisesRegex(ValueError, "two attempts"):
            run(self.args)
        self.assertEqual(self.generate.call_count, 2)
        self.assertFalse(self.args.output.exists())


    def agent(self, *actions):
        subprocess.run(['git', 'init', '-q'], check=True)
        subprocess.run(['git', '-c', 'core.autocrlf=false', 'add', 'src'], check=True)
        self.args.scope = ['src']
        self.args.steps = len(actions)
        self.args.nuget_cache = False
        self.args.check = ['python3', 'verify.py']
        self.args.fixture = ['verify.py']
        self.generate.side_effect = [json.dumps(a) for a in actions]
        tool['run_agent'](self.args)

    def test_agent_investigates_and_repairs_failed_check(self):
        Path('src/other.py').write_text('other = 1\n')
        Path('verify.py').write_text('from src.code import value\nfrom src.other import other\n'
                                     'assert value + other == 7, "expected seven"\n')
        self.agent(dict(action='search', query='value'),
                   dict(action='read', path='src/code.py'),
                   dict(action='edit', path='src/code.py', edits=[dict(old='1', new='2')]),
                   dict(action='finish'),
                   dict(action='read', path='src/other.py'),
                   dict(action='edit', path='src/other.py', edits=[dict(old='1', new='5')]),
                   dict(action='finish'))
        prompts = [call.args[1] for call in self.generate.call_args_list]
        self.assertIn('src/code.py:1:', prompts[1])
        self.assertNotIn('expected seven', prompts[3])
        self.assertIn('expected seven', prompts[4])
        self.assertEqual(self.target.read_bytes(), b'value = 1\r\n')
        subprocess.run(['git', 'apply', str(self.args.output)], check=True)
        self.assertEqual(self.target.read_bytes(), b'value = 2\r\n')
        self.assertEqual(Path('src/other.py').read_text(), 'other = 5\n')

    def test_agent_scope_and_limit(self):
        Path('verify.py').write_text('raise AssertionError')
        Path('src/private.py').symlink_to('../verify.py')
        Path('src/appsettings.json').write_text('private')
        Path('src/test.py').write_text('test = 1')
        self.args.context = ['src/test.py']
        with self.assertRaisesRegex(ValueError, 'Step limit'):
            self.agent(dict(action='read', path='../outside'),
                       dict(action='read', path='src/test.py'),
                       dict(action='edit', path='src/test.py', edits=[dict(old='1',new='2')]),
                       dict(action='edit', path='src/code.py', edits=[dict(old='1',new='2')]),
                       dict(action='finish'))
        prompt = self.generate.call_args_list[-1].args[1]
        for value in ['appsettings', 'private.py', 'verify.py']:
            self.assertNotIn(value, prompt)
        self.assertIn('outside editable scope', prompt)
        self.assertIn('Read the file', prompt)
        self.assertFalse(self.args.output.exists())

    def test_agent_rechecks_edits_after_success(self):
        Path('verify.py').write_text('from src.code import value\nassert value == 2')
        with self.assertRaisesRegex(ValueError, 'Step limit'):
            self.agent(dict(action='read', path='src/code.py'),
                       dict(action='edit', path='src/code.py', edits=[dict(old='1', new='2')]),
                       dict(action='check'),
                       dict(action='edit', path='src/code.py', edits=[dict(old='2', new='3')]),
                       dict(action='finish'))
        self.assertFalse(self.args.output.exists())

    def test_agent_failed_check_never_publishes(self):
        Path('verify.py').write_text('raise AssertionError')
        with self.assertRaisesRegex(ValueError, 'Step limit'):
            self.agent(dict(action='read', path='src/code.py'),
                       dict(action='edit', path='src/code.py', edits=[dict(old='1', new='2')]),
                       dict(action='finish'))
        self.assertFalse(self.args.output.exists())


if __name__ == "__main__":
    unittest.main()
