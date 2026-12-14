"use strict";

const element = (id) => document.getElementById(id);
const record = element("record");
const stop = element("stop");
const audio = element("audio");
let recorder, stream, clock, startedAt, recordingUrl;
let chunks = [];
let failed = false;
let recordedBlob = null;
let transcriptionRequest = null;
let speechRecognition = null;
let speechRecognitionDone = Promise.resolve();
let resolveSpeechRecognitionDone = null;
let recognitionSetupGeneration = 0;
let stopRequested = false;
let autoSendAfterTranscription = false;
let transcriptSent = false;
const transcribe = element("transcribe");
let sessionId = null;
let interviewBusy = false;
let interviewComplete = false;
let pendingTurn = null;
const sendAnswer = element("send-answer");
const startInterview = element("start-interview");
const finishInterview = element("finish-interview");
const speakInterviewerToggle = element("speak-interviewer");
const replayInterviewer = element("replay-interviewer");
const stopInterviewer = element("stop-interviewer");
const speechStatus = element("speech-status");
const speechAvailable = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
let latestInterviewerText = "";
let speechGeneration = 0;
let answersReceived = 0;
let rawTranscript = "";
let clipSubmitted = false;

function updateSendButton() {
  sendAnswer.disabled = interviewBusy || interviewComplete || transcriptSent || !element("transcript").value.trim();
  sendAnswer.textContent = transcriptSent ? "Answer sent" : sessionId ? "Send answer" : "Start interview & send answer";
  finishInterview.disabled = !sessionId || !answersReceived || interviewBusy || interviewComplete || recorder?.state === "recording";
}

async function interviewApi(path, data) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 75000);
  try {
    const response = await fetch(path, {method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify(data), signal: controller.signal});
    const result = await response.json();
    if (!response.ok) throw new Error(response.status === 404
      ? "The running Python server is outdated. Stop it with Ctrl+C and restart python3 -m backtalk.recorder on this port."
      : result.error || "Interview request failed.");
    return result;
  } catch (error) {
    if (error.name === "AbortError") throw new Error("The interview request timed out. Retry Send answer.");
    throw error;
  } finally { clearTimeout(timeout); }
}

const feedbackHeadingNames = [
  "What you explained well", "One thing to sharpen", "Try this next",
  "Interview Practice Report", "Overall assessment", "Evidence from your answers",
  "Next practice steps", "Resume claims", "Not yet assessed", "Unanswered areas",
  "Areas to practice", "Strengths", "Strong areas", "Focus areas", "Weak areas",
  "Next practice", "Summary"
];

function feedbackTitle(value) {
  const normalized = value.trim().toLowerCase().replace(/:$/, "");
  if (normalized === "what you explained well") return "What you explained well";
  if (normalized === "one thing to sharpen") return "One thing to sharpen";
  if (normalized === "try this next") return "Try this next";
  if (normalized === "interview practice report") return "";
  if (normalized === "overall assessment" || normalized === "summary") return "Summary";
  if (normalized === "resume claims") return "Resume claims";
  if (normalized === "evidence from your answers" || normalized === "strengths" || normalized === "strong areas") return "Strengths & evidence";
  if (["areas to practice", "focus areas", "weak areas"].includes(normalized)) return "Focus areas for next time";
  if (["not yet assessed", "unanswered areas"].includes(normalized)) return "Not yet assessed";
  if (["next practice steps", "next practice"].includes(normalized)) return "Next practice";
  return null;
}

function parseFeedbackSections(report) {
  const names = feedbackHeadingNames.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const headingPattern = new RegExp(`\\*\\*(${names})\\*\\*`, "gi");
  const normalized = String(report || "").replace(/\r/g, "").replace(/\s+-\s+(?=\*\*)/g, "\n- ")
    .replace(/\s+\d+\.\s+(?=\*\*)/g, "\n- ").replace(/\s*---+\s*/g, "\n");
  const marked = normalized.replace(headingPattern, (_, heading) => `\n@@FEEDBACK:${heading}@@\n`);
  const sections = [];
  let current = null;
  for (const rawLine of marked.split("\n")) {
    const marker = rawLine.match(/^\s*@@FEEDBACK:(.*?)@@\s*$/);
    const plainHeading = !marker ? feedbackHeadingNames.find((name) => {
      const title = rawLine.trim().replace(/^#+\s*/, "").replace(/\*\*/g, "").replace(/:$/, "");
      return title.toLowerCase() === name.toLowerCase();
    }) : null;
    if (marker || plainHeading) {
      const heading = marker ? marker[1] : plainHeading;
      const title = feedbackTitle(heading);
      current = title ? {title, body: []} : null;
      if (current) sections.push(current);
      continue;
    }
    if (!current) {
      const line = rawLine.trim();
      if (line && !/^@@FEEDBACK:/.test(line)) {
        current = {title: "Summary", body: []};
        sections.push(current);
      }
    }
    if (current && rawLine.trim()) current.body.push(rawLine.trim());
  }
  const merged = [];
  for (const section of sections) {
    const existing = merged.find((item) => item.title === section.title);
    if (existing) existing.body.push(...section.body);
    else merged.push(section);
  }
  return merged;
}

function addFeedbackText(parent, source) {
  const text = source.replace(/\*\*/g, "").replace(/\*/g, "").replace(/`/g, "");
  const segments = text.split(/("[^"]+"|“[^”]+”)/g);
  for (const segment of segments) {
    if (!segment) continue;
    if ((segment.startsWith('"') && segment.endsWith('"')) || (segment.startsWith("“") && segment.endsWith("”"))) {
      const quote = document.createElement("q");
      quote.textContent = segment.slice(1, -1);
      parent.append(quote);
    } else parent.append(document.createTextNode(segment));
  }
}

function renderFeedback(report) {
  const target = element("feedback");
  target.replaceChildren();
  for (const section of parseFeedbackSections(report)) {
    const card = document.createElement("section");
    card.className = "feedback-card";
    if (section.title === "What you explained well" || section.title === "Strengths & evidence") card.classList.add("feedback-card-strength");
    else if (section.title === "One thing to sharpen" || section.title === "Focus areas for next time" || section.title === "Not yet assessed") card.classList.add("feedback-card-focus");
    else if (section.title === "Try this next" || section.title === "Next practice") card.classList.add("feedback-card-next");
    else if (section.title === "Resume claims") card.classList.add("feedback-card-context");
    const heading = document.createElement("h4");
    heading.textContent = section.title;
    card.append(heading);
    const list = document.createElement("ul");
    const paragraphs = [];
    for (const rawLine of section.body) {
      const line = rawLine.replace(/^\s*(?:[-•]|\d+[.)])\s*/, "").trim();
      if (!line) continue;
      const wasBullet = /^\s*(?:[-•]|\d+[.)])\s*/.test(rawLine);
      if (wasBullet || section.title !== "Summary") {
        const item = document.createElement("li");
        addFeedbackText(item, line);
        list.append(item);
      } else paragraphs.push(line);
    }
    for (const paragraph of paragraphs) {
      const p = document.createElement("p");
      addFeedbackText(p, paragraph);
      card.append(p);
    }
    if (list.childNodes.length) card.append(list);
    target.append(card);
  }
}

function renderInterview(result) {
  element("conversation").replaceChildren();
  for (const message of result.messages) {
    const item = document.createElement("li");
    const speaker = document.createElement("strong");
    speaker.textContent = message.role === "assistant" ? "Interviewer: " : "You: ";
    item.append(speaker, document.createTextNode(message.content));
    element("conversation").append(item);
  }
  const latestQuestion = [...result.messages].reverse().find(message => message.role === "assistant");
  element("current-question").textContent = latestQuestion?.content || "Your interviewer is ready for the next question.";
  interviewComplete = result.complete;
  answersReceived = result.answered;
  element("feedback-panel").hidden = !result.report;
  renderFeedback(result.report || "");
  element("interview-status").textContent = result.complete
    ? `Interview complete. You answered ${result.answered} questions.`
    : result.ready_to_finish
      ? `${result.answered} answers complete. Suggested target reached. Continue, ask a question, or finish for feedback.`
      : `${result.answered} answers so far · suggested target ${result.limit}. Record once; your final transcript is sent automatically when you stop.`;
  updateSendButton();
}

function stopInterviewerSpeech() {
  speechGeneration += 1;
  if (speechAvailable) window.speechSynthesis.cancel();
  stopInterviewer.hidden = true;
  speechStatus.textContent = "Uses a voice available in your browser.";
}

function speakInterviewer(text, force = false) {
  if (!speechAvailable || (!force && !speakInterviewerToggle.checked) || !text) return;
  stopInterviewerSpeech();
  const generation = speechGeneration;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = navigator.language || "en-US";
  utterance.rate = 0.96;
  utterance.onstart = () => {
    if (generation !== speechGeneration) return;
    stopInterviewer.hidden = false;
    speechStatus.textContent = "Interviewer is speaking.";
  };
  utterance.onend = () => {
    if (generation !== speechGeneration) return;
    stopInterviewer.hidden = true;
    speechStatus.textContent = "Uses a voice available in your browser.";
  };
  utterance.onerror = (event) => {
    if (generation !== speechGeneration) return;
    stopInterviewer.hidden = true;
    speechStatus.textContent = event.error === "canceled" || event.error === "interrupted"
      ? "Speech stopped."
      : "Could not play speech. Use Replay aloud to try again.";
  };
  speechStatus.textContent = "Preparing interviewer audio…";
  window.speechSynthesis.speak(utterance);
}

function updateInterviewerSpeech(result, shouldSpeak = true) {
  const latest = [...(result.messages || [])].reverse().find((message) => message.role === "assistant");
  latestInterviewerText = latest?.content || "";
  replayInterviewer.disabled = !speechAvailable || !latestInterviewerText;
  if (shouldSpeak) speakInterviewer(latestInterviewerText);
}

if (!speechAvailable) {
  speakInterviewerToggle.checked = false;
  speakInterviewerToggle.disabled = true;
  replayInterviewer.disabled = true;
  speechStatus.textContent = "Speech playback is not available in this browser.";
}

speakInterviewerToggle.addEventListener("change", () => {
  if (speakInterviewerToggle.checked) speakInterviewer(latestInterviewerText, true);
  else stopInterviewerSpeech();
});
replayInterviewer.addEventListener("click", () => speakInterviewer(latestInterviewerText, true));
stopInterviewer.addEventListener("click", stopInterviewerSpeech);

startInterview.addEventListener("click", async () => {
  if (interviewBusy) return;
  interviewBusy = true;
  startInterview.disabled = true;
  updateSendButton();
  element("error").hidden = true;
  try {
    const result = await interviewApi("/api/interview/start", {project: reviewedProject(), role_brief: reviewedRoleBrief()});
    sessionId = result.session_id;
    pendingTurn = null;
    renderInterview(result);
    updateInterviewerSpeech(result);
    startInterview.textContent = "New interview";
    element("interview-status").textContent += ` Project: ${result.project}`;
    element("step-interview").scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "start"
    });
  } catch (error) { showError(error.message); }
  finally { interviewBusy = false; startInterview.disabled = false; updateSendButton(); }
});

sendAnswer.addEventListener("click", async () => {
  if (sendAnswer.disabled) return;
  const text = element("transcript").value.trim();
  // Retain this identifier on failure so a retry cannot double-submit a turn.
  if (!pendingTurn) pendingTurn = {turn_id: crypto.randomUUID(), text};
  if (pendingTurn.text !== text) {
    showError("Retry the original answer first, or start a new interview before changing it.");
    return;
  }
  interviewBusy = true;
  sendAnswer.disabled = true;
  startInterview.disabled = true;
  record.disabled = true;
  element("discard").disabled = true;
  transcribe.disabled = true;
  element("transcript").disabled = true;
  element("restore-transcript").disabled = true;
  finishInterview.disabled = true;
  element("error").hidden = true;
  element("interview-status").textContent = "Thinking of a follow-up…";
  try {
    // Recording can happen before Start interview. Create a session on demand
    // without clearing the user's audio or reviewed transcript.
    if (!sessionId) {
      const started = await interviewApi("/api/interview/start", {project: reviewedProject(), role_brief: reviewedRoleBrief()});
      sessionId = started.session_id;
      renderInterview(started);
      startInterview.textContent = "New interview";
      element("interview-status").textContent = "Thinking of a follow-up…";
    }
    const result = await interviewApi("/api/interview/answer", {session_id: sessionId, ...pendingTurn});
    renderInterview(result);
    updateInterviewerSpeech(result);
    pendingTurn = null;
    clipSubmitted = true;
    transcriptSent = true;
    element("current-question").scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "center"
    });
    element("transcript-status").textContent = result.last_intent === "question"
      ? "I understood that as a question. It didn’t count as an answer; record your response when ready."
      : result.last_intent === "unclear"
        ? "I wasn’t sure whether that was an answer. Record a clearer response when you’re ready."
        : "Answer sent. Record your next answer when ready.";
  } catch (error) {
    element("interview-status").textContent = "Couldn’t get a follow-up. Retry Send answer, or start a new interview.";
    showError(error.message);
  } finally {
    interviewBusy = false;
    startInterview.disabled = false;
    record.disabled = !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder;
    element("discard").disabled = false;
    transcribe.disabled = !recordedBlob || recordedBlob.size > MAX_AUDIO_BYTES;
    element("transcript").disabled = transcriptSent;
    element("restore-transcript").disabled = transcriptSent;
    updateSendButton();
  }
});
element("transcript").addEventListener("input", updateSendButton);
element("restore-transcript").addEventListener("click", () => {
  if (interviewBusy) return;
  element("transcript").value = rawTranscript;
  updateSendButton();
});

finishInterview.addEventListener("click", async () => {
  if (finishInterview.disabled) return;
  if (pendingTurn || (!transcriptSent && element("transcript").value.trim()) || (recordedBlob && !clipSubmitted)) {
    showError("Send your current answer or question before finishing, or discard the unsent recording.");
    return;
  }
  interviewBusy = true;
  stopInterviewerSpeech();
  startInterview.disabled = true;
  record.disabled = true;
  transcribe.disabled = true;
  element("discard").disabled = true;
  element("transcript").disabled = true;
  element("restore-transcript").disabled = true;
  updateSendButton();
  element("error").hidden = true;
  element("interview-status").textContent = "Reviewing your answers and preparing feedback…";
  try {
    renderInterview(await interviewApi("/api/interview/finish", {session_id: sessionId}));
    element("feedback-panel").scrollIntoView({behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center"});
  } catch (error) {
    showError(error.message);
    element("interview-status").textContent = "Couldn’t prepare feedback. Retry Finish interview; your session is still available.";
  } finally {
    interviewBusy = false;
    startInterview.disabled = false;
    record.disabled = !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder;
    transcribe.disabled = !recordedBlob || recordedBlob.size > MAX_AUDIO_BYTES;
    element("discard").disabled = false;
    element("transcript").disabled = transcriptSent;
    element("restore-transcript").disabled = transcriptSent;
    updateSendButton();
  }
});

const MAX_AUDIO_BYTES = 24 * 1024 * 1024;

function releaseMicrophone() {
  if (stream) stream.getTracks().forEach((track) => track.stop());
  stream = null;
  clearInterval(clock);
  document.body.classList.remove("recording");
}

function clearPlayback() {
  if (transcriptionRequest) transcriptionRequest.abort();
  transcriptionRequest = null;
  autoSendAfterTranscription = false;
  recordedBlob = null;
  transcriptSent = false;
  transcribe.disabled = true;
  transcribe.hidden = true;
  element("transcript").value = "";
  rawTranscript = "";
  clipSubmitted = false;
  element("raw-transcript").textContent = "";
  updateSendButton();
  element("transcript-panel").hidden = true;
  element("transcript-status").textContent = "";
  element("live-caption").hidden = true;
  element("live-caption-text").textContent = "Start speaking and your words will appear here.";
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  element("download").removeAttribute("href");
  if (recordingUrl) URL.revokeObjectURL(recordingUrl);
  recordingUrl = null;
  element("playback").hidden = true;
}

function showError(message) {
  element("error").textContent = message;
  element("error").hidden = false;
}

function updateTimer() {
  const seconds = Math.floor((Date.now() - startedAt) / 1000);
  element("timer").textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function renderLiveTranscript(event) {
  let finalText = "";
  let interimText = "";
  for (let index = 0; index < event.results.length; index += 1) {
    const result = event.results[index];
    const text = result[0]?.transcript || "";
    if (result.isFinal) finalText += `${text} `;
    else interimText += `${text} `;
  }
  const visibleText = `${finalText}${interimText}`.trim();
  element("live-caption-text").textContent = visibleText || "Listening…";
}

async function startOnDeviceRecognition(audioTrack, generation) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition || !("processLocally" in Recognition.prototype)) return false;

  const languages = [...new Set([navigator.language, "en-US", "en-GB"].filter(Boolean))];
  let selectedLanguage = null;
  if (typeof Recognition.available === "function" && typeof Recognition.install === "function") {
    for (const language of languages) {
      try {
        let availability = await Recognition.available({langs: [language], processLocally: true});
        if (generation !== recognitionSetupGeneration || stopRequested) return false;
        if (availability === "downloadable") {
          element("status").textContent = "Preparing on-device speech recognition…";
          const installed = await Recognition.install({langs: [language]});
          if (!installed) continue;
          availability = "available";
        }
        if (availability === "available") {
          selectedLanguage = language;
          break;
        }
      } catch {
        // Try another on-device language, then keep final Groq transcription available.
      }
    }
    if (!selectedLanguage) return false;
  } else selectedLanguage = languages[0] || "en-US";

  if (generation !== recognitionSetupGeneration || stopRequested) return false;
  const currentRecognition = new Recognition();
  currentRecognition.lang = selectedLanguage;
  currentRecognition.continuous = true;
  currentRecognition.interimResults = true;
  currentRecognition.processLocally = true;
  currentRecognition.onresult = renderLiveTranscript;
  currentRecognition.onerror = (event) => {
    if (event.error !== "aborted" && event.error !== "no-speech") {
      element("status").textContent = "Live words paused; final transcription will still run when you stop.";
    }
  };
  speechRecognitionDone = new Promise((resolve) => { resolveSpeechRecognitionDone = resolve; });
  currentRecognition.onend = () => {
    if (speechRecognition === currentRecognition) speechRecognition = null;
    if (recorder?.state === "recording" && !stopRequested && generation === recognitionSetupGeneration) {
      speechRecognitionDone = new Promise((resolve) => { resolveSpeechRecognitionDone = resolve; });
      setTimeout(() => {
        if (recorder?.state !== "recording" || stopRequested || generation !== recognitionSetupGeneration) {
          if (resolveSpeechRecognitionDone) resolveSpeechRecognitionDone();
          return;
        }
        try {
          speechRecognition = currentRecognition;
          currentRecognition.start(audioTrack);
        } catch {
          speechRecognition = null;
          if (resolveSpeechRecognitionDone) resolveSpeechRecognitionDone();
          element("status").textContent = "Live words paused; final transcription will still run when you stop.";
        }
      }, 200);
    } else if (resolveSpeechRecognitionDone) resolveSpeechRecognitionDone();
  };
  try {
    speechRecognition = currentRecognition;
    currentRecognition.start(audioTrack);
    element("status").textContent = "Listening · live words stay on this device.";
    return true;
  } catch {
    speechRecognition = null;
    if (resolveSpeechRecognitionDone) resolveSpeechRecognitionDone();
    return false;
  }
}

record.addEventListener("click", async () => {
  stopInterviewerSpeech();
  record.disabled = true;
  finishInterview.disabled = true;
  startInterview.disabled = true;
  element("error").hidden = true;
  element("status").textContent = "Waiting for microphone permission…";
  try {
    // Permission is requested only after the user clicks Record.
    stream = await navigator.mediaDevices.getUserMedia({audio: true});
    const preferred = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"]
      .find((type) => MediaRecorder.isTypeSupported(type));
    recorder = preferred ? new MediaRecorder(stream, {mimeType: preferred}) : new MediaRecorder(stream);
    chunks = [];
    failed = false;
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size) chunks.push(event.data);
    });
    recorder.addEventListener("error", () => {
      failed = true;
      stopRequested = true;
      recognitionSetupGeneration += 1;
      try { speechRecognition?.abort(); } catch { /* Recognition may already have stopped. */ }
      showError("Recording was interrupted. Please try again.");
      releaseMicrophone();
      stop.disabled = true;
      record.disabled = false;
      startInterview.disabled = false;
      element("status").textContent = "Recording interrupted";
    });
    recorder.addEventListener("stop", async () => {
      // The final dataavailable event comes before stop, so all chunks are ready.
      stop.disabled = true;
      startInterview.disabled = true;
      if (failed) return;
      const blob = new Blob(chunks, {type: recorder.mimeType || chunks[0]?.type || "audio/webm"});
      chunks = [];
      if (!blob.size) {
        releaseMicrophone();
        showError("No audio was captured. Please record again.");
        element("status").textContent = "No recording captured";
        record.disabled = false;
        startInterview.disabled = false;
        return;
      }
      const recognitionComplete = speechRecognition
        ? Promise.race([speechRecognitionDone, new Promise((resolve) => setTimeout(resolve, 2500))])
        : Promise.resolve();
      await recognitionComplete;
      releaseMicrophone();
      recordedBlob = blob;
      transcribe.disabled = blob.size > MAX_AUDIO_BYTES;
      if (blob.size > MAX_AUDIO_BYTES) {
        element("transcript-status").textContent = "This clip exceeds 24 MiB. Record a shorter clip to transcribe it.";
        element("live-caption").hidden = true;
        element("status").textContent = "Recording is too large to transcribe";
        showError("This clip exceeds 24 MiB. Record a shorter answer.");
        record.disabled = false;
        startInterview.disabled = false;
        return;
      }
      recordingUrl = URL.createObjectURL(blob);
      audio.src = recordingUrl;
      element("download").href = recordingUrl;
      const extension = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
      element("download").download = `backtalk-recording.${extension}`;
      element("playback").hidden = false;
      element("status").textContent = "Finalizing your transcript…";
      element("hint").textContent = "Your final transcript will be sent to the interviewer automatically.";
      element("live-caption").hidden = true;
      record.textContent = "● Record again";
      autoSendAfterTranscription = true;
      if (!transcribe.disabled) transcribe.click();
    });
    clearPlayback();
    stopRequested = false;
    const recognitionGeneration = ++recognitionSetupGeneration;
    recorder.start();
    startedAt = Date.now();
    updateTimer();
    clock = setInterval(updateTimer, 250);
    document.body.classList.add("recording");
    stop.disabled = false;
    finishInterview.disabled = true;
    element("status").textContent = "Recording your voice";
    element("hint").textContent = "Speak naturally. Stop once when you finish; Backtalk transcribes and sends your answer.";
    element("live-caption").hidden = false;
    element("live-caption-text").textContent = "Listening for speech…";
    record.disabled = true;
    startOnDeviceRecognition(stream.getAudioTracks()[0], recognitionGeneration).then((ready) => {
      if (!ready && generationStillRecording(recognitionGeneration)) {
        element("status").textContent = "Live captions unavailable; final transcription will run when you stop.";
        element("live-caption-text").textContent = "Live captions are not available in this browser. Your final transcript will appear when you stop.";
      }
    });
  } catch (error) {
    stopRequested = true;
    recognitionSetupGeneration += 1;
    try { speechRecognition?.abort(); } catch { /* Recognition may not have started. */ }
    releaseMicrophone();
    record.disabled = false;
    startInterview.disabled = false;
    stop.disabled = true;
    element("status").textContent = "Couldn’t start recording";
    const messages = {
      NotAllowedError: "Microphone access was denied. Allow it in your browser’s site settings, then try again.",
      NotFoundError: "No microphone found. Connect one and try again.",
      NotReadableError: "The microphone is unavailable. Check your device or other apps using it."
    };
    showError(messages[error.name] || "Couldn’t start the microphone. Try a current browser at http://localhost:8000.");
    updateSendButton();
  }
});

function generationStillRecording(generation) {
  return generation === recognitionSetupGeneration && recorder?.state === "recording" && !stopRequested;
}

transcribe.addEventListener("click", async () => {
  if (!recordedBlob || transcriptionRequest) return;
  const controller = new AbortController();
  transcriptionRequest = controller;
  transcribe.disabled = true;
  element("error").hidden = true;
  element("transcript-panel").hidden = true;
  element("transcript-status").textContent = "Sending audio to Groq and transcribing…";
  const timeout = setTimeout(() => controller.abort(), 75000);
  try {
    // Send raw bytes locally; Python builds Groq's multipart request.
    const response = await fetch("/api/transcribe", {
      method: "POST",
      headers: {"Content-Type": recordedBlob.type || "audio/webm"},
      body: recordedBlob,
      signal: controller.signal
    });
    let result;
    try { result = await response.json(); }
    catch { throw new Error("The server did not return a transcript. Restart it with python3 -m backtalk.recorder."); }
    if (!response.ok) throw new Error(result.error || "Transcription failed. Please retry.");
    if (typeof result.text !== "string") throw new Error("The server returned an invalid transcript. Please retry.");
    if (transcriptionRequest !== controller) return;
    element("transcript").value = result.text;
    transcriptSent = false;
    clipSubmitted = false;
    rawTranscript = result.raw_text || result.text;
    element("raw-transcript").textContent = rawTranscript;
    updateSendButton();
    element("transcript-panel").hidden = false;
    element("transcript-status").textContent = result.text
      ? autoSendAfterTranscription ? "Final transcript ready. Sending your answer…" : "Final transcript ready."
      : "No speech recognized. Try recording again.";
    if (result.text && autoSendAfterTranscription) {
      autoSendAfterTranscription = false;
      transcribe.hidden = true;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      sendAnswer.click();
    } else if (!result.text) {
      autoSendAfterTranscription = false;
      record.disabled = false;
      startInterview.disabled = false;
    } else {
      transcribe.hidden = true;
    }
  } catch (error) {
    if (transcriptionRequest !== controller) return;
    element("transcript-status").textContent = "Transcription failed. Your recording is still available.";
    transcribe.hidden = false;
    record.disabled = false;
    startInterview.disabled = false;
    showError(error.name === "AbortError" ? "Transcription timed out. Please retry." : error.message);
  } finally {
    clearTimeout(timeout);
    if (transcriptionRequest === controller) {
      transcriptionRequest = null;
      transcribe.disabled = !recordedBlob || recordedBlob.size > MAX_AUDIO_BYTES;
      if (recordedBlob && !autoSendAfterTranscription) transcribe.textContent = "Retry transcription";
    }
  }
});

stop.addEventListener("click", () => {
  stop.disabled = true;
  record.disabled = true;
  stopRequested = true;
  recognitionSetupGeneration += 1;
  element("status").textContent = "Finishing speech recognition…";
  try { speechRecognition?.stop(); } catch { /* The recognition service may already be stopping. */ }
  if (recorder?.state !== "inactive") recorder.stop();
});

element("discard").addEventListener("click", () => {
  clearPlayback();
  element("timer").textContent = "00:00";
  element("status").textContent = "Ready when you are";
  element("hint").textContent = "Your browser will ask for microphone access.";
  record.textContent = "● Record my voice";
});

window.addEventListener("pagehide", () => {
  stopInterviewerSpeech();
  stopRequested = true;
  recognitionSetupGeneration += 1;
  try { speechRecognition?.abort(); } catch { /* Recognition may already have stopped. */ }
  if (recorder?.state === "recording") recorder.stop();
  releaseMicrophone();
  clearPlayback();
});

if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
  record.disabled = true;
  element("status").textContent = "Recording unavailable";
  showError("Use a current browser and open this page through localhost or HTTPS to enable recording.");
}
