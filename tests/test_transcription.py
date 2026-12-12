import io
import json
import unittest
import urllib.error
from types import SimpleNamespace
from unittest.mock import Mock, patch

from backtalk.recorder import RecorderHandler
from backtalk.transcription import MAX_AUDIO_BYTES, TranscriptionError, clean_transcript, transcribe


class TranscriptionTests(unittest.TestCase):
    def test_cleanup_preserves_claims_numbers_and_technical_words(self):
        self.assertEqual(clean_transcript("Um, it checks the um buy orders and uh does not sell 3 orders."),
                         "it checks the buy orders and does not sell 3 orders.")
        text = "The UM unit basically works like a queue; I think it retries 3 times, not 5."
        self.assertEqual(clean_transcript(text), text)
        self.assertEqual(clean_transcript("umm, uh..."), "")
    @patch("backtalk.transcription.urllib.request.urlopen")
    def test_multipart_upload_and_transcript(self, urlopen):
        urlopen.return_value.__enter__.return_value.read.return_value = b'{"text":" Hello world "}'
        self.assertEqual(transcribe(b"audio-bytes", "audio/webm", "test-secret"), "Hello world")
        request = urlopen.call_args[0][0]
        self.assertEqual(request.full_url, "https://api.groq.com/openai/v1/audio/transcriptions")
        self.assertIn(b'name="file"; filename="recording.webm"', request.data)
        self.assertIn(b"audio-bytes", request.data)
        self.assertIn(b"whisper-large-v3-turbo", request.data)
        self.assertNotIn(b"test-secret", request.data)

    @patch("backtalk.transcription.urllib.request.urlopen")
    def test_missing_key_and_provider_error(self, urlopen):
        with self.assertRaises(TranscriptionError) as caught:
            transcribe(b"audio", "audio/webm", "")
        self.assertEqual(caught.exception.status, 503)
        urlopen.assert_not_called()
        urlopen.side_effect = urllib.error.HTTPError("url", 401, "Unauthorized", {}, io.BytesIO(b"private"))
        with self.assertRaisesRegex(TranscriptionError, "API key"):
            transcribe(b"audio", "audio/webm", "test")

    @patch("backtalk.transcription.urllib.request.urlopen")
    def test_invalid_and_empty_transcripts(self, urlopen):
        response = urlopen.return_value.__enter__.return_value
        for body in (b"not json", b"[]", b'{"text":null}'):
            response.read.return_value = body
            with self.assertRaises(TranscriptionError):
                transcribe(b"audio", "audio/webm", "test")
        response.read.return_value = b'{"text":""}'
        self.assertEqual(transcribe(b"audio", "audio/webm", "test"), "")

    def handler(self, **headers):
        handler = object.__new__(RecorderHandler)
        handler.path = "/api/transcribe"
        handler.server = SimpleNamespace(server_port=8000)
        handler.headers = {"Origin": "http://localhost:8000", "Content-Length": "5", "Content-Type": "audio/webm;codecs=opus", **headers}
        handler.rfile = io.BytesIO(b"audio")
        handler.connection = Mock()
        handler.reply = Mock()
        return handler

    @patch("backtalk.recorder.transcribe", return_value="My answer")
    def test_endpoint_returns_transcript_and_normalizes_type(self, transcriber):
        handler = self.handler()
        handler.do_POST()
        handler.reply.assert_called_once_with(200, {"text": "My answer", "raw_text": "My answer"})
        self.assertEqual(transcriber.call_args[0][:2], (b"audio", "audio/webm"))

    @patch("backtalk.recorder.transcribe")
    def test_endpoint_rejects_bad_uploads_before_provider_call(self, transcriber):
        for headers, status in [({"Origin": "https://other.example"}, 403),
                                ({"Content-Length": str(MAX_AUDIO_BYTES + 1)}, 413),
                                ({"Content-Length": "bad"}, 400),
                                ({"Content-Length": "6"}, 400),
                                ({"Content-Type": "text/plain"}, 415)]:
            with self.subTest(headers=headers):
                handler = self.handler(**headers)
                handler.do_POST()
                self.assertEqual(handler.reply.call_args[0][0], status)
        transcriber.assert_not_called()


if __name__ == "__main__":
    unittest.main()
