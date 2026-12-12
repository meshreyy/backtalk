import unittest
from unittest.mock import patch
import json
import io
import urllib.error

from backtalk.core import Interview
from backtalk.providers import DemoModel, GroqModel, OpenAIModel


class InterviewTests(unittest.TestCase):
    def setUp(self):
        self.session = Interview({"name": "Test", "goal": "Practice", "role": "Builder"}, DemoModel(), limit=2)

    def test_full_session_and_followup_uses_answer(self):
        first = self.session.question()
        self.assertEqual(first, self.session.question())
        self.session.answer("I built a queue.")
        self.assertIn("I built a queue.", self.session.question())
        self.session.answer("To buffer traffic.")
        self.assertTrue(self.session.complete)
        with self.assertRaises(ValueError):
            self.session.question()

    def test_failure_preserves_state_for_retry(self):
        self.session.model = unittest.mock.Mock()
        self.session.model.respond.side_effect = [RuntimeError("offline"), "What did you build?"]
        with self.assertRaises(RuntimeError):
            self.session.question()
        self.assertEqual(self.session.messages, [])
        self.assertEqual(self.session.question(), "What did you build?")

    def test_answer_requires_pending_question_and_nonempty_input(self):
        with self.assertRaises(ValueError):
            self.session.answer("hello")
        self.session.question()
        with self.assertRaises(ValueError):
            self.session.answer("  ")
        self.session.answer("hello")
        with self.assertRaises(ValueError):
            self.session.answer("again")

    @patch("urllib.request.urlopen")
    def test_groq_endpoint_policy_and_response(self, open_url):
        response = open_url.return_value.__enter__.return_value
        response.read.return_value = json.dumps({"choices": [{"finish_reason": "stop",
            "message": {"content": "Why a queue?"}}]}).encode()
        model = GroqModel("test-key", "test-model")
        messages = [{"role": "user", "content": "My project"}]
        self.assertEqual(model.respond("policy", messages), "Why a queue?")
        request = open_url.call_args[0][0]
        self.assertEqual(request.full_url, "https://api.groq.com/openai/v1/chat/completions")
        self.assertEqual(request.get_header("User-agent"), "Backtalk/0.1")
        self.assertEqual(json.loads(request.data)["max_completion_tokens"], 8192)
        self.assertEqual(json.loads(request.data)["messages"], [
            {"role": "system", "content": "policy"}] + messages)
        response.read.return_value = b'{"choices": []}'
        with self.assertRaises(RuntimeError):
            model.respond("policy", messages)

    @patch("urllib.request.urlopen")
    def test_groq_reasoning_budget_and_incomplete_results(self, open_url):
        response = open_url.return_value.__enter__.return_value
        model = GroqModel("test", "openai/gpt-oss-20b")
        for reason, content, expected in [
            ("length", "partial JSON", "token limit"),
            ("stop", "", "without answer text"),
            ("content_filter", "", "declined"),
            ("tool_calls", None, "did not finish")]:
            with self.subTest(reason=reason):
                response.read.return_value = json.dumps({"choices": [{"finish_reason": reason,
                    "message": {"content": content}}]}).encode()
                with self.assertRaisesRegex(RuntimeError, expected):
                    model.respond("policy", [])
        payload = json.loads(open_url.call_args[0][0].data)
        self.assertEqual(payload["reasoning_effort"], "low")
        self.assertFalse(payload["include_reasoning"])

    @patch("urllib.request.urlopen")
    def test_groq_json_mode_is_requested_for_extraction(self, open_url):
        response = open_url.return_value.__enter__.return_value
        response.read.return_value = json.dumps({"choices": [{"finish_reason": "stop",
            "message": {"content": '{"projects":[]}'}}]}).encode()
        GroqModel("test", "openai/gpt-oss-20b").respond_json("Extract", [])
        payload = json.loads(open_url.call_args[0][0].data)
        self.assertEqual(payload["response_format"], {"type": "json_object"})

    @patch("urllib.request.urlopen")
    def test_groq_errors_are_actionable_without_echoing_body(self, open_url):
        model = GroqModel("secret-key", "test-model")
        for code, body, expected in [
            (403, b"error code: 1010 secret-key", "gateway blocked"),
            (403, b"secret-key", "Access denied"),
            (404, b'{"error":{"code":"model_not_found","message":"secret-key"}}', "selected model does not exist"),
            (404, b"secret-key", "Resource not found"),
            (401, b"secret-key", "Authentication failed"),
            (429, b"secret-key", "Rate or quota")]:
            with self.subTest(code=code, expected=expected):
                open_url.side_effect = urllib.error.HTTPError(
                    "https://api.groq.com", code, "error", {}, io.BytesIO(body))
                with self.assertRaises(RuntimeError) as caught:
                    model.respond("policy", [])
                self.assertIn(expected, str(caught.exception))
                self.assertNotIn("secret-key", str(caught.exception))

    @patch("urllib.request.urlopen")
    def test_provider_extracts_text_after_non_message_output(self, open_url):
        response = open_url.return_value.__enter__.return_value
        response.read.return_value = json.dumps({"status": "completed", "output": [
            {"type": "reasoning"}, {"type": "message", "content": [
                {"type": "output_text", "text": "Why a queue?"}]}]}).encode()
        model = OpenAIModel("test-key", "test-model")
        self.assertEqual(model.respond("policy", []), "Why a queue?")
        payload = json.loads(open_url.call_args[0][0].data)
        self.assertFalse(payload["store"])


if __name__ == "__main__":
    unittest.main()
