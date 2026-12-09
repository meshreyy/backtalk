"""Provider adapters; no audio or terminal dependencies."""

import json
import urllib.error
import urllib.request


class OpenAIModel:
    def __init__(self, api_key, model):
        self.api_key = api_key
        self.model = model

    def respond(self, instructions, messages):
        payload = {"model": self.model, "instructions": instructions,
                   "input": messages, "store": False}
        request = urllib.request.Request(
            "https://api.openai.com/v1/responses",
            data=json.dumps(payload).encode(),
            headers={"Authorization": "Bearer " + self.api_key,
                     "Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                result = json.load(response)
        except urllib.error.HTTPError as exc:
            # Do not echo response bodies, which may contain submitted context.
            raise RuntimeError("OpenAI request failed (HTTP {}). Check your key, model, and quota.".format(exc.code)) from None
        except (urllib.error.URLError, TimeoutError) as exc:
            raise RuntimeError("Could not reach OpenAI. Check your connection and retry.") from None
        if result.get("status") != "completed":
            raise RuntimeError("OpenAI did not complete the response. Please retry.")
        text = "\n".join(
            part["text"] for item in result.get("output", [])
            if item.get("type") == "message"
            for part in item.get("content", []) if part.get("type") == "output_text")
        if not text.strip():
            raise RuntimeError("OpenAI returned no usable text. Please retry.")
        return text


class GroqModel:
    def __init__(self, api_key, model):
        self.api_key = api_key
        self.model = model

    def respond(self, instructions, messages):
        payload = {"model": self.model, "messages": [
            {"role": "system", "content": instructions}] + messages}
        request = urllib.request.Request(
            "https://api.groq.com/openai/v1/chat/completions",
            data=json.dumps(payload).encode(),
            headers={"Authorization": "Bearer " + self.api_key,
                     "Content-Type": "application/json",
                     "User-Agent": "Backtalk/0.1"}, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                result = json.load(response)
        except urllib.error.HTTPError as exc:
            body = exc.read(8192).decode("utf-8", errors="replace")
            try:
                error_code = json.loads(body).get("error", {}).get("code")
            except (ValueError, AttributeError, TypeError):
                error_code = None
            # Classify known failures without printing potentially sensitive bodies.
            if error_code in ("model_not_found", "model_decommissioned"):
                detail = "The selected model does not exist or your account cannot access it. Try --model openai/gpt-oss-20b."
            elif exc.code == 404:
                detail = "Resource not found. Try --model openai/gpt-oss-20b and check model access in the Groq console."
            elif exc.code == 403 and "1010" in body:
                detail = "The API gateway blocked this client (1010). Check network or proxy filtering."
            elif exc.code == 403:
                detail = "Access denied. Check Groq organization and model permissions, and network restrictions."
            elif exc.code == 401:
                detail = "Authentication failed. Set a valid GROQ_API_KEY."
            elif exc.code == 429:
                detail = "Rate or quota limit reached. Wait before retrying and check your Groq limits."
            else:
                detail = "Check your Groq model and account configuration."
            raise RuntimeError("Groq request failed (HTTP {}). {}".format(exc.code, detail)) from None
        except (urllib.error.URLError, TimeoutError):
            raise RuntimeError("Could not reach Groq. Check your connection and retry.") from None
        try:
            choice = result["choices"][0]
            text = choice["message"]["content"]
            if choice.get("finish_reason") != "stop" or not isinstance(text, str) or not text.strip():
                raise ValueError()
        except (KeyError, IndexError, TypeError, ValueError):
            raise RuntimeError("Groq returned no complete usable text. Please retry.") from None
        return text


class DemoModel:
    """Scripted smoke-test adapter, not an AI interviewer."""

    def respond(self, instructions, messages):
        answers = [m["content"] for m in messages[1:] if m["role"] == "user"]
        if not answers:
            return "What does your project do?"
        excerpt = " ".join(answers[-1].split())[:160]
        return 'You said: "{}". Can you give a simple example?'.format(excerpt)
