"use client";

import { ChangeEvent, DragEvent, useCallback, useEffect, useRef, useState } from "react";
import { generateLocal } from "@/lib/local-ai";
import { extractFiles } from "@/lib/local-documents";

type SourceFile = { name: string; size: number; text: string };
type Answer = { role: "host" | "you"; text: string };
type Assignment = {
  id: string; title: string; instructions: string; notes: string; files: SourceFile[]; brief: string;
  answers: Answer[]; summary: string; paper: string; promptVersion?: number; updatedAt: number; status: "setup" | "interview" | "summary" | "draft";
};
type Screen = "home" | "setup" | "interview" | "summary" | "draft";
type BrowserRecognitionResult = ArrayLike<{ transcript: string }> & { isFinal: boolean };
type BrowserRecognition = { lang: string; continuous: boolean; interimResults: boolean; onstart: (() => void) | null; onresult: ((event: { results: ArrayLike<BrowserRecognitionResult>; resultIndex?: number }) => void) | null; onerror: ((event: { error: string }) => void) | null; onend: (() => void) | null; start(): void; stop(): void };
type RecognitionConstructor = new () => BrowserRecognition;

const STORAGE_KEY = "fieldnotes.assignments.v1";
const newAssignment = (): Assignment => ({ id: crypto.randomUUID(), title: "", instructions: "", notes: "", files: [], brief: "", answers: [], summary: "", paper: "", promptVersion: 0, updatedAt: Date.now(), status: "setup" });
const greeting = "Letâ€™s start with the big picture. What part of this assignment feels most interesting to you?";
const friendlyError = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Please try again.";

function createWritingPrompt(assignment: Assignment) {
  const sources = assignment.files.length
    ? assignment.files.map((file, index) => `SOURCE ${index + 1}: ${file.name}\n${file.text}`).join("\n\n")
    : "No sources were provided.";
  const thoughts = [
    assignment.notes.trim() ? `Starting notes:\n${assignment.notes.trim()}` : "",
    assignment.summary.trim()
      ? `My reviewed thoughts:\n${assignment.summary.trim()}`
      : assignment.answers.filter((answer) => answer.role === "you").map((answer, index) => `Recorded thought ${index + 1}:\n${answer.text.trim()}`).join("\n\n"),
  ].filter(Boolean).join("\n\n") || "No student thoughts were recorded.";

  return `I am a college student preparing a draft that I will review, revise, and take responsibility for. Use the assignment requirements, sources, and my own recorded thoughts below. Treat my thoughts as the main source for my perspective and argument; do not replace them with a generic essay voice.

VOICE AND STYLE
- Make the writing sound like a thoughtful college student explaining their own ideas: clear, direct, specific, and natural, without sounding stiff or overly polished.
- Preserve my point of view, meaning, and distinctive phrases where they fit. Do not invent personal experiences, opinions, or details that I did not provide.
- Use familiar words and concrete language. Use specialized terms only when the assignment or source calls for them, and explain them plainly when useful.
- Vary sentence length and structure naturally. Let paragraphs have a clear point and connect ideas with simple, relevant transitions.
- Avoid canned openings and conclusions, generic filler, repeated claims, formulaic transitions, inflated vocabulary, and phrases that sound like a template.
- Do not add deliberate grammar mistakes, slang, or awkward wording to imitate a student. Keep the draft readable and appropriate for the assignment.
- Do not mention AI, prompts, or these instructions in the draft. Do not claim that research, reading, or experiences occurred unless the supplied material supports that claim.

CONTENT AND ACCURACY
- Follow every requirement, format, length, and citation instruction supplied below. If requirements conflict, point out the conflict in the checklist.
- Build the argument from my recorded thoughts and the supplied sources. Make the reasoning explicit, and use specific source details only when they support the point.
- Never invent facts, quotations, page numbers, source details, or citations. Keep quotations exact and attribute them to the supplied source. Follow the requested citation style; if the style or needed source information is missing, flag it instead of guessing.
- If an important idea, explanation, or piece of evidence is missing, use [NEEDS DETAIL] in the relevant place and say what I should add. Do not fill gaps with assumptions.
- Produce a complete, coherent first draft that I can meaningfully revise. After it, add a brief checklist of the requirements addressed and any [NEEDS DETAIL] items.

ASSIGNMENT TITLE
${assignment.title.trim() || "Untitled assignment"}

ASSIGNMENT REQUIREMENTS
${assignment.instructions.trim() || "No requirements were provided."}

SOURCES
${sources}

MY RECORDED THOUGHTS
${thoughts}

Now create the draft using all instructions above.`;
}

export function WritingStudio() {
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [current, setCurrent] = useState<Assignment | null>(null);
  const [screen, setScreen] = useState<Screen>("home");
  const [loading, setLoading] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("Ready when you are");
  const [textMode, setTextMode] = useState(false);
  const [answerDraft, setAnswerDraft] = useState("");
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState("");
  const [voiceConnected, setVoiceConnected] = useState(false);
  const [voiceDraft, setVoiceDraft] = useState("");
  const [activeSpeaker, setActiveSpeaker] = useState<"host" | "you" | null>(null);
  const recognitionRef = useRef<BrowserRecognition | null>(null);
  const voiceSessionActiveRef = useRef(false);
  const voiceSubmitOnEndRef = useRef(false);
  const voiceTranscriptRef = useRef("");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try { setAssignments(JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]") as Assignment[]); } catch { setAssignments([]); }
    setHydrated(true);
  }, []);
  useEffect(() => {
    if (hydrated) localStorage.setItem(STORAGE_KEY, JSON.stringify(assignments));
  }, [assignments, hydrated]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const persist = useCallback((next: Assignment) => {
    const updated = { ...next, updatedAt: Date.now() };
    setCurrent(updated);
    setAssignments((old) => [updated, ...old.filter((item) => item.id !== updated.id)]);
    return updated;
  }, []);

  const disconnectVoice = useCallback(() => {
    voiceSessionActiveRef.current = false;
    voiceSubmitOnEndRef.current = false;
    recognitionRef.current?.stop(); recognitionRef.current = null;
    voiceTranscriptRef.current = ""; setVoiceDraft("");
    setVoiceConnected(false); setActiveSpeaker(null);
    setStatus("Paused Â· tap the mic when youâ€™re ready");
    if (typeof window !== "undefined") window.speechSynthesis.cancel();
  }, []);

  useEffect(() => () => {
    voiceSessionActiveRef.current = false;
    recognitionRef.current?.stop();
    if (typeof window !== "undefined") window.speechSynthesis.cancel();
  }, []);

  const contextFor = (a: Assignment) => [
    `ASSIGNMENT: ${a.title || "Untitled assignment"}`,
    `INSTRUCTIONS AND RUBRIC:\n${a.instructions || "None supplied"}`,
    `PERSONAL NOTES:\n${a.notes || "None supplied"}`,
    a.brief ? `ASSIGNMENT READ:\n${a.brief}` : "",
    ...a.files.map((f) => `SOURCE â€” ${f.name}:\n${f.text}`),
  ].join("\n\n");

  async function ai(action: string, assignment: Assignment, extra: Record<string, unknown> = {}) {
    return generateLocal(action, contextFor(assignment), assignment.answers.filter((a) => a.role === "you").map((a) => a.text), typeof extra.question === "string" ? extra.question : "", setStatus);
  }

  function makeNew() { disconnectVoice(); const next = newAssignment(); setCurrent(next); setError(""); setScreen("setup"); }
  function continueAssignment(item: Assignment) {
    disconnectVoice(); setCurrent(item);
    setScreen(item.status === "draft" && item.promptVersion !== 2 ? "summary" : item.status);
    setError("");
  }

  async function uploadFiles(files: FileList | File[]) {
    if (!current) return;
    const selected = Array.from(files);
    if (!selected.length) return;
    setError(""); setLoading("files");
    try {
      const extracted = await extractFiles(selected);
      persist({ ...current, files: [...current.files, ...extracted] });
      setNotice(`${extracted.length} file${extracted.length === 1 ? "" : "s"} added`);
    } catch (e) { setError(friendlyError(e)); }
    finally { setLoading(""); }
  }

  async function startInterview() {
    if (!current) return;
    setError("");
    const first = current.answers.length ? current.answers[0] : { role: "host" as const, text: greeting };
    persist({ ...current, answers: current.answers.length ? current.answers : [first], brief: current.brief || "Weâ€™ll use the assignment details and your ideas to guide this conversation.", status: "interview" });
    setScreen("interview"); setTranscriptOpen(false);
    setStatus("Tap the mic when youâ€™re ready to answer");
    if ("speechSynthesis" in window) window.speechSynthesis.speak(new SpeechSynthesisUtterance(first.text));
  }

  function connectVoice() {
    const speechWindow = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
    const Speech = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Speech) { setTextMode(true); setError("Voice input is unavailable in this browser. You can keep going by typing."); return; }
    voiceTranscriptRef.current = ""; setVoiceDraft("");
    voiceSubmitOnEndRef.current = false; voiceSessionActiveRef.current = true;
    const startRecognition = () => {
      if (!voiceSessionActiveRef.current) return;
      try {
        const recognition = new Speech(); recognition.lang = "en-US"; recognition.continuous = true; recognition.interimResults = true;
        recognition.onstart = () => { setVoiceConnected(true); setActiveSpeaker("you"); setStatus("Listening. Tap the mic when you finish your thought."); setError(""); };
        recognition.onresult = (event) => {
          let finalized = ""; let interim = "";
          for (let i = event.resultIndex || 0; i < event.results.length; i += 1) {
            const result = event.results[i];
            const phrase = result[0]?.transcript?.trim();
            if (!phrase) continue;
            if (result.isFinal) finalized += `${finalized ? " " : ""}${phrase}`;
            else interim += `${interim ? " " : ""}${phrase}`;
          }
          if (finalized) voiceTranscriptRef.current = `${voiceTranscriptRef.current}${voiceTranscriptRef.current ? " " : ""}${finalized}`;
          setVoiceDraft(`${voiceTranscriptRef.current}${interim ? `${voiceTranscriptRef.current ? " " : ""}${interim}` : ""}`);
        };
        recognition.onerror = (event) => {
          if (event.error === "no-speech" || event.error === "aborted") return;
          voiceSessionActiveRef.current = false; setVoiceConnected(false); setActiveSpeaker(null); setStatus("Ready for your answer");
          setError(event.error === "not-allowed" ? "Allow microphone access in your browser, or choose text mode." : "Voice input stopped. Tap the mic to try again, or type your answer.");
        };
        recognition.onend = () => {
          if (recognitionRef.current === recognition) recognitionRef.current = null;
          if (voiceSubmitOnEndRef.current) {
            voiceSubmitOnEndRef.current = false; voiceSessionActiveRef.current = false;
            const transcript = voiceTranscriptRef.current.trim(); voiceTranscriptRef.current = ""; setVoiceDraft("");
            setVoiceConnected(false); setActiveSpeaker(null);
            if (transcript) void sendAnswer(transcript);
            else setStatus("I didnâ€™t catch anything. Tap the mic to try again.");
          } else if (voiceSessionActiveRef.current) {
            setStatus("Still listening. Take your time.");
            window.setTimeout(startRecognition, 250);
          } else {
            setVoiceConnected(false); setActiveSpeaker(null);
          }
        };
        recognitionRef.current = recognition; recognition.start();
      } catch {
        voiceSessionActiveRef.current = false; setVoiceConnected(false); setActiveSpeaker(null);
        setTextMode(true); setError("Voice input couldnâ€™t start. You can keep going by typing.");
      }
    };
    startRecognition();
  }

  function finishVoiceAnswer() {
    if (!recognitionRef.current) {
      voiceSessionActiveRef.current = false;
      const transcript = voiceTranscriptRef.current.trim(); voiceTranscriptRef.current = ""; setVoiceDraft("");
      setVoiceConnected(false); setActiveSpeaker(null);
      if (transcript) void sendAnswer(transcript);
      else setStatus("I didnâ€™t catch anything. Tap the mic to try again.");
      return;
    }
    voiceSubmitOnEndRef.current = true; voiceSessionActiveRef.current = false;
    setStatus("Finishing your thoughtâ€¦"); setActiveSpeaker(null);
    recognitionRef.current.stop();
  }

  async function sendAnswer(content: string) {
    content = content.trim(); if (!current || !content) return;
    const withAnswer = persist({ ...current, answers: [...current.answers, { role: "you", text: content }] });
    setAnswerDraft(""); setError("");
    try {
      setStatus("Thinking it through on your deviceâ€¦");
      const reply = await ai("question", withAnswer, { question: content });
      persist({ ...withAnswer, answers: [...withAnswer.answers, { role: "host", text: reply }] });
      setStatus("Your turn Â· tap the mic or write a reply");
      if ("speechSynthesis" in window && !textMode) {
        const utterance = new SpeechSynthesisUtterance(reply);
        utterance.onstart = () => setActiveSpeaker("host"); utterance.onend = () => setActiveSpeaker(null);
        window.speechSynthesis.speak(utterance);
      }
    } catch (e) { setError(friendlyError(e)); setStatus("Your turn"); }
  }

  async function sendTypedAnswer() { await sendAnswer(answerDraft); }
  async function finishInterview() {
    if (!current) return;
    disconnectVoice(); setError("");
    const studentThoughts = current.answers
      .filter((answer) => answer.role === "you")
      .map((answer) => answer.text.trim())
      .filter(Boolean);
    if (!studentThoughts.length) {
      setError("Add at least one thought to the conversation before finishing.");
      return;
    }
    const next = persist({ ...current, summary: studentThoughts.join("\n\n"), status: "summary" });
    setCurrent(next); setScreen("summary");
  }

  function buildPrompt() {
    if (!current) return;
    setError("");
    try {
      const text = createWritingPrompt(current);
      if (!text.trim()) throw new Error("The prompt is empty. Your notes are still savedâ€”please try again.");
      const next = persist({ ...current, paper: text, promptVersion: 2, status: "draft" });
      setCurrent(next); setScreen("draft");
    } catch (e) { setError(friendlyError(e)); }
    finally { setLoading(""); }
  }

  async function copyPrompt() {
    if (!current?.paper) return;
    try {
      await navigator.clipboard.writeText(current.paper);
      setNotice("Prompt copied. Paste it into your AI.");
    } catch {
      setError("I couldnâ€™t copy it automatically. Select the prompt above and copy it.");
    }
  }

  function downloadPrompt() {
    if (!current?.paper) return;
    const blob = new Blob([current.paper], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a"); link.href = url; link.download = `${current.title.trim() || "fieldnotes-prompt"}.txt`; link.click();
    URL.revokeObjectURL(url);
  }

  function renameField(key: "title" | "instructions" | "notes", value: string) { if (current) persist({ ...current, [key]: value }); }
  function removeFile(name: string) { if (current) persist({ ...current, files: current.files.filter((file) => file.name !== name) }); }
  function openSummary() { disconnectVoice(); setScreen("summary"); if (current) persist({ ...current, status: "summary" }); }
  function handleFileChange(event: ChangeEvent<HTMLInputElement>) { if (event.target.files) void uploadFiles(event.target.files); event.target.value = ""; }
  function onDrop(event: DragEvent<HTMLDivElement>) { event.preventDefault(); setDragging(false); void uploadFiles(event.dataTransfer.files); }

  const currentQuestion = current?.answers.filter((a) => a.role === "host").at(-1)?.text || greeting;

  return <main className="app-shell">
    {notice && <div className="toast" role="status">{notice}</div>}
    <header className="topbar">
      <button className="brand" onClick={() => { disconnectVoice(); setScreen("home"); setCurrent(null); }} aria-label="Fieldnotes home"><span className="brand-mark"><Icon name="leaf" /></span><span>fieldnotes</span></button>
      <span className="topbar-note">A little more you in every word.</span>
      <div className="avatar" aria-label="Your writing space">Y</div>
    </header>

    {screen === "home" && <section className="home-wrap">
      <div className="home-eyebrow"><span className="eyebrow-dot" /> YOUR WRITING SPACE</div>
      <div className="hero-row"><div><h1>Good ideas deserve<br /><em>room to grow.</em></h1><p className="hero-copy">Think it through out loud. Then write it your way.</p></div><button className="primary-button create-button" onClick={makeNew}><Icon name="plus" /> New assignment</button></div>
      <div className="home-rule" />
      <div className="section-heading"><div><span className="overline">THE DESK</span><h2>Your assignments</h2></div><span className="muted-count">{assignments.length ? `${assignments.length} saved` : "A fresh start"}</span></div>
      {assignments.length === 0 ? <div className="empty-state"><div className="empty-art"><span className="paper-line" /><span className="paper-line short" /><span className="paper-sun" /><span className="paper-line" /></div><h3>Your desk is clear.</h3><p>Start with the assignment. Weâ€™ll take it one thoughtful question at a time.</p><button className="text-button" onClick={makeNew}>Start your first assignment <Icon name="arrow" /></button></div> : <div className="assignment-grid">{assignments.map((item, i) => <button className="assignment-card" key={item.id} onClick={() => continueAssignment(item)}><span className={`card-index tone-${i % 3}`}>{String(assignments.length - i).padStart(2, "0")}</span><span className="card-title">{item.title || "Untitled assignment"}</span><span className="card-date">{new Date(item.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })} <span className="dot-sep">Â·</span> {item.status === "draft" ? (item.promptVersion ? "Prompt ready" : "Review your ideas") : item.status === "interview" ? "Interview in progress" : item.status === "summary" ? "Review your ideas" : "In progress"}</span><span className="card-arrow"><Icon name="arrow" /></span></button>)}</div>}
      <div className="home-footer"><span>YOUR IDEAS, IN YOUR WORDS.</span><span>FIELDNOTES Â· MADE FOR THE MESSY MIDDLE</span></div>
    </section>}

    {screen === "setup" && current && <section className="flow-wrap setup-wrap">
      <button className="back-link" onClick={() => setScreen("home")}><Icon name="arrow-left" /> All assignments</button>
      <div className="flow-intro"><span className="overline">01 / SET THE SCENE</span><h1>Start with what<br /><em>youâ€™ve been given.</em></h1><p>Drop in the prompt, the readings, the half-formed notes. You donâ€™t need to have it all figured out.</p></div>
      <div className="form-stack">
        <label className="field-label">A name for this one<input className="title-input" value={current.title} onChange={(e) => renameField("title", e.target.value)} placeholder="e.g. The American Dream, revisited" /></label>
        <label className="field-label">The assignment <span className="field-hint">prompt, rubric, anything your instructor shared</span><textarea className="large-textarea" rows={6} value={current.instructions} onChange={(e) => renameField("instructions", e.target.value)} placeholder="Paste the assignment instructions or grading rubric hereâ€¦" /></label>
        <div className="field-label">Course materials <span className="field-hint">readings, articles, notes Â· PDF, DOCX, TXT Â· up to 4 MB total per upload</span>
          <div className={`dropzone ${dragging ? "is-dragging" : ""}`} onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
            <input id="source-files" type="file" accept=".pdf,.docx,.txt,.md" multiple onChange={handleFileChange} hidden />
            <label htmlFor="source-files" className="upload-circle"><Icon name="upload" /></label>
            <p><label htmlFor="source-files" className="inline-link">Choose files</label> or drop them here</p><span>Weâ€™ll pull out the text so itâ€™s ready to think with.</span>
          </div>
          {current.files.length > 0 && <div className="file-list">{current.files.map((file) => <div className="file-row" key={file.name}><span className="file-icon">{file.name.split(".").pop()?.toUpperCase()}</span><span className="file-name">{file.name}<small>{(file.size / 1024).toFixed(0)} KB Â· text ready</small></span><button className="icon-button" onClick={() => removeFile(file.name)} aria-label={`Remove ${file.name}`}><Icon name="x" /></button></div>)}</div>}
        </div>
        <label className="field-label">Something youâ€™ve been thinking <span className="field-hint">optional Â· notes, questions, a starting point</span><textarea className="notes-textarea" rows={3} value={current.notes} onChange={(e) => renameField("notes", e.target.value)} placeholder="I keep coming back toâ€¦" /></label>
        <div className="setup-bottom"><span className="privacy-note"><Icon name="lock" /> AI runs on this device. First AI reply downloads a model (~483 MB); voice uses your browserâ€™s speech service.</span><button className="primary-button" onClick={() => void startInterview()} disabled={!!loading || (!current.instructions.trim() && current.files.length === 0)}>Start the conversation <Icon name="arrow" /></button></div>
        {error && <p className="error-note" role="alert">{error}</p>}
      </div>
    </section>}

    {screen === "interview" && current && <section className="interview-wrap">
      <div className="interview-header"><button className="back-link" onClick={() => { disconnectVoice(); setScreen("setup"); }}><Icon name="arrow-left" /> Assignment</button><span className="interview-progress"><i /> A THOUGHTFUL CONVERSATION</span><button className="end-link" onClick={() => void finishInterview()} disabled={!!loading}>{loading === "summary" ? "Making sense of itâ€¦" : "Finish interview"}</button></div>
      <details className="brief-note"><summary><Icon name="spark" /> A quick read on your assignment</summary><p>{current.brief || "Your assignment notes will show up here."}</p></details>
      <div className="interview-center"><div className={`sound-orbit ${activeSpeaker ? `speaking-${activeSpeaker}` : ""} ${voiceConnected ? "is-live" : ""}`}><div className="orbit orbit-one" /><div className="orbit orbit-two" /><div className="orbit-core"><span className="wave"><i /><i /><i /><i /><i /></span></div><span className="orbit-spark spark-one" /><span className="orbit-spark spark-two" /></div>
        <div className="status-line"><span className={`status-dot ${voiceConnected ? "live" : ""}`} />{status}</div>
        <div className="question-block"><span className="overline">A QUESTION TO SIT WITH</span><h1>{currentQuestion}</h1></div>
        <div className="mic-row"><button className={`mic-button ${voiceConnected ? "mic-live" : ""}`} onClick={() => voiceConnected ? finishVoiceAnswer() : connectVoice()} aria-label={voiceConnected ? "Finish and send your thought" : "Start voice interview"}><Icon name={voiceConnected ? "check" : "mic"} /></button><span>{voiceConnected ? "Tap when youâ€™re finished" : "Tap to talk"}</span></div>
        {voiceConnected && <p className="voice-capture" aria-live="polite">{voiceDraft || "Your mic stays on while you think. Tap when youâ€™re finished."}</p>}
        <button className="switch-mode" onClick={() => setTextMode((v) => !v)}>{textMode ? "Voice mode is on" : "Prefer typing?"} <span>{textMode ? "Hide text reply" : "Write a reply"}</span></button>
        {textMode && <div className="quick-reply"><textarea value={answerDraft} onChange={(e) => setAnswerDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void sendTypedAnswer(); } }} placeholder="Take your time. Whatâ€™s on your mind?" rows={3} /><button className="primary-button" onClick={() => void sendTypedAnswer()} disabled={!answerDraft.trim()}>Send thought <Icon name="arrow" /></button></div>}
        {loading && <p className="loading-note interview-error">{status}</p>}{error && <p className="error-note interview-error" role="alert">{error}</p>}
      </div>
      <div className="transcript-panel"><button onClick={() => setTranscriptOpen((open) => !open)} className="transcript-toggle"><span><Icon name="notes" /> Conversation notes <span className="transcript-count">{current.answers.filter((a) => a.role === "you").length} thoughts</span></span><Icon name={transcriptOpen ? "chevron-up" : "chevron-down"} /></button>{transcriptOpen && <div className="transcript-list">{current.answers.map((a, i) => <p key={`${i}-${a.role}`}><span>{a.role === "you" ? "YOU" : "FIELDNOTES"}</span>{a.text}</p>)}</div>}</div>
    </section>}

    {screen === "summary" && current && <section className="flow-wrap review-wrap"><button className="back-link" onClick={() => { setScreen("interview"); setCurrent({ ...current, status: "interview" }); }}><Icon name="arrow-left" /> Back to the conversation</button><div className="flow-intro"><span className="overline">02 / YOUR THINKING, GATHERED</span><h1>Hereâ€™s what I<br /><em>heard in your words.</em></h1><p>Read it through. Change anything that doesnâ€™t sound like you. This is your thinking, before it becomes a paper.</p></div><div className="summary-card"><div className="summary-card-top"><span><Icon name="spark" /> YOUR IDEAS, SO FAR</span><span className="edit-hint">EDIT FREELY</span></div><textarea className="summary-editor" value={current.summary} onChange={(e) => persist({ ...current, summary: e.target.value })} rows={Math.max(12, current.summary.split("\n").length + 2)} /><div className="summary-footer"><span>{current.answers.filter((a) => a.role === "you").length} thoughts from your conversation</span><button className="text-button" onClick={() => { setScreen("interview"); setCurrent({ ...current, status: "interview" }); }}>Add another thought <Icon name="arrow" /></button></div></div>{error && <p className="error-note" role="alert">{error}</p>}<div className="review-bottom"><span className="privacy-note"><Icon name="check" /> The prompt includes your requirements, sources, and thoughts.</span><button className="primary-button" onClick={() => buildPrompt()} disabled={!current.summary.trim()}><>Build my AI prompt <Icon name="arrow" /></></button></div></section>}

    {screen === "draft" && current && <section className="draft-wrap"><div className="draft-top"><button className="back-link" onClick={openSummary}><Icon name="arrow-left" /> Your ideas</button><div className="draft-actions"><span className="word-count">{current.paper.length.toLocaleString()} CHARACTERS</span><button className="secondary-button" onClick={downloadPrompt} disabled={loading === "export"}>{loading === "export" ? "Preparingâ€¦" : <><Icon name="download" /> Download .txt</>}</button><button className="primary-button compact" onClick={() => { void copyPrompt(); }}><Icon name="copy" /> Copy prompt</button></div></div><div className="draft-heading"><span className="overline">03 / YOUR AI PROMPT</span><h1>{current.title || "Untitled assignment"}</h1><p>Copy this prompt into your preferred AI in a separate tab. It includes your requirements, sources, and recorded thoughts.</p></div><div className="editor-card"><div className="editor-toolbar"><span><span className="editor-dot" /> SAVED IN THIS BROWSER</span><span>EDIT ANYTHING YOU LIKE</span></div><textarea className="paper-editor" value={current.paper} onChange={(e) => persist({ ...current, paper: e.target.value })} rows={30} aria-label="Edit your AI prompt" /></div>{error && <p className="error-note" role="alert">{error}</p>}<div className="draft-bottom"><button className="text-button" onClick={() => { setScreen("interview"); persist({ ...current, status: "interview" }); }}>Back to the conversation <Icon name="arrow" /></button></div></section>}
  </main>;
}

function Icon({ name }: { name: string }) {
  const common = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true as const };
  const paths: Record<string, React.ReactNode> = {
    leaf: <><path d="M20.5 3.5C12 3.5 5 5.5 5 13a6 6 0 0 0 6 6c7.5 0 9.5-7 9.5-15.5Z"/><path d="M3.5 21c3-6 7-9 13-12"/></>,
    plus: <><path d="M12 5v14M5 12h14"/></>, arrow: <><path d="M4.5 12h14M12 5.5l6.5 6.5-6.5 6.5"/></>, "arrow-left": <><path d="M19.5 12h-14M12 5.5 5.5 12l6.5 6.5"/></>, upload: <><path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5"/><path d="M5 15v4h14v-4"/></>, x: <><path d="m6 6 12 12M18 6 6 18"/></>, lock: <><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></>, mic: <><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v3m-4 0h8"/></>, pause: <><path d="M9 5v14M15 5v14"/></>, notes: <><path d="M5 4h14v16H5zM8 8h8M8 12h8M8 16h5"/></>, "chevron-down": <><path d="m6 9 6 6 6-6"/></>, "chevron-up": <><path d="m6 15 6-6 6 6"/></>, spark: <><path d="m12 3 1.4 5.6L19 10l-5.6 1.4L12 17l-1.4-5.6L5 10l5.6-1.4L12 3Z"/><path d="m19 16 .7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7L19 16Z"/></>, download: <><path d="M12 4v11m0 0 4-4m-4 4-4-4"/><path d="M5 17v3h14v-3"/></>, copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></>, check: <><path d="m5 12 4.5 4.5L19 7"/></>,
  };
  return <svg {...common}>{paths[name] || <circle cx="12" cy="12" r="8" />}</svg>;
}

