"""Serve only the recorder's static files on localhost."""

import argparse
import json
import os
import socket
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .transcription import AUDIO_TYPES, MAX_AUDIO_BYTES, TranscriptionError, clean_transcript, transcribe
from .providers import GroqModel
from .config import load_local_env
from .sessions import Sessions
from .resumes import MAX_RESUME_BYTES, extract_projects, project_profile, resume_text


class RecorderHandler(SimpleHTTPRequestHandler):
    def reply(self, status, payload):
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if self.path not in ("/api/resume/projects", "/api/transcribe", "/api/interview/start", "/api/interview/answer", "/api/interview/finish"):
            return self.reply(404, {"error": "Unknown endpoint."})
        port = self.server.server_port
        allowed = {"http://localhost:{}".format(port), "http://127.0.0.1:{}".format(port)}
        if self.headers.get("Origin") not in allowed:
            return self.reply(403, {"error": "Open the recorder from its localhost address."})
        if self.headers.get("Transfer-Encoding"):
            return self.reply(400, {"error": "A fixed audio size is required."})
        if self.path == "/api/resume/projects":
            return self.resume_request()
        if self.path.startswith("/api/interview/"):
            return self.interview_request()
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.reply(400, {"error": "Invalid recording size."})
        if not 0 < size <= MAX_AUDIO_BYTES:
            return self.reply(413, {"error": "Record a nonempty clip smaller than 24 MiB."})
        content_type = self.headers.get("Content-Type", "").split(";")[0].strip().lower()
        if content_type not in AUDIO_TYPES:
            return self.reply(415, {"error": "Unsupported audio format. Try another browser."})
        try:
            self.connection.settimeout(70)
            audio = self.rfile.read(size)
            if len(audio) != size:
                return self.reply(400, {"error": "Incomplete audio upload. Please retry."})
            text = transcribe(audio, content_type, os.environ.get("GROQ_API_KEY", "").strip(),
                              os.environ.get("GROQ_STT_MODEL", "whisper-large-v3-turbo"))
            self.reply(200, {"text": clean_transcript(text), "raw_text": text})
        except TranscriptionError as exc:
            self.reply(exc.status, {"error": str(exc)})
        except (socket.timeout, ConnectionError):
            return

    def interview_request(self):
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 64000:
                raise ValueError("Invalid interview request size.")
            if self.headers.get("Content-Type", "").split(";")[0] != "application/json":
                raise ValueError("Expected JSON.")
            self.connection.settimeout(70)
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ValueError("Expected a JSON object.")
            if self.path.endswith("/start"):
                if not os.environ.get("GROQ_API_KEY", "").strip():
                    return self.reply(503, {"error": "Run python3 -m backtalk.setup_groq_key once, then restart the server."})
                result = self.server.sessions.start(project_profile(data.get("project")),
                                                    data.get("role_brief"))
            else:
                if not os.environ.get("GROQ_API_KEY", "").strip():
                    return self.reply(503, {"error": "Run python3 -m backtalk.setup_groq_key once, then restart the server."})
                if self.path.endswith("/finish"):
                    result = self.server.sessions.finish(data.get("session_id"))
                else:
                    result = self.server.sessions.answer(data.get("session_id"), data.get("turn_id"),
                                                         data.get("text"))
            self.reply(200, result)
        except ValueError as exc:
            self.reply(400, {"error": str(exc)})
        except RuntimeError as exc:
            self.reply(502, {"error": str(exc)})
        except (socket.timeout, ConnectionError):
            return

    def resume_request(self):
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= MAX_RESUME_BYTES:
                return self.reply(413, {"error": "Upload a nonempty resume smaller than 5 MiB."})
            if not os.environ.get("GROQ_API_KEY", "").strip():
                return self.reply(503, {"error": "Run python3 -m backtalk.setup_groq_key once, then restart the server."})
            kind = self.headers.get("X-Resume-Type", "")
            if kind not in ("pdf", "docx", "txt"):
                raise ValueError("Choose a PDF, DOCX, or TXT resume.")
            self.connection.settimeout(70)
            data = self.rfile.read(size)
            if len(data) != size:
                raise ValueError("Incomplete upload. Please retry.")
            text = resume_text(data, kind)
            result = extract_projects(text, self.server.sessions.model, with_warnings=True)
            self.reply(200, result)
        except ValueError as exc:
            self.reply(400, {"error": str(exc)})
        except RuntimeError as exc:
            self.reply(502, {"error": str(exc)})
        except (socket.timeout, ConnectionError):
            return


def main():
    load_local_env()
    parser = argparse.ArgumentParser(description="Open Backtalk's local voice recorder.")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--questions", type=int, default=5)
    parser.add_argument("--focus", default="technical deep dive")
    args = parser.parse_args()
    try:
        model_name = os.environ.get("GROQ_MODEL", "").strip() or "openai/gpt-oss-20b"
        model = GroqModel(os.environ.get("GROQ_API_KEY", "").strip(), model_name)
        if not 1 <= args.questions <= 30:
            raise ValueError("Choose between 1 and 30 questions.")
        sessions = Sessions(None, model, args.questions, args.focus)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    directory = Path(__file__).with_name("web")
    handler = partial(RecorderHandler, directory=str(directory))
    try:
        with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
            server.sessions = sessions
            print("Voice recorder: http://localhost:{}".format(server.server_port), flush=True)
            print("Groq model: {}".format(model_name), flush=True)
            print("Press Ctrl+C to stop. When you stop recording, one audio clip is sent to Groq for final transcription; no recordings are saved locally.", flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        print("\nRecorder server stopped.")
    except OSError as exc:
        parser.exit(1, "Cannot start recorder: {}\nTry --port 8001.\n".format(exc))


if __name__ == "__main__":
    main()
