# Say It Right

Raycast extension that polishes rough English, Chinglish (中英夾雜), or Chinese drafts into natural English — with a Google Translate–style full-width list, instant streaming, tone variations, and interactive AI grammar coaching.

---

## 安裝方式（跨設備下載／分享給朋友，免裝 Node.js）

### 方式 A：終端機一行指令安裝／更新（Public Repo 適用）
```bash
curl -fsSL https://github.com/<你的GitHub帳號>/say-it-right/releases/latest/download/install.sh | bash
```

### 方式 B：下載 `.zip` 雙擊安裝（適合分享給無開發環境的朋友）
1. 到 GitHub Releases 下載最新的 **`say-it-right.zip`** 並解壓縮。
2. 在 Finder 對 **`install.command`** 點右鍵 → **「打開」**（或在終端機執行 `bash install.command`）。
3. 打開 Raycast 搜尋 **`Say It Right`**（或打 `sir`），首次開啟時貼上 [Google AI Studio API Key](https://aistudio.google.com/apikey) 即可使用。

> **若 GitHub Repo 設為 Private（私人儲存庫）**：在另一台已登入 `gh` CLI 的 Mac 上可執行：
> ```bash
> TMP=$(mktemp -d) && gh release download --repo <你的GitHub帳號>/say-it-right -p "say-it-right.zip" -D "$TMP" && unzip -q "$TMP/say-it-right.zip" -d "$TMP" && bash "$TMP/say-it-right/install.command"
> ```

---

## 操作與快捷鍵

1. **無縫輸入**：打開 `Say It Right` 直接在頂部輸入英文、中英夾雜或中文句子，按 **`Enter`** 送出。
2. **結果列表（全寬單欄）**：
   - **Best**（預設選中）：第一句串流出來即可直接按 **`Enter`** 複製（`⌘ + Enter` 直接貼回前景視窗）。
   - **中文意思**：獨立顯示完整中文語意（在此列按 `Enter` 亦預設複製最佳英文句）。
   - **Casual / Formal / Concise**：上下鍵移到任一語氣按 **`Enter`** 複製，或隨時按 `⌘ + 1` / `⌘ + 2` / `⌘ + 3`。
   - **Learning Notes & AI Chat**：移到此列按 **`Enter`**（或在任何一列按 **`⌘ + L`**）進入全寬教學頁。
3. **全寬教學與 AI 追問頁**：
   - 按 **`Enter`**：開啟追問輸入框（可直接打字追問文法／例句，或點選 4 個常用追問），送出後自動在筆記下方串流多輪回答。
   - 按 **`⌘ + Enter`**：複製最佳英文句。
   - 按 **`Esc`**：返回結果列表。

---

## 開發與發佈新版本（GitHub CI/CD Release）

### 本地開發
```bash
npm install
npm run dev
```

### 觸發 GitHub Release 自動打包發佈
只要推送 `v*` 標籤（或到 GitHub Actions → **Release** 點選 **Run workflow**），GitHub Actions 就會自動編譯並發佈 `say-it-right.zip` 與 `install.sh` 到 Releases：

```bash
git tag v0.1.0
git push origin v0.1.0
```
