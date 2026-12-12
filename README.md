# Backtalk

A voice interviewer that challenges you to explain a project you actually built.

Backtalk is an interview-practice project and a way to learn how real-time voice agents work. You give it a grounded description of a project—your role, architecture, decisions, and challenges—and it conducts a spoken technical interview, asking relevant follow-up questions based on your answers.

> **Status:** Resume upload and project review, resume-extracted target roles, adaptive project-grounded interviews, browser recording/playback, Groq transcription, transcript cleanup, and evidence-checked end-of-session feedback are implemented. Spoken responses and real-time sessions are planned.

## Run the first milestone

### Browser voice interview (resume → project → interview)

Install PDF parsing support once (Python 3.9+):

```sh
python3 -m pip install -r requirements.txt
```

Set `GROQ_API_KEY` in your terminal, then start the server:

```sh
python3 -m backtalk.recorder --port 8001
```

Open http://localhost:8001 and follow these steps:

1. Choose a PDF, DOCX, or UTF-8 TXT resume (maximum 5 MiB).
2. Click **Extract projects**. The backend parses text locally and sends that
   text to Groq for project extraction. The resume text may contain personal
   information; provider data policies apply. The app does not store the file.
3. Select a project. Review its description, contribution, architecture, and
   decisions; missing details stay blank. Check the supporting resume excerpt.
4. Correct or add details. **Add a missed project** handles extraction omissions.
5. Review the role title extracted from the resume. Correct it if needed. The interviewer uses this title as its role context; there is no fixed skill checklist.
6. Click **Start interview**, then record, transcribe, review, and send answers.

For a complete fictional walkthrough, upload `examples/sample_backend_resume.txt`.
The page looks for a role title in the resume and leaves the field blank if it
cannot find one. You can enter a role title before you start.

No hardcoded project is used by the browser. Each start request supplies the
reviewed project, which is copied into its own interview session. Changing
review fields affects the next interview, not an active session. Resume drafts
live in tab memory and disappear on refresh. The full resume is not included
in interview requests; only the selected profile, supporting resume excerpt,
target-role title, and conversation are sent.
Source excerpts must match uploaded text, but extraction can still make mistakes;
review is required. PDFs are limited to 10 pages, text to 40000 characters.
Scanned PDFs need OCR first; OCR is not implemented.

If the server is already running, stop it with Ctrl+C and restart it to load
new endpoints. Hard-refresh the browser after updating frontend files.

After starting an interview, click **Record my voice**, allow
microphone access, speak, and click **Stop**. Use the audio player to listen,
download a copy, discard it, or record again. Stop the server with Ctrl+C.
To transcribe, export `GROQ_API_KEY` in the same terminal before starting
the server. After Stop, click **Transcribe with Groq**. The transcript appears
below playback. Restart an already-running server to load the new endpoint.
`GROQ_STT_MODEL` optionally overrides `whisper-large-v3-turbo`.
If the port is busy, stop the old recorder or choose another port with `--port`.

Recording and playback need no API key. Resume extraction, follow-ups,
transcription, and feedback use Groq and may incur API charges;
provider data policies apply. Follow-up questions use both the selected project
and target-role title. The interview opens with “What does your project do?”
Review or edit each transcript before
sending. Backtalk classifies each transcript as an answer, question, or unclear.
It answers candidate questions without counting them as answers; unclear turns
can be rephrased. There is no answer/clarification selector.

The browser's `--questions` value is a soft answer target, not a hard cutoff.
At the target, you can continue, ask a question, or click **Finish interview &
get feedback**. Finish is available after the first answer, rejects unsent drafts
in the UI, and generates a practice report before closing the session. Report
failures leave the session open for retry. Reports use short quotes from the
candidate's answers, call out up to two useful strengths or focus areas, and
suggest one next question to practice. The server checks each quote against the
submitted answers before displaying it. Reports are model-generated practice guidance, not hiring
verdicts or independently verified skill assessments. **New interview** starts fresh.
The text CLI retains its fixed question limit. Follow-ups are displayed as text; spoken responses come later.

The browser uses the same interview core as the CLI. Start creates an opaque
session ID. Answer sends that ID, an answer identifier, and the reviewed text.
The backend sends the selected profile, supporting excerpt, target-role title,
and conversation history to Groq, then returns the updated conversation. The
role title guides interview focus; the project profile grounds questions. At
finish, Groq returns a structured debrief. Python checks displayed quotes
against the resume excerpt or submitted answers, dropping unsupported quotes.
Answer identifiers prevent duplicate submissions on
retry; failed model calls leave the previous conversation intact. Sessions
expire after one hour; expired data is removed when a new session starts, or
on server restart. History lives in server memory, not browser storage or disk.
Refreshing the page loses access to that session.

Use `--questions 5` or `--focus "project overview"` to configure the browser
interviewer. Review the target-role title in the page for each interview. The
browser no longer accepts a server-wide `--profile`. `GROQ_MODEL` selects its language model;
`GROQ_STT_MODEL` independently selects its speech recognition model.

## How the browser build works

Backtalk is a **turn-based voice interview prototype**. The browser records one
answer at a time. Groq converts the recording to text. You review that text and
send it to the interviewer. The interviewer replies with text. It does not yet
speak its questions or stream audio in real time.

### System map

```mermaid
flowchart LR
  subgraph Browser[Browser · user controls each step]
    Resume[Resume file]
    Review[Review project and role]
    Mic[Microphone]
    Clip[Local audio clip]
    Edit[Editable transcript]
    Screen[Question and feedback]
  end

  subgraph Local[Python server · localhost]
    Parse[Parse resume]
    Sessions[In-memory interview session]
    Clean[Remove isolated hesitation sounds]
    Check[Check feedback quotes]
  end

  subgraph Groq[Groq APIs]
    LLM[Chat model]
    STT[Speech-to-text model]
  end

  Resume -->|resume text| Parse
  Parse -->|draft projects and role| Review
  Review -->|approved context| Sessions
  Mic -->|MediaRecorder| Clip
  Clip -->|audio upload| STT
  STT -->|transcript| Clean
  Clean --> Edit
  Edit -->|only after Send answer| Sessions
  Sessions -->|question, intent check, feedback| LLM
  LLM -->|text result| Sessions
  Sessions -->|next question| Screen
  Sessions -->|report JSON| Check
  Check -->|grounded feedback| Screen
```

The Python server receives browser requests and coordinates the APIs. The
browser keeps the microphone recording and playback local until you choose to
transcribe. The API key stays in the server process; it is not sent to the
browser.

### One answer, step by step

```mermaid
sequenceDiagram
  actor You
  participant Page as Browser page
  participant App as Python server
  participant STT as Groq speech model
  participant LLM as Groq chat model

  You->>Page: Record, then Stop
  Page->>Page: MediaRecorder makes a local audio Blob
  You->>Page: Choose Transcribe
  Page->>App: POST /api/transcribe (audio bytes)
  App->>STT: Multipart audio request
  STT-->>App: Transcript text
  App-->>Page: Cleaned text and original text
  You->>Page: Review or edit, then Send answer
  Page->>App: POST /api/interview/answer (reviewed text)
  App->>LLM: Classify intent; then answer, clarify, or ask a follow-up
  LLM-->>App: Structured intent or next question
  App-->>Page: Updated conversation
```

If the transcript is a question, the interviewer answers it and keeps the
interview open. If it is unclear, it asks you to rephrase. Only an answer
increases the answer count. Five answers is a suggested target; you choose when
to finish.

### Resume to interview

1. The server reads PDF, DOCX, or TXT text in memory.
2. Groq proposes project details and a target role that appear in the resume.
3. Python checks project evidence against resume text. The page shows the draft
   for your review; you can edit it or add a missing project.
4. Start creates an interview session with the reviewed project and role title.
   The first question is fixed: “What does your project do?” Later questions
   use your answers and the selected project context.

### The important terms

| Term | What it means here |
| --- | --- |
| **MediaRecorder** | Browser API that captures microphone audio after you click Record. |
| **Blob** | The audio clip held in browser memory so you can play it back. |
| **STT** | Speech-to-text: Groq turns the audio clip into a transcript. |
| **Turn** | One reviewed transcript sent as an answer or question. |
| **Session** | Server-memory state for one interview: project, role, and conversation. |
| **Grounding** | Questions use the reviewed project and what you said; missing facts should prompt a question, not a guess. |

### Where the work lives

| File | Responsibility |
| --- | --- |
| `backtalk/web/recorder.js` | Recording, playback, transcription requests, and interview controls. |
| `backtalk/web/onboarding.js` | Resume upload, project review, and role review. |
| `backtalk/recorder.py` | Local HTTP routes and input validation. |
| `backtalk/resumes.py` | Resume parsing, project extraction, and evidence checks. |
| `backtalk/sessions.py` | Turn classification, follow-ups, session memory, and feedback. |
| `backtalk/transcription.py` | Audio upload to Groq and transcript cleanup. |
| `backtalk/providers.py` | Groq and OpenAI model adapters. |
| `backtalk/core.py` | Interview rules and conversation logic shared with the CLI. |

### Current boundaries

- Sessions are held in Python memory for up to one hour. A server restart clears them.
- Resume files, recordings, and transcripts are not written to disk by the app.
- The transcript and project profile are sent to Groq only when you request the
  related action. Provider data policies apply.
- Feedback is practice guidance, not a hiring verdict or a verified skills test.
- The interviewer returns text. Text-to-speech, live streaming, and persistent
  accounts are not implemented yet.

### Text interview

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
facts from your own project. `name` and `goal` are required nonempty
strings; role can be unknown; the other fields supply optional context. Choose a focus with
`--focus "failure handling"`. Type `/quit` or press Ctrl+C to stop.

When using OpenAI, each answer is sent with the project and conversation history to its
[Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create).
Requests set `store: false`; that setting does not imply zero provider retention.
The app keeps conversation state in memory and writes no transcripts locally.
Post-interview feedback is available in the browser. Its instructions separate
resume claims from candidate explanations, require exact answer excerpts for
evidence, and identify role areas not established by the conversation. This is
model-generated practice guidance, not a verified skills assessment. Topic
tracking beyond conversation history is not implemented yet. Browser audio is
still a separate record/transcribe/send flow; spoken responses are planned.

### How the code fits together

- `backtalk/core.py`: interview policy, conversation history, question limit,
  and answer validation. This can later be called by a voice session.
- `backtalk/providers.py`: OpenAI HTTP adapter and the offline demo adapter.
- `backtalk/__main__.py`: terminal input/output and retry/quit controls.
- `examples/project.json`: explicitly fictional starting profile.

Run backend checks with `python3 -m unittest discover -s tests -v` and frontend
regression checks with `node tests/test_recorder.js`. Tests use synthetic
resumes and mocked/offline model responses; they do not call paid APIs.

## Problem statement

People preparing for technical interviews often know the work they have done but struggle to explain it clearly under pressure. Generic interview question lists do not know what a candidate actually built, and static practice does not adapt when an answer is vague, skips a tradeoff, or raises an interesting technical detail.

Backtalk aims to provide realistic, spoken practice grounded in the candidate's own project. It should listen to an answer, understand it in the context of the supplied project facts, and ask a useful next question. After the session, it should give specific, constructive feedback supported by what the candidate actually said.

The system must not invent project facts or treat its own assumptions as truth. If the project profile does not provide enough information, the interviewer should ask the candidate rather than fabricate details. Feedback should distinguish supported observations from uncertainty and avoid presenting a subjective communication assessment as an objective measure of engineering ability.

## Initial user experience

1. The candidate uploads a resume, reviews the extracted role title, and selects and reviews a project.
2. The role title guides the interview; the project gives the interviewer grounded places to start.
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
