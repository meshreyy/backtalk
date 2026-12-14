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

    def respond_json(self, instructions, messages):
        return self.respond(instructions, messages, json_mode=True)

    def respond(self, instructions, messages, json_mode=False):
        payload = {"model": self.model, "messages": [
            {"role": "system", "content": instructions}] + messages,
            "max_completion_tokens": 8192}
        if json_mode:
            payload["response_format"] = {"type": "json_object"}
        if self.model in ("openai/gpt-oss-20b", "openai/gpt-oss-120b"):
            payload.update(reasoning_effort="low", include_reasoning=False)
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
                provider_error = json.loads(body).get("error", {})
                error_code = provider_error.get("code")
                error_message = provider_error.get("message", "")
                error_param = provider_error.get("param", "")
            except (ValueError, AttributeError, TypeError):
                error_code = None
                error_message = ""
                error_param = ""
            diagnostic = " ".join(str(value) for value in (error_code, error_message, error_param)
                                  if isinstance(value, (str, int))).lower()
            # Classify known failures without printing potentially sensitive bodies.
            if error_code in ("model_not_found", "model_decommissioned"):
                detail = "The selected model does not exist or your account cannot access it. Try --model openai/gpt-oss-20b."
            elif exc.code == 400 and any(term in diagnostic for term in
                                         ("context_length", "context length", "too many tokens", "maximum context")):
                detail = "The request exceeds the model context limit. Shorten the resume/project notes or start a fresh interview."
            elif exc.code == 400 and "max_completion_tokens" in diagnostic:
                detail = "Groq rejected the output-token setting. Set GROQ_MODEL=openai/gpt-oss-20b and restart the server."
            elif exc.code == 400 and any(term in diagnostic for term in ("response_format", "json_object", "json mode")):
                detail = "Groq rejected JSON mode for this model. Set GROQ_MODEL=openai/gpt-oss-20b and restart the server."
            elif exc.code == 404:
                detail = "Resource not found. Try --model openai/gpt-oss-20b and check model access in the Groq console."
            elif exc.code == 403 and "1010" in body:
                detail = "The API gateway blocked this client (1010). Check network or proxy filtering."
            elif exc.code == 403:
                detail = "Access denied. Check Groq organization and model permissions, and network restrictions."
            elif exc.code == 401:
                detail = "Authentication failed. Save a fresh key with python3 -m backtalk.setup_groq_key, then restart the server."
            elif exc.code == 429:
                detail = "Rate or quota limit reached. Wait before retrying and check your Groq limits."
            elif exc.code == 400:
                # Return only provider metadata, never its response body or user prompt.
                safe_code = error_code if isinstance(error_code, str) and error_code.replace("_", "").isalnum() else "invalid_request"
                detail = "Groq rejected the request (provider code: {}). Set GROQ_MODEL=openai/gpt-oss-20b, restart, and retry. If it persists, share this code.".format(safe_code)
            else:
                detail = "Check your Groq model and account configuration."
            raise RuntimeError("Groq request failed (HTTP {}). {}".format(exc.code, detail)) from None
        except (urllib.error.URLError, TimeoutError):
            raise RuntimeError("Could not reach Groq. Check your connection and retry.") from None
        except ValueError:
            raise RuntimeError("Groq returned invalid JSON. Please retry.") from None
        try:
            choice = result["choices"][0]
            reason = choice.get("finish_reason")
            message = choice["message"]
            if not isinstance(message, dict):
                raise ValueError()
            text = message.get("content")
        except (KeyError, IndexError, TypeError, ValueError, AttributeError):
            raise RuntimeError("Groq returned an unexpected response structure. Please retry.") from None
        if reason == "length":
            raise RuntimeError("Groq hit the response token limit before finishing. Try a shorter resume or retry; partial output was not used.")
        if reason == "content_filter" or message.get("refusal"):
            raise RuntimeError("Groq declined this request. Try a sanitized project description.")
        if reason != "stop":
            raise RuntimeError("Groq did not finish a text response (finish reason: {}). Please retry.".format(
                reason if reason in ("tool_calls", "function_call", None) else "unknown"))
        if not isinstance(text, str) or not text.strip():
            raise RuntimeError("Groq finished without answer text. Please retry; no project drafts were changed.")
        return text


class DemoModel:
    """Scripted smoke-test adapter, not an AI interviewer."""

    def respond(self, instructions, messages):
        answers = [m["content"] for m in messages[1:] if m["role"] == "user"]
        if not answers:
            return "What does your project do?"
        excerpt = " ".join(answers[-1].split())[:160]
        return 'You said: "{}". Can you give a simple example?'.format(excerpt)
