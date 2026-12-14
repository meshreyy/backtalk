"""Send an in-memory audio clip to Groq's speech model."""

import json
import re
import uuid
import urllib.error
import urllib.request


MAX_AUDIO_BYTES = 24 * 1024 * 1024
AUDIO_TYPES = {"audio/webm": "webm", "audio/mp4": "m4a", "audio/ogg": "ogg",
               "audio/wav": "wav", "audio/x-wav": "wav", "audio/mpeg": "mp3"}


def clean_transcript(text):
    """Remove only isolated hesitation sounds, without rewriting technical claims."""
    text = re.sub(r"\b(?:[Uu]u*m+|[Uu]u*h+|[Ee]rm+)\b[,;:]?", "", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\s+([,.;:!?])", r"\1", text)
    text = text.strip(" ,;:")
    return text if re.search(r"\w", text) else ""


class TranscriptionError(Exception):
    def __init__(self, message, status=502):
        super().__init__(message)
        self.status = status


def transcribe(audio, content_type, api_key, model="whisper-large-v3-turbo"):
    if not api_key:
        raise TranscriptionError("Add GROQ_API_KEY to .env or the server environment, then restart the recorder.", 503)
    boundary = "backtalk-" + uuid.uuid4().hex
    # Groq accepts multipart/form-data: named text fields plus a binary file.
    parts = []
    for name, value in (("model", model), ("response_format", "json")):
        parts.append(
            '--{}\r\nContent-Disposition: form-data; name="{}"\r\n\r\n{}\r\n'.format(boundary, name, value).encode())
    parts.append(('--{}\r\nContent-Disposition: form-data; name="file"; filename="recording.{}"\r\nContent-Type: {}\r\n\r\n'.format(
        boundary, AUDIO_TYPES[content_type], content_type)).encode())
    parts.extend((audio, '\r\n--{}--\r\n'.format(boundary).encode()))
    request = urllib.request.Request(
        "https://api.groq.com/openai/v1/audio/transcriptions", data=b"".join(parts),
        headers={"Authorization": "Bearer " + api_key,
                 "Content-Type": "multipart/form-data; boundary=" + boundary,
                 "User-Agent": "Backtalk/0.1"}, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            result = json.load(response)
    except urllib.error.HTTPError as exc:
        details = {
            400: "The speech model could not read this recording. Try recording a longer, clear clip.",
            401: "Groq rejected the key. Save a fresh key with python3 -m backtalk.setup_groq_key, then restart the server.",
            403: "Groq denied access. Check your account permissions and network restrictions.",
            404: "Speech model unavailable. Check GROQ_STT_MODEL and your Groq model access.",
            413: "Groq rejected the recording size. Try a shorter clip.",
            429: "Groq rate or quota limit reached. Wait before retrying."
        }
        raise TranscriptionError(details.get(exc.code, "Groq transcription failed. Please retry.")) from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise TranscriptionError("Could not reach Groq. Check your connection and retry.") from None
    except ValueError:
        raise TranscriptionError("Groq returned an unreadable response. Please retry.") from None
    text = result.get("text") if isinstance(result, dict) else None
    if not isinstance(text, str):
        raise TranscriptionError("Groq returned no transcript. Please retry.")
    return text.strip()
