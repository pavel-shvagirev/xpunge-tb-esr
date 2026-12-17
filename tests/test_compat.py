import unittest

from tools.compat import check_flags, check_folder


class Contracts(unittest.TestCase):
    def test_signature_boundaries(self):
        for version in (153, 160, 161, 162, 163):
            arg = (
                "in boolean interactive"
                if version >= 162
                else "in nsIMsgWindow aMsgWindow"
            )
            extra = ", in boolean expunge" if version >= 161 else ""
            sample = f"""
            void compact(in nsIUrlListener listener, {arg});
            void compactAll(in nsIUrlListener listener, {arg}{extra});
            void emptyTrash(in nsIUrlListener listener);
            void deleteMessages(in Array<nsIMsgDBHdr> messages, {arg},
                in boolean deleteStorage, in boolean isMove,
                in nsIMsgCopyServiceListener listener, in boolean allowUndo);
            """
            check_folder(sample, version)
            for modified in (
                sample.replace("compactAll", "obsolete"),
                sample.replace("deleteStorage", "isMove"),
                sample.replace("nsIUrlListener", "boolean"),
            ):
                with self.assertRaises(ValueError):
                    check_folder(modified, version)

    def test_queue_is_part_of_the_mask(self):
        sample = "const T SpecialUse = Inbox|Drafts|Trash|SentMail|Templates|Junk|Archive|Queue;"
        check_flags(sample)
        with self.assertRaises(ValueError):
            check_flags(sample.replace("|Queue", ""))
