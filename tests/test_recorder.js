// Run with node tests/test_recorder.js. Mock the DOM/network, not application logic.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function setup() {
  const nodes = new Map();
  const node = () => ({value: "", disabled: false, hidden: false, textContent: "",
    handlers: {}, children: [], addEventListener(event, callback) { this.handlers[event] = callback; },
    append(...children) { this.children.push(...children); }, replaceChildren() { this.children = []; }});
  const get = (id) => { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); };
  const calls = [];
  const context = vm.createContext({document: {getElementById: get, createElement: node,
    createTextNode: (text) => text}, window: {addEventListener() {}, MediaRecorder: function() {}},
    navigator: {mediaDevices: {getUserMedia() {}}}, crypto: {randomUUID: () => "turn-test"},
    AbortController, setTimeout, clearTimeout,
    fetch: async (path, options) => {
      calls.push({path, data: JSON.parse(options.body)});
      return {ok: true, json: async () => path.endsWith("/start")
        ? {session_id: "session-test", project: "Test", messages: [], answered: 0, limit: 5, complete: false}
        : path.endsWith("/finish")
        ? {messages: [], answered: 1, limit: 5, complete: true, report: "Practice explaining why you chose a queue."}
        : {messages: [{role: "assistant", content: "Which part did you build?"}], answered: 1, limit: 5, complete: false}};
    }});
  vm.runInContext(fs.readFileSync("backtalk/web/recorder.js", "utf8"), context);
  vm.runInContext(fs.readFileSync("backtalk/web/onboarding.js", "utf8"), context);
  return {get, calls, context};
}

(async () => {
  const {get, calls, context} = setup();
  vm.runInContext('projectDrafts = [{name: "Voice Agent", goal: "Interview practice", role: "Builder"}]; selectDraft(0);', context);
  get("transcript").value = "I built a voice agent.";
  vm.runInContext("updateSendButton()", context);
  assert.equal(get("send-answer").disabled, false, "Transcript is sendable without a prior session");
  await get("send-answer").handlers.click();
  assert.deepEqual(calls.map((call) => call.path), ["/api/interview/start", "/api/interview/answer"]);
  assert.equal(calls[1].data.text, "I built a voice agent.");
  assert.equal(calls[1].data.session_id, "session-test");
  assert.equal(calls[0].data.project.name, "Voice Agent");
  assert.equal(get("finish-interview").disabled, false);
  get("transcript").value = "One more unsent question";
  await get("finish-interview").handlers.click();
  assert.equal(calls.length, 2, "Finish must not silently discard an unsent question");
  assert.match(get("error").textContent, /before finishing/);
  get("transcript").value = "";
  await get("finish-interview").handlers.click();
  assert.equal(calls[2].path, "/api/interview/finish");
  assert.equal(get("feedback-panel").hidden, false);
  assert.match(get("feedback").textContent, /queue/);
  assert.equal(get("send-answer").disabled, true);
  assert.equal(get("finish-interview").disabled, true);

  const clarify = setup();
  vm.runInContext('projectDrafts = [{name: "Voice Agent", goal: "Practice"}]; selectDraft(0);', clarify.context);
  clarify.get("transcript").value = "What do you mean?";
  clarify.get("transcript").handlers.input();
  await clarify.get("send-answer").handlers.click();
  assert.equal("kind" in clarify.calls[1].data, false);
  assert.equal(clarify.get("turn-kind").handlers.change, undefined);
  vm.runInContext('rawTranscript = "um I built it"', clarify.context);
  await clarify.get("restore-transcript").handlers.click();
  assert.equal(clarify.get("transcript").value, "um I built it");

  const second = setup();
  vm.runInContext('projectDrafts = [{name: "Other", goal: "Other project"}]; selectDraft(0);', second.context);
  second.get("transcript").value = "Keep this transcript.";
  await second.get("start-interview").handlers.click();
  assert.equal(second.get("transcript").value, "Keep this transcript.");
  assert.equal(second.get("send-answer").disabled, false);
  second.get("transcript").value = " ";
  second.get("transcript").handlers.input();
  assert.equal(second.get("send-answer").disabled, true);
  const missing = setup();
  await missing.get("start-interview").handlers.click();
  assert.equal(missing.calls.length, 0, "No default project is sent when none is reviewed");
  assert.match(missing.get("error").textContent, /select a project/);
  const failedUpload = setup();
  failedUpload.get("resume-file").files = [{name: "resume.txt", size: 120}];
  failedUpload.context.fetch = async () => ({ok: false, status: 503,
    json: async () => ({error: "Set GROQ_API_KEY and restart the server."})});
  await failedUpload.get("extract-projects").handlers.click();
  assert.match(failedUpload.get("resume-status").textContent, /GROQ_API_KEY/,
    "The actual failure must be visible next to upload, not only far below it");
  assert.equal(failedUpload.get("extract-projects").disabled, false);
  console.log("Recorder regression checks passed: lazy session, preserved transcript, empty answer guard.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
