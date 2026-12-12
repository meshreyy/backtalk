import io
import json
import unittest
import zipfile
from unittest.mock import Mock

from backtalk.resumes import extract_projects, project_profile, resume_text
from backtalk.sessions import Sessions


class ResumeTests(unittest.TestCase):
    def test_text_and_docx_parsing(self):
        self.assertEqual(resume_text(b"  Backtalk: voice interviews  ", "txt"), "Backtalk: voice interviews")
        document = io.BytesIO()
        with zipfile.ZipFile(document, "w") as archive:
            archive.writestr("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Backtalk project</w:t></w:r></w:p></w:body></w:document>')
        self.assertEqual(resume_text(document.getvalue(), "docx"), "Backtalk project")

    def test_empty_corrupt_and_unsupported_files(self):
        for data, kind in [(b"", "txt"), (b" ", "txt"), (b"bad", "pdf"), (b"bad", "docx"), (b"bad", "exe")]:
            with self.subTest(kind=kind), self.assertRaises(ValueError):
                resume_text(data, kind)

    def test_pdf_without_text_requires_ocr(self):
        from pypdf import PdfWriter
        writer = PdfWriter()
        writer.add_blank_page(width=300, height=300)
        data = io.BytesIO()
        writer.write(data)
        with self.assertRaisesRegex(ValueError, "OCR"):
            resume_text(data.getvalue(), "pdf")

    def test_text_pdf_extraction(self):
        from pypdf import PdfWriter
        from pypdf.generic import DictionaryObject, NameObject, DecodedStreamObject
        writer = PdfWriter()
        page = writer.add_blank_page(width=300, height=300)
        font = DictionaryObject({NameObject("/Type"): NameObject("/Font"),
                                 NameObject("/Subtype"): NameObject("/Type1"),
                                 NameObject("/BaseFont"): NameObject("/Helvetica")})
        page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"):
            DictionaryObject({NameObject("/F1"): writer._add_object(font)})})
        content = DecodedStreamObject()
        content.set_data(b"BT /F1 12 Tf 20 250 Td (Built Backtalk using Python.) Tj ET")
        page[NameObject("/Contents")] = writer._add_object(content)
        data = io.BytesIO()
        writer.write(data)
        self.assertIn("Built Backtalk using Python.", resume_text(data.getvalue(), "pdf"))

    def test_drafts_must_have_real_source_excerpt(self):
        draft = {"name": "Backtalk", "goal": "Voice practice", "role": "", "source_excerpt": "Built Backtalk with Python."}
        model = Mock()
        model.respond.return_value = json.dumps({"projects": [draft]})
        result = extract_projects("Projects\nBuilt Backtalk with Python.", model)
        self.assertEqual(result[0]["role"], "")
        self.assertIn("untrusted", model.respond.call_args[0][0])
        with self.assertRaises(RuntimeError):
            extract_projects("An unrelated resume", model)
        model.respond.return_value = '{"projects":[]}'
        self.assertEqual(extract_projects("No projects listed", model), [])
        model.respond.return_value = 'not json'
        with self.assertRaises(RuntimeError):
            extract_projects("Resume", model)

    def test_each_session_owns_reviewed_profile(self):
        model = Mock()
        model.respond.return_value = "Which part did you build?"
        sessions = Sessions(None, model)
        draft = project_profile({"name": "Backtalk", "goal": "Voice interviews"})
        first = sessions.start(draft)["session_id"]
        draft["name"] = "Changed outside session"
        second = sessions.start(project_profile({"name": "Inventory", "goal": "Track stock"}))["session_id"]
        self.assertEqual(sessions.entries[first]["interview"].profile["name"], "Backtalk")
        model.respond.side_effect = lambda instructions, messages: (
            '{"intent":"answer"}' if "Classify the candidate's latest utterance" in instructions
            else "Which part did you build?")
        sessions.answer(second, "answer1", "I built stock tracking.")
        model.respond.side_effect = None
        model.respond.return_value = "Which part did you build?"
        context = json.loads(model.respond.call_args[0][1][0]["content"].split("\n", 1)[1])
        self.assertEqual(context["project_profile"]["name"], "Inventory")
        self.assertNotIn("Backtalk", json.dumps(context))
        with self.assertRaises(ValueError):
            project_profile(None)
        with self.assertRaises(ValueError):
            project_profile({"name": "Missing description"})

    def test_line_references_copy_actual_resume_and_normalize_fields(self):
        model = Mock()
        model.respond.return_value = json.dumps({"projects": [{
            "name": "Backtalk", "goal": "Voice practice", "role": None,
            "architecture": ["Python", "Browser audio"], "source_lines": [2, 3]}]})
        result = extract_projects("Projects\nBacktalk\nBuilt voice practice in Python.", model)
        self.assertEqual(result[0]["source_excerpt"], "Backtalk\nBuilt voice practice in Python.")
        self.assertEqual(result[0]["role"], "")
        self.assertEqual(result[0]["architecture"], "Python\nBrowser audio")

    def test_recovers_evidence_from_name_and_keeps_valid_drafts(self):
        model = Mock()
        model.respond.return_value = json.dumps({"projects": [
            {"name": "Backtalk", "goal": "Practice", "source_excerpt": "An AI paraphrase"},
            {"name": "Imaginary project", "goal": "Invented", "source_lines": [1]}]})
        result = extract_projects("Backtalk\nVoice practice using Python.", model, with_warnings=True)
        self.assertEqual(len(result["projects"]), 1)
        self.assertEqual(result["projects"][0]["source_excerpt"], "Backtalk\nVoice practice using Python.")
        self.assertIn("Skipped 1", result["warnings"][0])

    def test_invalid_json_has_specific_error(self):
        model = Mock()
        model.respond.return_value = "not json"
        with self.assertRaisesRegex(RuntimeError, "valid project JSON"):
            extract_projects("Backtalk", model)

    def test_harmless_pdf_typography_differences(self):
        model = Mock()
        model.respond.return_value = json.dumps({"projects": [{"name": "Backtalk", "goal": "Practice",
            "source_excerpt": "Backtalk - voice interviews"}]})
        result = extract_projects("Backtalk — voice interviews", model)
        self.assertEqual(result[0]["name"], "Backtalk")


if __name__ == "__main__":
    unittest.main()
