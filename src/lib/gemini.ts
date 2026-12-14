export interface ParsedCoachOutput {
  best: string;
  hint: string;
  casual: string;
  formal: string;
  concise: string;
  notes: string;
  bestComplete: boolean;
  hasStructuredMarkers: boolean;
}

export interface ChatTurn {
  id: string;
  question: string;
  answer: string;
  isStreaming: boolean;
  error?: string;
}

export interface FollowUpStreamOptions {
  apiKey: string;
  model: string;
  instantStreaming: boolean;
  originalInput: string;
  parsedCoach: ParsedCoachOutput;
  previousTurns: ChatTurn[];
  question: string;
  signal?: AbortSignal;
  onUpdate: (answerSoFar: string) => void;
}

export interface StreamOptions {
  apiKey: string;
  model: string;
  instantStreaming: boolean;
  input: string;
  signal?: AbortSignal;
  onUpdate: (rawText: string, parsed: ParsedCoachOutput) => void;
}

export class GeminiApiError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "GeminiApiError";
    this.status = status;
  }
}

const SECTION_MARKERS = ["@@BEST@@", "@@HINT@@", "@@CASUAL@@", "@@FORMAL@@", "@@CONCISE@@", "@@NOTES@@"] as const;

const SYSTEM_PROMPT = `You are an expert English communication coach helping a Traditional Chinese (台灣繁體中文) speaker express their thoughts naturally in English.

The user's input may be:
1. Pure or mostly English (possibly rough, wordy, unidiomatic, or with grammar errors)
2. Mixed Chinese and English (中英夾雜, common in tech/workplace contexts)
3. Pure Chinese

Respond strictly using the exact 6 section markers below, in this exact order, with NO preamble before @@BEST@@. Every single section (especially @@NOTES@@) is REQUIRED and must never be left empty:

@@BEST@@
Write ONLY the single most natural, idiomatic English version that accurately conveys the user's intent. Plain text only — no surrounding quotes, no bullet points, no markdown bolding.

@@HINT@@
Write a natural Traditional Chinese (繁體中文) translation of the @@BEST@@ sentence so the user can confirm the nuance.

@@CASUAL@@
Friendly, conversational English version suitable for Slack, team chat, or everyday speaking. Plain text only, no quotes or markdown.

@@FORMAL@@
Polished, professional English version suitable for emails, announcements, or external stakeholders. Plain text only, no quotes or markdown.

@@CONCISE@@
Short, direct, punchy English version with zero fluff. Plain text only, no quotes or markdown.

@@NOTES@@
Write concise, high-value teaching notes in Traditional Chinese (台灣繁體中文習慣用語) using this Markdown bullet structure:
- **批改與句型重點**
  - Compare the user's original input with the revised English: point out 1–3 specific grammar fixes, unnatural Chinglish phrasing, or key sentence structures and explain why the revised phrasing is more natural.
- **實用片語與搭配詞**
  - ` + "`phrase or collocation 1`" + `：繁體中文解釋與用法提示
  - ` + "`phrase or collocation 2`" + `：繁體中文解釋與用法提示`;

function cleanPlainSentence(text: string): string {
  let cleaned = text.trim();
  // Strip accidental surrounding bold markers or wrapping quotes
  if (cleaned.startsWith("**") && cleaned.endsWith("**") && cleaned.length > 4) {
    cleaned = cleaned.slice(2, -2).trim();
  }
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("“") && cleaned.endsWith("”"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

function normalizeMarkers(text: string): string {
  return text
    .replace(/(?:\*\*|#{1,4}\s*)?@@(BEST|HINT|CASUAL|FORMAL|CONCISE|NOTES)@@(?:\*\*)?/gi, (_m, tag: string) => `@@${tag.toUpperCase()}@@`)
    .replace(/(?:\*\*|#{1,4}\s*)?@@(?:NOTE|LEARNING[_ ]NOTES|TEACHING[_ ]NOTES)@@(?:\*\*)?/gi, "@@NOTES@@");
}

export function parseStreamedCoachOutput(rawText: string, isDone = false): ParsedCoachOutput {
  // Hide incomplete trailing marker fragments like "\n@@" or "\n@@HI" while streaming
  const withoutTrailingPartial = isDone
    ? rawText
    : rawText.replace(/\n?(?:\*\*|#{1,4}\s*)?@{1,2}[A-Z_ ]{0,16}@{0,2}$/i, "");
  const sanitized = normalizeMarkers(withoutTrailingPartial);

  const positions: Partial<Record<(typeof SECTION_MARKERS)[number], number>> = {};
  for (const marker of SECTION_MARKERS) {
    const idx = sanitized.indexOf(marker);
    if (idx !== -1) {
      positions[marker] = idx;
    }
  }

  const hasStructuredMarkers = positions["@@BEST@@"] !== undefined;
  if (!hasStructuredMarkers) {
    return {
      best: "",
      hint: "",
      casual: "",
      formal: "",
      concise: "",
      notes: "",
      bestComplete: false,
      hasStructuredMarkers: false,
    };
  }

  function extractSection(current: (typeof SECTION_MARKERS)[number]): string {
    const startIdx = positions[current];
    if (startIdx === undefined) return "";
    const contentStart = startIdx + current.length;

    let nextMarkerIdx = sanitized.length;
    const currentOrder = SECTION_MARKERS.indexOf(current);
    for (let i = currentOrder + 1; i < SECTION_MARKERS.length; i++) {
      const candidatePos = positions[SECTION_MARKERS[i]];
      if (candidatePos !== undefined && candidatePos > startIdx) {
        nextMarkerIdx = candidatePos;
        break;
      }
    }

    return sanitized.slice(contentStart, nextMarkerIdx).trim();
  }

  const best = cleanPlainSentence(extractSection("@@BEST@@"));
  const hint = extractSection("@@HINT@@");
  const casual = cleanPlainSentence(extractSection("@@CASUAL@@"));
  const formal = cleanPlainSentence(extractSection("@@FORMAL@@"));
  const concise = cleanPlainSentence(extractSection("@@CONCISE@@"));
  let notes = extractSection("@@NOTES@@");
  if (notes.startsWith("<") && notes.endsWith(">") && notes.length > 2) {
    notes = notes.slice(1, -1).trim();
  }

  const bestComplete =
    Boolean(best) &&
    (isDone ||
      positions["@@HINT@@"] !== undefined ||
      positions["@@CASUAL@@"] !== undefined ||
      positions["@@NOTES@@"] !== undefined);

  return {
    best,
    hint,
    casual,
    formal,
    concise,
    notes,
    bestComplete,
    hasStructuredMarkers: true,
  };
}

const FOLLOW_UP_SYSTEM_PROMPT = `You are a friendly, sharp English communication coach continuing a 1-on-1 teaching session with a Traditional Chinese (台灣繁體中文) speaker.

You have already helped polish their sentence into English (Best, Casual, Formal, Concise) and provided initial Learning Notes. Now the user is asking a follow-up question about grammar, word nuances, alternative expressions, or extra example sentences.

Guidelines:
- Answer in Traditional Chinese (台灣繁體中文習慣用語) using clean, scannable Markdown.
- Keep explanations clear, practical, and directly focused on what the user asked — no fluff.
- Whenever giving English examples, include natural Traditional Chinese meanings right next to or below them so the nuance is crystal clear.
- Do NOT use @@BEST@@ or other section markers in follow-up answers.`;

export function formatNotesDetailMarkdown(
  originalInput: string,
  parsed: ParsedCoachOutput,
  isStreaming: boolean,
  chatTurns: ChatTurn[] = []
): string {
  const lines: string[] = [
    "### Sentence Comparison",
    "",
    `- **你的原句：** ${originalInput.trim()}`,
  ];

  if (parsed.best) {
    lines.push(`- **最佳改寫：** **${parsed.best}**`);
  }
  if (parsed.hint) {
    lines.push(`- **中文意思：** *${parsed.hint}*`);
  }

  lines.push("", "---", "", "### Learning Notes", "");

  if (parsed.notes) {
    lines.push(parsed.notes);
  } else if (isStreaming) {
    lines.push("_Generating grammar & phrase notes..._");
  } else {
    lines.push("_No notes generated._");
  }

  for (const turn of chatTurns) {
    lines.push("", "---", "", `### 💬 ${turn.question}`, "");
    if (turn.error) {
      lines.push(`> ⚠️ ${turn.error}`);
    } else if (turn.answer) {
      lines.push(turn.answer);
    } else if (turn.isStreaming) {
      lines.push("_Thinking & typing…_");
    }
  }

  lines.push(
    "",
    "---",
    "",
    "*💬 按 `Enter` 追問文法或例句 · 按 `⌘ + Enter` 複製最佳英文句 · 按 `Esc` 返回列表*"
  );

  return lines.join("\n");
}

interface GeminiContentMessage {
  role: "user" | "model";
  parts: Array<{ text: string }>;
}

async function streamGeminiSSE({
  apiKey,
  model,
  instantStreaming,
  systemPrompt,
  contents,
  signal,
  onText,
}: {
  apiKey: string;
  model: string;
  instantStreaming: boolean;
  systemPrompt: string;
  contents: GeminiContentMessage[];
  signal?: AbortSignal;
  onText: (accumulatedText: string) => void;
}): Promise<string> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new GeminiApiError("Gemini API Key is empty. Please set it in Extension Preferences.");
  }

  const cleanModel = model.replace(/^models\//, "");
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    cleanModel
  )}:streamGenerateContent?alt=sse`;

  const buildBody = (withThinkingConfig: boolean) => {
    const generationConfig: Record<string, unknown> = {
      temperature: 0.3,
      maxOutputTokens: 2048,
    };

    if (withThinkingConfig && instantStreaming) {
      if (cleanModel.startsWith("gemini-2.5") && cleanModel.includes("flash")) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      } else {
        generationConfig.thinkingConfig = { thinkingLevel: "MINIMAL" };
      }
    }

    return JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemPrompt }],
      },
      contents,
      generationConfig,
    });
  };

  let response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": trimmedKey,
    },
    body: buildBody(true),
    signal,
  });

  // Fallback without thinkingConfig if a custom/future model rejects thinkingLevel
  if (!response.ok && response.status === 400 && instantStreaming) {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": trimmedKey,
      },
      body: buildBody(false),
      signal,
    });
  }

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const errJson = (await response.json()) as { error?: { message?: string } };
      if (errJson?.error?.message) {
        detail = errJson.error.message;
      }
    } catch {
      // Ignore JSON parse error on non-JSON body
    }
    throw new GeminiApiError(detail, response.status);
  }

  if (!response.body) {
    throw new GeminiApiError("No response stream returned from Gemini API.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let sseBuffer = "";
  let accumulatedText = "";

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") return;

    try {
      const json = JSON.parse(payload) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string; thought?: boolean }>;
          };
        }>;
      };
      const parts = json.candidates?.[0]?.content?.parts;
      if (!parts) return;

      let added = false;
      for (const part of parts) {
        if (part.thought) continue;
        if (typeof part.text === "string" && part.text.length > 0) {
          accumulatedText += part.text;
          added = true;
        }
      }

      if (added) {
        onText(accumulatedText);
      }
    } catch {
      // Ignore partial or malformed SSE line
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    sseBuffer += decoder.decode(value, { stream: true });
    const lines = sseBuffer.split("\n");
    sseBuffer = lines.pop() ?? "";

    for (const line of lines) {
      processLine(line);
    }
  }

  sseBuffer += decoder.decode();
  if (sseBuffer.trim()) {
    for (const line of sseBuffer.split("\n")) {
      processLine(line);
    }
  }

  return accumulatedText;
}

export async function streamEnglishCoach({
  apiKey,
  model,
  instantStreaming,
  input,
  signal,
  onUpdate,
}: StreamOptions): Promise<ParsedCoachOutput> {
  const accumulatedText = await streamGeminiSSE({
    apiKey,
    model,
    instantStreaming,
    systemPrompt: SYSTEM_PROMPT,
    contents: [{ role: "user", parts: [{ text: input }] }],
    signal,
    onText: (textSoFar) => {
      onUpdate(textSoFar, parseStreamedCoachOutput(textSoFar, false));
    },
  });

  const finalParsed = parseStreamedCoachOutput(accumulatedText, true);
  onUpdate(accumulatedText, finalParsed);
  return finalParsed;
}

export async function streamFollowUpChat({
  apiKey,
  model,
  instantStreaming,
  originalInput,
  parsedCoach,
  previousTurns,
  question,
  signal,
  onUpdate,
}: FollowUpStreamOptions): Promise<string> {
  const coachSummary = [
    `Best Version: ${parsedCoach.best}`,
    `Chinese Meaning: ${parsedCoach.hint}`,
    `Casual: ${parsedCoach.casual}`,
    `Formal: ${parsedCoach.formal}`,
    `Concise: ${parsedCoach.concise}`,
    `Learning Notes:\n${parsedCoach.notes}`,
  ].join("\n\n");

  const contents: GeminiContentMessage[] = [
    { role: "user", parts: [{ text: originalInput }] },
    { role: "model", parts: [{ text: coachSummary }] },
  ];

  for (const prev of previousTurns) {
    if (prev.answer.trim()) {
      contents.push({ role: "user", parts: [{ text: prev.question }] });
      contents.push({ role: "model", parts: [{ text: prev.answer }] });
    }
  }

  contents.push({ role: "user", parts: [{ text: question }] });

  return streamGeminiSSE({
    apiKey,
    model,
    instantStreaming,
    systemPrompt: FOLLOW_UP_SYSTEM_PROMPT,
    contents,
    signal,
    onText: onUpdate,
  });
}

const STANDALONE_NOTES_PROMPT = `You are an expert English communication coach helping a Traditional Chinese (台灣繁體中文) speaker.
Given the user's original draft and the polished English version, write concise, high-value teaching notes in Traditional Chinese (台灣繁體中文習慣用語) using this exact Markdown bullet structure (do NOT output @@ markers):

- **批改與句型重點**
  - Point out 1–3 specific grammar fixes, Chinglish improvements, or key sentence structures comparing the original draft and the polished version.
- **實用片語與搭配詞**
  - ` + "`phrase or collocation 1`" + `：繁體中文解釋與用法提示
  - ` + "`phrase or collocation 2`" + `：繁體中文解釋與用法提示`;

export async function streamStandaloneNotes({
  apiKey,
  model,
  instantStreaming,
  originalInput,
  bestSentence,
  signal,
  onUpdate,
}: {
  apiKey: string;
  model: string;
  instantStreaming: boolean;
  originalInput: string;
  bestSentence: string;
  signal?: AbortSignal;
  onUpdate: (notesSoFar: string) => void;
}): Promise<string> {
  const prompt = `Original Draft:\n${originalInput}\n\nPolished English:\n${bestSentence}`;
  return streamGeminiSSE({
    apiKey,
    model,
    instantStreaming,
    systemPrompt: STANDALONE_NOTES_PROMPT,
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    signal,
    onText: onUpdate,
  });
}
