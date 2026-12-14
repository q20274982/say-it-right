import {
  Action,
  ActionPanel,
  Color,
  Detail,
  Icon,
  List,
  useNavigation,
} from "@raycast/api";
import { useEffect, useState } from "react";
import {
  ChatTurn,
  formatNotesDetailMarkdown,
  ParsedCoachOutput,
} from "../lib/gemini";

export interface StreamSnapshot {
  input: string;
  parsed: ParsedCoachOutput;
  isStreaming: boolean;
  isNotesLoading: boolean;
  chatTurns: ChatTurn[];
}

export interface StreamStore {
  getSnapshot: () => StreamSnapshot;
  subscribe: (listener: () => void) => () => void;
  askFollowUp: (question: string) => void;
  ensureNotes: (force?: boolean) => void;
  onChildMountChange: (delta: number) => void;
}

const QUICK_PROMPTS = [
  {
    id: "examples",
    title: "多給我 3 個類似句型的實用職場／日常例句",
    tag: "例句延伸",
  },
  {
    id: "grammar",
    title: "更詳細拆解這句的核心文法結構與時態選擇",
    tag: "文法拆解",
  },
  {
    id: "nuance",
    title: "比較 Best 與 Casual / Formal 在用字與語氣上的細微差異",
    tag: "語氣比較",
  },
  {
    id: "pitfalls",
    title: "這類表達台灣人最常犯的其他中式英文誤區有哪些？",
    tag: "常見誤區",
  },
];

function AskFollowUpView({
  store,
}: {
  store: StreamStore;
}) {
  const { pop } = useNavigation();
  const [question, setQuestion] = useState("");
  const trimmed = question.trim();

  useEffect(() => {
    store.onChildMountChange(1);
    return () => {
      store.onChildMountChange(-1);
    };
  }, [store]);

  function handleSend(text: string) {
    const q = text.trim();
    if (!q) return;
    store.askFollowUp(q);
    pop();
  }

  return (
    <List
      filtering={false}
      isShowingDetail={false}
      searchText={question}
      onSearchTextChange={setQuestion}
      navigationTitle="Ask Follow-up"
      searchBarPlaceholder="輸入想追問的文法、單字差異或例句需求，按 Enter 送出…"
    >
      {trimmed ? (
        <List.Section title="Ask AI Coach">
          <List.Item
            id="custom-question"
            icon={{ source: Icon.Message, tintColor: Color.Magenta }}
            title={trimmed}
            accessories={[
              { tag: { value: "按 Enter 送出", color: Color.Magenta } },
            ]}
            actions={
              <ActionPanel>
                <Action
                  title="Send Question"
                  icon={Icon.Message}
                  onAction={() => handleSend(trimmed)}
                />
              </ActionPanel>
            }
          />
        </List.Section>
      ) : (
        <List.Section title="直接打字輸入你的問題，或選下方常用追問">
          {QUICK_PROMPTS.map((preset) => (
            <List.Item
              key={preset.id}
              id={preset.id}
              icon={{ source: Icon.Stars, tintColor: Color.Magenta }}
              title={preset.title}
              accessories={[
                { tag: { value: preset.tag, color: Color.SecondaryText } },
              ]}
              actions={
                <ActionPanel>
                  <Action
                    title="Ask This Question"
                    icon={Icon.Message}
                    onAction={() => handleSend(preset.title)}
                  />
                </ActionPanel>
              }
            />
          ))}
        </List.Section>
      )}
    </List>
  );
}

interface NotesViewProps {
  store: StreamStore;
}

export function NotesView({ store }: NotesViewProps) {
  const { pop } = useNavigation();
  const [snapshot, setSnapshot] = useState<StreamSnapshot>(() =>
    store.getSnapshot()
  );

  useEffect(() => {
    store.onChildMountChange(1);
    setSnapshot(store.getSnapshot());
    const unsub = store.subscribe(() => {
      setSnapshot(store.getSnapshot());
    });
    return () => {
      unsub();
      store.onChildMountChange(-1);
    };
  }, [store]);

  const { input, parsed, isStreaming, isNotesLoading, chatTurns } = snapshot;

  // Automatically backfill teaching notes if initial stream finished without notes
  useEffect(() => {
    if (!isStreaming && !isNotesLoading && input && !parsed.notes.trim()) {
      store.ensureNotes(false);
    }
  }, [isStreaming, isNotesLoading, input, parsed.notes, store]);

  const anyChatStreaming = chatTurns.some((t) => t.isStreaming);
  const notesActiveLoading = isStreaming || isNotesLoading;
  const markdown = formatNotesDetailMarkdown(
    input,
    parsed,
    notesActiveLoading,
    chatTurns
  );

  return (
    <Detail
      isLoading={notesActiveLoading || anyChatStreaming}
      navigationTitle="Learning Notes"
      markdown={markdown}
      actions={
        <ActionPanel>
          <ActionPanel.Section title="AI Follow-up & Copy">
            <Action.Push
              title="Ask Follow-up Question"
              icon={Icon.Message}
              target={<AskFollowUpView store={store} />}
            />
            {parsed.best ? (
              <Action.CopyToClipboard
                title="Copy Best Sentence"
                content={parsed.best}
              />
            ) : null}
            {parsed.best ? (
              <Action.Paste
                title="Paste Best Sentence to Active App"
                content={parsed.best}
                shortcut={{ modifiers: ["cmd", "shift"], key: "enter" }}
              />
            ) : null}
          </ActionPanel.Section>

          <ActionPanel.Section title="Navigation & Notes">
            <Action
              title="Regenerate Teaching Notes"
              icon={Icon.ArrowClockwise}
              shortcut={{ modifiers: ["cmd"], key: "r" }}
              onAction={() => store.ensureNotes(true)}
            />
            <Action
              title="Back to Results List"
              icon={Icon.ArrowLeft}
              shortcut={{ modifiers: ["cmd"], key: "[" }}
              onAction={pop}
            />
            {parsed.notes ? (
              <Action.CopyToClipboard
                title="Copy All Notes & Q&A (Markdown)"
                content={markdown}
                shortcut={{ modifiers: ["cmd", "shift"], key: "c" }}
              />
            ) : null}
          </ActionPanel.Section>
        </ActionPanel>
      }
    />
  );
}
