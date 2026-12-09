# Backtalk

A voice interviewer that challenges you to explain a project you actually built.

Backtalk is an interview-practice project and a way to learn how real-time voice agents work. You give it a grounded description of a project—your role, architecture, decisions, and challenges—and it conducts a spoken technical interview, asking relevant follow-up questions based on your answers.

> **Status:** First text CLI implemented. Voice and real-time sessions are planned.

## Run the first milestone

Requires Python 3.9+; no third-party packages are needed. From the repository root:

```sh
python3 -m backtalk --demo --questions 3
```

Demo mode uses scripted follow-ups to exercise the flow offline. It does not
evaluate answers or demonstrate LLM quality.

For adaptive questions, set `OPENAI_API_KEY` in your shell environment, then run:

```sh
python3 -m backtalk --profile examples/project.json --questions 5
```

The default model is `gpt-4.1-mini`; change it with `--model` or `OPENAI_MODEL`.
To use Groq instead, set `GROQ_API_KEY` in your shell and run:

```sh
python3 -m backtalk --provider groq --questions 5
```

Groq defaults to `openai/gpt-oss-20b`; override with `--model` or
`GROQ_MODEL`. This adapter uses Groq's
[Chat Completions API](https://console.groq.com/docs/api-reference).
Project context and answers are sent to the selected provider. Groq requests
do not use the OpenAI-specific response storage setting.

API calls may incur charges. The CLI does not automatically load `.env` files.
Copy `examples/project.json` and replace the fictional example with sanitized
facts from your own project. `name`, `goal`, and `role` are required nonempty
strings; the other fields supply optional context. Choose a focus with
`--focus "failure handling"`. Type `/quit` or press Ctrl+C to stop.

When using OpenAI, each answer is sent with the project and conversation history to its
[Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create).
Requests set `store: false`; that setting does not imply zero provider retention.
The app keeps conversation state in memory and writes no transcripts locally.
Post-interview feedback, topic tracking beyond conversation history, and audio
are not implemented yet. Grounding is prompted behavior, not a factual guarantee.

### How the code fits together

- `backtalk/core.py`: interview policy, conversation history, question limit,
  and answer validation. This can later be called by a voice session.
- `backtalk/providers.py`: OpenAI HTTP adapter and the offline demo adapter.
- `backtalk/__main__.py`: terminal input/output and retry/quit controls.
- `examples/project.json`: explicitly fictional starting profile.

Run the local checks with `python3 -m unittest discover -s tests -v`.

## Problem statement

People preparing for technical interviews often know the work they have done but struggle to explain it clearly under pressure. Generic interview question lists do not know what a candidate actually built, and static practice does not adapt when an answer is vague, skips a tradeoff, or raises an interesting technical detail.

Backtalk aims to provide realistic, spoken practice grounded in the candidate's own project. It should listen to an answer, understand it in the context of the supplied project facts, and ask a useful next question. After the session, it should give specific, constructive feedback supported by what the candidate actually said.

The system must not invent project facts or treat its own assumptions as truth. If the project profile does not provide enough information, the interviewer should ask the candidate rather than fabricate details. Feedback should distinguish supported observations from uncertainty and avoid presenting a subjective communication assessment as an objective measure of engineering ability.

## Initial user experience

1. The candidate provides a project profile: project goal, their contribution, architecture, key decisions, challenges, and outcomes.
2. They choose an interview focus, such as system design, debugging, tradeoffs, or behavioral/project deep dive.
3. The interviewer asks one question at a time over voice.
4. The candidate answers naturally. The interviewer follows up based on the answer and can handle pauses and interruptions.
5. At the end, Backtalk summarizes strengths, unanswered areas, and actionable practice suggestions, grounded in the conversation.

## Roadmap

### Phase 0 — Define the interview and project data

- Pick one real project to use as the initial example (for example, Interstate or SupplyChain Copilot).
- Write a concise project profile from verified facts: goal, role, components, data flow, decisions, tradeoffs, incidents, and results.
- Define an interview rubric and example questions for one interview style.
- Decide how to handle missing or uncertain facts: ask, qualify, or skip; never fill gaps with invented project details.

**Deliverable:** a sample project profile and a small set of grounded interview scenarios.

### Phase 1 — Text-based interviewer

- Build a simple CLI or web interface that takes the project profile and an answer as text.
- Generate an opening question and relevant follow-ups.
- Keep conversation state and track topics already covered.
- Add a basic test set for relevance, grounding, and fabricated claims.

**Deliverable:** an end-to-end interview that works without audio and can be evaluated repeatably.

### Phase 2 — Voice, one turn at a time

- Capture microphone input and use speech-to-text (STT).
- Send the transcript through the interviewer logic.
- Convert the response to speech with text-to-speech (TTS).
- Display transcripts and provide a text fallback.
- Measure the time from the end of the candidate's answer to the start of the spoken response.

**Deliverable:** a usable local voice-interview prototype. Initially, it is acceptable to wait for each answer to finish before replying.

### Phase 3 — Real-time agent with LiveKit

- Connect a browser client and agent through a LiveKit room.
- Trace and implement the agent lifecycle: session entry, room connection, audio input/output, and cleanup.
- Add turn detection, interruption/barge-in handling, and response cancellation or recovery.
- Test slow networks, silence, background noise, reconnects, and provider failures.
- Log latency and session events without unnecessarily retaining sensitive audio.

**Deliverable:** a real-time voice interviewer, with documented architecture and measured behavior.

### Phase 4 — Useful interview feedback

- Review the transcript and project profile at the end of a session.
- Give concrete feedback on clarity, technical depth, explanation of tradeoffs, and whether claims were supported by the profile.
- Cite examples from the candidate's answers; separate observations from recommendations.
- Let the candidate review or delete session data.

**Deliverable:** a grounded post-interview report, not a generic score.

### Phase 5 — Improve and evaluate

- Add more projects and interview styles.
- Create a regression set of question/answer examples and evaluate follow-up relevance and grounding.
- Improve handling of ambiguous answers, corrections, and interruptions.
- Compare model/provider choices using latency, reliability, and quality—not only demo quality.

**Deliverable:** a tested learning project with clear design tradeoffs and known limitations.

## Initial architecture (target, not yet implemented)

```text
Browser / candidate
  ├── microphone capture and transcript UI
  └── LiveKit WebRTC room
          ⇅ audio
Agent session
  ├── turn detection and interruption handling
  ├── speech-to-text (STT)
  ├── interview state + grounded question policy
  ├── language model (LLM)
  └── text-to-speech (TTS)
          ⇅
Project profile + session transcript (with explicit retention choices)
```

LiveKit is the real-time media transport and agent-session framework in the planned implementation. STT, the LLM, and TTS are model services or replaceable providers. Backtalk's own application logic is the project-grounded interview flow, state management, and feedback. These are separate responsibilities and should be kept modular.

## First milestone

Start with **one project and a text-only interview**. This lets us validate that the interviewer asks good, grounded follow-ups before adding the complexity of audio streaming and real-time turn-taking. Then add voice, and only after that add LiveKit-specific real-time behavior.

## Privacy and safety considerations

- Project profiles and interview answers may contain private or work-confidential information. Use sanitized examples and do not include secrets or proprietary data.
- Make audio/transcript retention explicit; default to not keeping raw audio unless needed.
- Do not claim an answer is factually true merely because it matches a provided profile; the profile is candidate-supplied context, not independent verification.
- Feedback is practice guidance, not a hiring decision or an objective measure of candidate ability.

## Learning goals

- Understand the flow from browser audio to an agent and back.
- Learn WebRTC rooms, agent sessions, streaming STT/LLM/TTS, turn-taking, interruptions, and latency tradeoffs.
- Design a conversational state machine and grounded prompt/data interface.
- Evaluate voice-agent quality with repeatable scenarios rather than relying only on subjective demos.
