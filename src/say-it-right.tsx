import {
  Action,
  ActionPanel,
  Color,
  Detail,
  getPreferenceValues,
  getSelectedText,
  Icon,
  List,
  openExtensionPreferences,
  showToast,
  Toast,
} from "@raycast/api";
import { useEffect, useRef, useState } from "react";
import { NotesView, StreamSnapshot, StreamStore } from "./components/NotesView";
import {
  ChatTurn,
  ParsedCoachOutput,
  streamEnglishCoach,
  streamFollowUpChat,
  streamStandaloneNotes,
} from "./lib/gemini";

interface Preferences {
  geminiApiKey: string;
  geminiModel?: string;
  customModel?: string;
  instantStreaming?: boolean;
}

function resolveModel(prefs: Preferences): string {
  const custom = prefs.customModel?.trim();
  if (custom) {
    return custom.replace(/^models\//, "");
  }
  const selected = prefs.geminiModel?.trim();
  if (!selected || selected.startsWith("gemini-2.5")) {
    return "gemini-3.5-flash-lite";
  }
  return selected;
}

const INITIAL_PARSED: ParsedCoachOutput = {
  best: "",
  hint: "",
  casual: "",
  formal: "",
  concise: "",
  notes: "",
  bestComplete: false,
  hasStructuredMarkers: false,
};

function SentencePreviewView({
  label,
  sentence,
  hint,
  store,
}: {
  label: string;
  sentence: string;
  hint?: string;
  store: StreamStore;
}) {
  useEffect(() => {
    store.onChildMountChange(1);
    return () => {
      store.onChildMountChange(-1);
    };
  }, [store]);

  const md = [
    `### ${label}`,
    "",
    `> **${sentence}**`,
    ...(hint ? ["", `💡 *${hint}*`] : []),
  ].join("\n");

  return (
    <Detail
      navigationTitle={label}
      markdown={md}
      actions={
        <ActionPanel>
          <Action.CopyToClipboard title={`Copy ${label}`} content={sentence} />
          <Action.Paste
            title={`Paste ${label} to Active App`}
            content={sentence}
          />
        </ActionPanel>
      }
    />
  );
}

export default function SayItRightCommand() {
  const prefs = getPreferenceValues<Preferences>();
  const model = resolveModel(prefs);
  const instantStreaming = prefs.instantStreaming ?? true;

  const configRef = useRef({
    apiKey: prefs.geminiApiKey,
    model,
    instantStreaming,
  });
  configRef.current = {
    apiKey: prefs.geminiApiKey,
    model,
    instantStreaming,
  };

  const [searchText, setSearchText] = useState("");
  const [submittedInput, setSubmittedInput] = useState("");
  const [selectedItemId, setSelectedItemId] = useState<string | undefined>();
  const [parsed, setParsed] = useState<ParsedCoachOutput>(INITIAL_PARSED);
  const [chatCount, setChatCount] = useState(0);
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const notesAbortRef = useRef<AbortController | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const childMountCountRef = useRef(0);
  const submittedInputRef = useRef("");

  const snapshotRef = useRef<StreamSnapshot>({
    input: "",
    parsed: INITIAL_PARSED,
    isStreaming: false,
    isNotesLoading: false,
    chatTurns: [],
  });
  const listenersRef = useRef(new Set<() => void>());

  function updateSnapshot(patch: Partial<StreamSnapshot>) {
    snapshotRef.current = { ...snapshotRef.current, ...patch };
    for (const listener of listenersRef.current) {
      listener();
    }
  }

  function ensureNotes(force = false) {
    const snap = snapshotRef.current;
    if (snap.isStreaming || snap.isNotesLoading) return;
    if (!force && snap.parsed.notes.trim()) return;
    if (!snap.input) return;

    notesAbortRef.current?.abort();
    const controller = new AbortController();
    notesAbortRef.current = controller;

    updateSnapshot({
      isNotesLoading: true,
      ...(force ? { parsed: { ...snap.parsed, notes: "" } } : {}),
    });

    const { apiKey, model: currentModel, instantStreaming: currentInstant } =
      configRef.current;

    streamStandaloneNotes({
      apiKey,
      model: currentModel,
      instantStreaming: currentInstant,
      originalInput: snap.input,
      bestSentence: snap.parsed.best || snap.input,
      signal: controller.signal,
      onUpdate: (notesSoFar) => {
        const nextParsed = {
          ...snapshotRef.current.parsed,
          notes: notesSoFar.trim(),
        };
        setParsed(nextParsed);
        updateSnapshot({ parsed: nextParsed });
      },
    })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        showToast({
          style: Toast.Style.Failure,
          title: "Failed to Load Notes",
          message,
        });
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          updateSnapshot({ isNotesLoading: false });
        }
      });
  }

  function askFollowUp(question: string) {
    const trimmedQ = question.trim();
    if (!trimmedQ) return;

    chatAbortRef.current?.abort();
    const controller = new AbortController();
    chatAbortRef.current = controller;

    const currentSnap = snapshotRef.current;
    const previousTurns = currentSnap.chatTurns;
    const turnId = `${Date.now()}-${previousTurns.length + 1}`;

    const newTurn: ChatTurn = {
      id: turnId,
      question: trimmedQ,
      answer: "",
      isStreaming: true,
    };

    const nextTurns = [...previousTurns, newTurn];
    setChatCount(nextTurns.length);
    updateSnapshot({ chatTurns: nextTurns });

    const patchTurn = (turnPatch: Partial<ChatTurn>) => {
      const updated = snapshotRef.current.chatTurns.map((t) =>
        t.id === turnId ? { ...t, ...turnPatch } : t
      );
      updateSnapshot({ chatTurns: updated });
    };

    const { apiKey, model: currentModel, instantStreaming: currentInstant } =
      configRef.current;

    streamFollowUpChat({
      apiKey,
      model: currentModel,
      instantStreaming: currentInstant,
      originalInput: currentSnap.input,
      parsedCoach: currentSnap.parsed,
      previousTurns,
      question: trimmedQ,
      signal: controller.signal,
      onUpdate: (answerSoFar) => {
        patchTurn({ answer: answerSoFar });
      },
    })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        patchTurn({ error: message, isStreaming: false });
        showToast({
          style: Toast.Style.Failure,
          title: "Follow-up Failed",
          message,
        });
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          patchTurn({ isStreaming: false });
        }
      });
  }

  const [streamStore] = useState<StreamStore>(() => ({
    getSnapshot: () => snapshotRef.current,
    subscribe: (listener) => {
      listenersRef.current.add(listener);
      return () => {
        listenersRef.current.delete(listener);
      };
    },
    askFollowUp: (q: string) => askFollowUp(q),
    ensureNotes: (force?: boolean) => ensureNotes(force),
    onChildMountChange: (delta: number) => {
      childMountCountRef.current = Math.max(
        0,
        childMountCountRef.current + delta
      );
      // Restore parent searchText when returning from pushed child views
      if (childMountCountRef.current === 0 && submittedInputRef.current) {
        setSearchText((prev) =>
          prev.trim() === "" ? submittedInputRef.current : prev
        );
      }
    },
  }));

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      notesAbortRef.current?.abort();
      chatAbortRef.current?.abort();
    };
  }, []);

  function runCoach(inputToRun: string) {
    const trimmed = inputToRun.trim();
    if (!trimmed) return;

    abortRef.current?.abort();
    notesAbortRef.current?.abort();
    chatAbortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    submittedInputRef.current = trimmed;
    setSubmittedInput(trimmed);
    setParsed(INITIAL_PARSED);
    setChatCount(0);
    setError(null);
    setIsStreaming(true);
    setSelectedItemId("best");
    updateSnapshot({
      input: trimmed,
      parsed: INITIAL_PARSED,
      isStreaming: true,
      isNotesLoading: false,
      chatTurns: [],
    });

    streamEnglishCoach({
      apiKey: prefs.geminiApiKey,
      model,
      instantStreaming,
      input: trimmed,
      signal: controller.signal,
      onUpdate: (_nextRaw, nextParsed) => {
        setParsed(nextParsed);
        updateSnapshot({ parsed: nextParsed });
      },
    })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        setError(message);
        showToast({
          style: Toast.Style.Failure,
          title: "Gemini Request Failed",
          message,
        });
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsStreaming(false);
          updateSnapshot({ isStreaming: false });
        }
      });
  }

  function handleSearchTextChange(nextText: string) {
    // Ignore spurious search bar changes fired by Raycast while a pushed child view is open
    if (childMountCountRef.current > 0) {
      return;
    }

    setSearchText(nextText);
    const trimmed = nextText.trim();

    if (!trimmed && submittedInputRef.current) {
      abortRef.current?.abort();
      notesAbortRef.current?.abort();
      chatAbortRef.current?.abort();
      submittedInputRef.current = "";
      setIsStreaming(false);
      setSubmittedInput("");
      setParsed(INITIAL_PARSED);
      setChatCount(0);
      setError(null);
      updateSnapshot({
        input: "",
        parsed: INITIAL_PARSED,
        isStreaming: false,
        isNotesLoading: false,
        chatTurns: [],
      });
    }
  }

  async function handleLoadSelectedText() {
    try {
      const selected = (await getSelectedText())
        .trim()
        .replace(/\s*\n+\s*/g, " ");
      if (!selected) {
        await showToast({
          style: Toast.Style.Failure,
          title: "沒有偵測到選取文字",
        });
        return;
      }
      setSearchText(selected);
      runCoach(selected);
    } catch {
      await showToast({
        style: Toast.Style.Failure,
        title: "無法讀取選取文字",
        message: "請確認前景視窗有反白選取的文字",
      });
    }
  }

  const trimmedSearch = searchText.trim();
  const showResults =
    submittedInput.length > 0 && trimmedSearch === submittedInput;

  function renderSharedResultActions(preview?: {
    label: string;
    sentence: string;
    hint?: string;
  }) {
    return (
      <>
        <ActionPanel.Section title="Coaching & Preview">
          <Action.Push
            title="View Learning Notes & AI Chat"
            icon={Icon.Book}
            shortcut={{ modifiers: ["cmd"], key: "l" }}
            target={<NotesView store={streamStore} />}
          />
          {preview && preview.sentence ? (
            <Action.Push
              title="View Full Wrapped Sentence"
              icon={Icon.Eye}
              shortcut={{ modifiers: ["cmd"], key: "p" }}
              target={
                <SentencePreviewView
                  label={preview.label}
                  sentence={preview.sentence}
                  hint={preview.hint}
                  store={streamStore}
                />
              }
            />
          ) : null}
        </ActionPanel.Section>

        {parsed.casual || parsed.formal || parsed.concise ? (
          <ActionPanel.Section title="Quick Copy Tones">
            {parsed.casual ? (
              <Action.CopyToClipboard
                title="Copy Casual Version"
                content={parsed.casual}
                shortcut={{ modifiers: ["cmd"], key: "1" }}
              />
            ) : null}
            {parsed.formal ? (
              <Action.CopyToClipboard
                title="Copy Formal Version"
                content={parsed.formal}
                shortcut={{ modifiers: ["cmd"], key: "2" }}
              />
            ) : null}
            {parsed.concise ? (
              <Action.CopyToClipboard
                title="Copy Concise Version"
                content={parsed.concise}
                shortcut={{ modifiers: ["cmd"], key: "3" }}
              />
            ) : null}
          </ActionPanel.Section>
        ) : null}

        <ActionPanel.Section title="Utility">
          <Action
            title="Regenerate"
            icon={Icon.ArrowClockwise}
            shortcut={{ modifiers: ["cmd"], key: "r" }}
            onAction={() => runCoach(submittedInput)}
          />
          <Action
            title="Polish Selected Text from Active App"
            icon={Icon.Text}
            shortcut={{ modifiers: ["cmd", "shift"], key: "v" }}
            onAction={handleLoadSelectedText}
          />
          <Action
            title="Open Extension Preferences"
            icon={Icon.Gear}
            onAction={openExtensionPreferences}
          />
        </ActionPanel.Section>
      </>
    );
  }

  return (
    <List
      filtering={false}
      isShowingDetail={false}
      isLoading={showResults && isStreaming}
      searchText={searchText}
      onSearchTextChange={handleSearchTextChange}
      selectedItemId={showResults ? selectedItemId : undefined}
      onSelectionChange={(id) => {
        if (id) setSelectedItemId(id);
      }}
      searchBarPlaceholder="輸入英文、中英夾雜、或中文句子，按 Enter 送出…"
    >
      {!showResults ? (
        <List.EmptyView
          icon={Icon.Stars}
          title={trimmedSearch ? "按 Enter 送出改寫" : "Say It Right"}
          description={
            trimmedSearch
              ? trimmedSearch
              : "在上方直接輸入英文、中英夾雜或中文句子，按 Enter 開始改寫（或按 ⌘ + Shift + V 帶入選取文字）"
          }
          actions={
            <ActionPanel>
              {trimmedSearch ? (
                <Action
                  title="Polish & Explain"
                  icon={Icon.Stars}
                  onAction={() => runCoach(trimmedSearch)}
                />
              ) : null}
              <Action
                title="Polish Selected Text from Active App"
                icon={Icon.Text}
                shortcut={{ modifiers: ["cmd", "shift"], key: "v" }}
                onAction={handleLoadSelectedText}
              />
              <Action
                title="Open Extension Preferences"
                icon={Icon.Gear}
                onAction={openExtensionPreferences}
              />
            </ActionPanel>
          }
        />
      ) : error ? (
        <List.Section title="Error">
          <List.Item
            id="error"
            icon={{ source: Icon.ExclamationMark, tintColor: Color.Red }}
            title="Request Failed"
            subtitle={error}
            actions={
              <ActionPanel>
                <Action
                  title="Retry"
                  icon={Icon.ArrowClockwise}
                  shortcut={{ modifiers: ["cmd"], key: "r" }}
                  onAction={() => runCoach(submittedInput)}
                />
                <Action
                  title="Open Extension Preferences"
                  icon={Icon.Gear}
                  onAction={openExtensionPreferences}
                />
              </ActionPanel>
            }
          />
        </List.Section>
      ) : (
        <>
          <List.Section title="Best Result">
            <List.Item
              id="best"
              icon={
                parsed.bestComplete
                  ? { source: Icon.CheckCircle, tintColor: Color.Green }
                  : { source: Icon.Stars, tintColor: Color.Yellow }
              }
              title={{
                value: parsed.best || "Polishing your sentence…",
                tooltip: parsed.best || undefined,
              }}
              accessories={[{ tag: { value: "Best", color: Color.Green } }]}
              actions={
                <ActionPanel>
                  {parsed.best ? (
                    <ActionPanel.Section title="Best Sentence">
                      <Action.CopyToClipboard
                        title="Copy Best Sentence"
                        content={parsed.best}
                      />
                      <Action.Paste
                        title="Paste Best Sentence to Active App"
                        content={parsed.best}
                      />
                    </ActionPanel.Section>
                  ) : null}
                  {renderSharedResultActions({
                    label: "Best Version",
                    sentence: parsed.best,
                    hint: parsed.hint,
                  })}
                </ActionPanel>
              }
            />

            <List.Item
              id="hint"
              icon={{ source: Icon.Info, tintColor: Color.SecondaryText }}
              title={{
                value:
                  parsed.hint ||
                  (isStreaming ? "Translating meaning…" : "—"),
                tooltip: parsed.hint || undefined,
              }}
              accessories={[
                { tag: { value: "中文意思", color: Color.SecondaryText } },
              ]}
              actions={
                <ActionPanel>
                  {parsed.best ? (
                    <ActionPanel.Section title="Copy">
                      <Action.CopyToClipboard
                        title="Copy Best English Sentence"
                        content={parsed.best}
                      />
                      {parsed.hint ? (
                        <Action.CopyToClipboard
                          title="Copy Chinese Meaning"
                          content={parsed.hint}
                        />
                      ) : null}
                    </ActionPanel.Section>
                  ) : null}
                  {renderSharedResultActions({
                    label: "Best Version",
                    sentence: parsed.best,
                    hint: parsed.hint,
                  })}
                </ActionPanel>
              }
            />
          </List.Section>

          <List.Section title="Tone Variations">
            <List.Item
              id="casual"
              icon={{
                source: Icon.Message,
                tintColor: parsed.casual ? Color.Blue : Color.SecondaryText,
              }}
              title={{
                value:
                  parsed.casual || (isStreaming ? "Streaming…" : "—"),
                tooltip: parsed.casual || undefined,
              }}
              accessories={[{ tag: { value: "Casual", color: Color.Blue } }]}
              actions={
                <ActionPanel>
                  {parsed.casual ? (
                    <ActionPanel.Section title="Casual Version">
                      <Action.CopyToClipboard
                        title="Copy Casual Sentence"
                        content={parsed.casual}
                      />
                      <Action.Paste
                        title="Paste Casual Sentence to Active App"
                        content={parsed.casual}
                      />
                    </ActionPanel.Section>
                  ) : null}
                  {renderSharedResultActions({
                    label: "Casual（Slack・口語）",
                    sentence: parsed.casual,
                  })}
                </ActionPanel>
              }
            />

            <List.Item
              id="formal"
              icon={{
                source: Icon.Envelope,
                tintColor: parsed.formal ? Color.Purple : Color.SecondaryText,
              }}
              title={{
                value:
                  parsed.formal || (isStreaming ? "Streaming…" : "—"),
                tooltip: parsed.formal || undefined,
              }}
              accessories={[{ tag: { value: "Formal", color: Color.Purple } }]}
              actions={
                <ActionPanel>
                  {parsed.formal ? (
                    <ActionPanel.Section title="Formal Version">
                      <Action.CopyToClipboard
                        title="Copy Formal Sentence"
                        content={parsed.formal}
                      />
                      <Action.Paste
                        title="Paste Formal Sentence to Active App"
                        content={parsed.formal}
                      />
                    </ActionPanel.Section>
                  ) : null}
                  {renderSharedResultActions({
                    label: "Formal（Email・正式）",
                    sentence: parsed.formal,
                  })}
                </ActionPanel>
              }
            />

            <List.Item
              id="concise"
              icon={{
                source: Icon.Bolt,
                tintColor: parsed.concise ? Color.Orange : Color.SecondaryText,
              }}
              title={{
                value:
                  parsed.concise || (isStreaming ? "Streaming…" : "—"),
                tooltip: parsed.concise || undefined,
              }}
              accessories={[{ tag: { value: "Concise", color: Color.Orange } }]}
              actions={
                <ActionPanel>
                  {parsed.concise ? (
                    <ActionPanel.Section title="Concise Version">
                      <Action.CopyToClipboard
                        title="Copy Concise Sentence"
                        content={parsed.concise}
                      />
                      <Action.Paste
                        title="Paste Concise Sentence to Active App"
                        content={parsed.concise}
                      />
                    </ActionPanel.Section>
                  ) : null}
                  {renderSharedResultActions({
                    label: "Concise（精簡直白）",
                    sentence: parsed.concise,
                  })}
                </ActionPanel>
              }
            />
          </List.Section>

          <List.Section title="Coaching">
            <List.Item
              id="notes"
              icon={{
                source: Icon.Book,
                tintColor:
                  parsed.notes && !isStreaming
                    ? Color.Magenta
                    : Color.SecondaryText,
              }}
              title="Learning Notes & AI Chat"
              subtitle={
                parsed.notes
                  ? "按 Enter 查看文法教學與 AI 追問"
                  : isStreaming
                    ? "Generating grammar & phrase notes…"
                    : "按 Enter 自動載入文法教學與 AI 追問"
              }
              accessories={[
                ...(chatCount > 0
                  ? [
                      {
                        tag: {
                          value: `${chatCount} Q&A`,
                          color: Color.Blue,
                        },
                      },
                    ]
                  : []),
                {
                  tag: {
                    value:
                      parsed.notes && !isStreaming ? "Ready" : "Streaming…",
                    color:
                      parsed.notes && !isStreaming
                        ? Color.Magenta
                        : Color.SecondaryText,
                  },
                },
                { text: "⌘ L" },
              ]}
              actions={
                <ActionPanel>
                  <Action.Push
                    title="View Learning Notes & AI Chat"
                    icon={Icon.Book}
                    target={<NotesView store={streamStore} />}
                  />
                  {parsed.best ? (
                    <Action.CopyToClipboard
                      title="Copy Best Sentence"
                      content={parsed.best}
                    />
                  ) : null}
                  {renderSharedResultActions()}
                </ActionPanel>
              }
            />
          </List.Section>
        </>
      )}
    </List>
  );
}
