# Backtalk

**Practice explaining the work you have actually built.** Backtalk turns a resume and one selected project into a technical interview. You speak one answer at a time, review its transcript, and get a short debrief when you decide to finish.

> **Current build:** resume-led project review, browser recording and playback, Groq speech-to-text, adaptive follow-ups, browser voice playback for interviewer turns, and a brief evidence-based practice debrief. The session is turn-based, not a live audio stream.

## The experience

The site is designed as three ordered steps: **resume → interview → voice**. The interview question and voice controls sit together, so you can see what you are answering while you record.

![Backtalk landing page](docs/screenshots/hero.jpg)

### 1. Add a resume and review a project

The app extracts project drafts and the target role from the resume. You choose a project, then review and correct its details before the interview starts.

![Resume upload and project extraction](docs/screenshots/resume-upload.jpg)

### 2–3. Interview and voice

The question, conversation, and recording controls share one workspace. Record an answer, transcribe it, review the words, and send the text when it is ready. This screenshot shows the workspace before the interview starts.

![Interview question and voice controls](docs/screenshots/interview-workspace.jpg)

## Run it locally

You need Python 3.9+ and an internet connection for resume extraction, transcription, interview follow-ups, and feedback. API use may incur charges. Save a Groq key once; the setup prompt hides your input and writes it to the ignored, owner-only `.env` file:

```sh
python3 -m pip install -r requirements.txt
python3 -m backtalk.setup_groq_key
python3 -m backtalk.recorder --port 8001
```

Enter the key at the hidden prompt. The recorder and text CLI load `.env` automatically on startup; no `export` is needed each time. Environment variables that are already set take precedence. The key is not written to source files or committed to Git. Open [http://localhost:8001](http://localhost:8001). To stop the server, press **Ctrl+C** in that terminal. If the port is already in use, stop the process that owns it or start with another port, for example `--port 8002`.

For a sample resume, use [`examples/sample_backend_resume.txt`](examples/sample_backend_resume.txt). The app accepts PDF, DOCX, or UTF-8 TXT resumes up to 5 MiB. Scanned PDFs need OCR first; OCR is not included.

## What happens under the hood

```mermaid
flowchart LR
  subgraph Browser[Browser]
    File[Resume file]
    Review[Review project and role]
    Mic[Microphone]
    Clip[Local audio Blob]
    Transcript[Editable transcript]
    UI[Question and debrief]
    Voice[Browser speech output]
  end

  subgraph Server[Python localhost server]
    Parse[Parse resume in memory]
    Session[Interview session in memory]
    Clean[Clean transcript]
    Evidence[Check debrief evidence]
  end

  subgraph Provider[Groq APIs]
    Extract[Project and role extraction]
    STT[Speech to text]
    LLM[Interview and feedback model]
  end

  File --> Parse --> Extract --> Review --> Session
  Mic --> Clip -->|only when Transcribe is clicked| STT
  STT --> Clean --> Transcript
  Transcript -->|only after review and Send answer| Session
  Session --> LLM --> Session --> UI
  UI -->|Read interviewer aloud| Voice
  Session --> LLM --> Evidence --> UI
```

The browser asks for microphone access only when you record. It creates an audio **Blob** (a temporary in-memory file) and keeps it available for playback. The audio stays in the browser until you choose **Transcribe**. Then the Python server sends it to Groq. The server also keeps the API key; the browser never receives it.

### One spoken turn

```mermaid
sequenceDiagram
  actor You
  participant Page as Browser
  participant App as Python server
  participant STT as Groq speech model
  participant LLM as Groq chat model

  You->>Page: Record and stop
  Page->>Page: Store clip as a local Blob
  You->>Page: Click Transcribe
  Page->>App: Upload audio bytes
  App->>STT: Request speech-to-text
  STT-->>App: Transcript
  App-->>Page: Cleaned and original text
  You->>Page: Review or edit, then send
  Page->>App: Send reviewed text and session ID
  App->>LLM: Project, role, and conversation context
  LLM-->>App: Intent or next question
  App-->>Page: Updated conversation
  Page->>Page: Speak latest interviewer turn (optional)
```

The model classifies each submitted turn as an **answer**, a **question**, or **unclear**. It answers candidate questions without counting them as interview answers. If it cannot understand a turn, it asks for a rephrase. Only answer turns increase the answer count. Five answers is a suggested target; you can continue or finish when you choose. By default, the browser reads each interviewer turn aloud. You can turn this off, replay the latest turn, or stop playback.

### Resume to interview

1. The browser sends the resume to the local server.
2. The server extracts text from the PDF, DOCX, or TXT in memory and sends that text to Groq to identify project drafts and a role title found in the resume.
3. You select a project, review or edit its details, and correct the role title if needed. The project description grounds the questions; the role guides their focus.
4. Starting an interview creates a separate in-memory session. The opening question is **“What does your project do?”** Later questions adapt to your answers.
5. You record, transcribe, review, and send each turn. When you finish, the debrief highlights a few strengths and areas to practice, based on what you said.

### The pieces

| Piece | Responsibility |
| --- | --- |
| `backtalk/web/` | Resume and role review, recorder UI, transcript editing, interview display, browser speech playback, and visual effects. |
| `backtalk/recorder.py` | Local HTTP server, browser API routes, request limits, and input validation. |
| `backtalk/resumes.py` | In-memory resume parsing, project/role extraction, and evidence checks. |
| `backtalk/transcription.py` | Audio upload to Groq and hesitation-word cleanup. |
| `backtalk/sessions.py` | Session state, turn classification, follow-ups, and debrief generation. |
| `backtalk/core.py` | Interview rules shared by the browser flow and text CLI. |
| `backtalk/providers.py` | Provider adapters for Groq and OpenAI. |

### Terms used in the code

- **STT** means speech-to-text: the speech model turns an audio clip into words.
- **Transcript** is the text returned by STT. You can correct it before sending it.
- **Turn** is one submitted answer or question in the conversation.
- **Session** is the server-side state for one interview: selected project, role, and conversation history.
- **Grounding** means questions use reviewed project details and conversation evidence instead of inventing project facts.
- **Speech synthesis** means the browser turns interviewer text into audio with its available voice. Backtalk does not send interviewer text to a Groq text-to-speech endpoint; voice availability and processing depend on the browser and device.

## Data and current limits

- The server parses resumes in memory; it does not save resume files, recordings, transcripts, or interview sessions to disk.
- Resume text is sent to Groq when you request project extraction. Audio is sent when you click **Transcribe**. Reviewed project context and submitted text are sent when you start or continue an interview. Groq provider data policies apply.
- Sessions live in server memory for up to one hour and are cleared when the server restarts. Refreshing the page loses access to an active session.
- Transcript cleanup removes isolated hesitation words such as “um” and “uh”; it does not rewrite the meaning of an answer.
- The debrief is practice guidance, not a hiring verdict or an independently verified skills assessment.
- The interviewer creates text responses, which the browser can read aloud. Real-time audio streaming, user accounts, and persistent interview history are not implemented.

## Text-only CLI

The original command-line flow is still available:

```sh
python3 -m backtalk --demo --questions 3
```

For provider-backed practice, configure `OPENAI_API_KEY` or save a Groq key with `python3 -m backtalk.setup_groq_key`, then run `python3 -m backtalk --provider groq --questions 5`. The CLI loads the project `.env` file automatically. See [`examples/project.json`](examples/project.json) for the project profile format.

## Next direction

The current milestone establishes the interview loop: project context, recorded answers, transcription, adaptive follow-ups, and actionable feedback. Later work can add spoken interviewer turns and real-time audio after this turn-based flow is stable.
