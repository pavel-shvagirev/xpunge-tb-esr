import unittest

from tools.guard import check_paths, validate_message


class GuardTest(unittest.TestCase):
    def test_message(self):
        validate_message(
            "fix(imap): wait for synchronization\n\nDo not replay deletion."
        )
        validate_message("docs: " + "a" * 74)
        for value in [
            "bad",
            "feat: x\nbody",
            "fix: x\n\n" + "a" * 81,
            "fix: " + "界" * 38,
        ]:
            with self.assertRaises(SystemExit):
                validate_message(value)

    def test_files(self):
        check_paths(["tests/native.test.mjs"])
        for value in ["dir/.env.dev", "test.p12", "dist/mail.xpi", "mail.eml"]:
            with self.assertRaises(SystemExit):
                check_paths([value])
