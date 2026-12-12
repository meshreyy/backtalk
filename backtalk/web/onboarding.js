"use strict";

const projectKeys = ["name", "goal", "role", "architecture", "decisions"];
let projectDrafts = [];
let selectedProject = null;

function reviewedProject() {
  if (!selectedProject) throw new Error("Upload your resume and select a project before starting an interview.");
  const profile = {source_excerpt: selectedProject.source_excerpt || ""};
  for (const key of projectKeys) profile[key] = element(`project-${key}`).value.trim();
  if (!profile.name || !profile.goal) throw new Error("Add a project name and description in the review section above.");
  return profile;
}

function reviewedRoleBrief() {
  const brief = element("role-brief").value.trim();
  if (!brief || brief.length > 120) throw new Error("Enter the role title you want to practice for, such as Frontend Engineer.");
  return brief;
}

function saveDraft() {
  if (!selectedProject) return;
  for (const key of projectKeys) selectedProject[key] = element(`project-${key}`).value;
}

function selectDraft(index) {
  saveDraft();
  selectedProject = projectDrafts[index] || null;
  element("project-fields").hidden = !selectedProject;
  if (!selectedProject) return;
  for (const key of projectKeys) element(`project-${key}`).value = selectedProject[key] || "";
  element("project-source").textContent = selectedProject.source_excerpt || "Added by you; no resume excerpt.";
}

function projectOptions() {
  element("project-select").replaceChildren();
  const empty = document.createElement("option");
  empty.value = "";
  empty.textContent = "Select a project";
  element("project-select").append(empty);
  projectDrafts.forEach((project, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = project.name || "Untitled project";
    element("project-select").append(option);
  });
}

element("role-brief").addEventListener("input", () => {
  const role = element("role-brief").value.trim();
  element("role-status").textContent = role
    ? `Interview role: ${role}.`
    : "Enter the role you want to practice for.";
});

element("project-select").addEventListener("change", () => {
  const value = element("project-select").value;
  selectDraft(value === "" ? -1 : Number(value));
});
element("add-project").addEventListener("click", () => {
  saveDraft();
  projectDrafts.push({name: "", goal: "", role: "", architecture: "", decisions: "", source_excerpt: ""});
  projectOptions();
  const index = projectDrafts.length - 1;
  element("project-select").value = String(index);
  selectDraft(index);
});

element("extract-projects").addEventListener("click", async () => {
  if (interviewBusy) return;
  const file = element("resume-file").files[0];
  if (!file) return showError("Choose a resume file first.");
  const kind = file.name.split(".").pop().toLowerCase();
  if (!["pdf", "docx", "txt"].includes(kind) || !file.size || file.size > 5 * 1024 * 1024) {
    return showError("Choose a nonempty PDF, DOCX, or TXT resume smaller than 5 MiB.");
  }
  const button = element("extract-projects");
  button.disabled = true;
  const wasRecordDisabled = record.disabled;
  record.disabled = true;
  interviewBusy = true;
  startInterview.disabled = true;
  updateSendButton();
  element("error").hidden = true;
  element("resume-status").textContent = "Reading your resume and finding projects…";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 75000);
  try {
    const response = await fetch("/api/resume/projects", {method: "POST", body: file,
      headers: {"Content-Type": "application/octet-stream", "X-Resume-Type": kind}, signal: controller.signal});
    let result;
    try { result = await response.json(); }
    catch { throw new Error("Restart the Python server to enable resume upload."); }
    if (!response.ok) throw new Error(response.status === 404
      ? "The running server is outdated. Stop it with Ctrl+C and restart python3 -m backtalk.recorder on this port."
      : result.error || "Resume extraction failed.");
    if (!Array.isArray(result.projects)) throw new Error("Invalid extraction response. Please retry.");
    projectDrafts = result.projects;
    selectedProject = null;
    const targetRole = typeof result.target_role === "string" ? result.target_role.trim() : "";
    element("role-brief").value = targetRole;
    element("role-status").textContent = targetRole
      ? `Found “${targetRole}” in your resume. Edit it if needed.`
      : "No clear role title found. Enter the role you want to practice for.";
    projectOptions();
    element("project-fields").hidden = true;
    element("project-review").hidden = false;
    element("resume-status").textContent = projectDrafts.length
      ? `Found ${projectDrafts.length} project(s). Select one and review its details.`
      : "No projects found. Try a clearer resume or add a missed project below.";
    if (Array.isArray(result.warnings)) element("resume-status").textContent += " " + result.warnings.join(" ");
  } catch (error) {
    const message = error.name === "AbortError" ? "Extraction timed out. Please retry." : error.message;
    element("resume-status").textContent = `Couldn’t extract projects: ${message} Existing drafts are unchanged.`;
    showError(message);
  } finally {
    clearTimeout(timeout);
    button.disabled = false;
    interviewBusy = false;
    record.disabled = wasRecordDisabled;
    startInterview.disabled = recorder?.state === "recording";
    updateSendButton();
  }
});
