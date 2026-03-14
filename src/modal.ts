import {
  App,
  Modal,
  TFile,
  fuzzySearch,
  prepareQuery,
  setIcon,
} from "obsidian";
import type AdvancedCommandPalettePlugin from "./plugin";
import { ObsidianCommand, ResultItem, MAX_RECENT_COMMANDS } from "./types";

export class AdvancedCommandPaletteModal extends Modal {
  private plugin: AdvancedCommandPalettePlugin;
  private searchInput: HTMLInputElement;
  private recentSection: HTMLElement;
  private resultsContainer: HTMLElement;
  private selectedIndex = 0;
  private capturingHotkey = false;
  private recentCards: HTMLElement[] = [];
  private recentFiles: TFile[] = [];
  private recentTabIndex = -1;
  private showingHidden = false;
  private results: ResultItem[] = [];
  private searchTimeout: ReturnType<typeof setTimeout> | null = null;
  private currentQuery = "";

  constructor(app: App, plugin: AdvancedCommandPalettePlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen() {
    this.modalEl.addClass("acp-modal");
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("acp-content");

    // Search bar
    const searchWrap = contentEl.createDiv("acp-search-wrap");
    const searchIcon = searchWrap.createDiv("acp-search-icon");
    setIcon(searchIcon, "search");
    this.searchInput = searchWrap.createEl("input", {
      type: "text",
      placeholder: "Search commands, files, or content…",
      cls: "acp-search-input",
    });

    // Recent files
    this.recentSection = contentEl.createDiv("acp-recent-section");
    this.renderRecentFiles();

    // Results
    this.resultsContainer = contentEl.createDiv("acp-results-container");
    this.renderDefaultCommands();

    // Events
    this.searchInput.addEventListener("input", () => this.handleInput());
    this.searchInput.addEventListener("keydown", (e) => this.handleKeyDown(e));

    // Suppress hover while typing/using keyboard; re-enable on real mouse movement
    this.searchInput.addEventListener("keypress", () => {
      this.resultsContainer.addClass("acp-no-hover");
    });
    this.resultsContainer.addEventListener("mousemove", () => {
      this.resultsContainer.removeClass("acp-no-hover");
    });

    setTimeout(() => this.searchInput.focus(), 30);
  }

  onClose() {
    if (this.searchTimeout) clearTimeout(this.searchTimeout);
    this.contentEl.empty();
  }

  // ── Recent files ────────────────────────────────────────────────────────────

  private renderRecentFiles() {
    this.recentSection.empty();

    this.recentCards = [];
    this.recentFiles = [];
    this.recentTabIndex = -1;

    if (!this.plugin.settings.showRecentFiles) return;

    const rawPaths: string[] =
      (this.app.workspace as any).getLastOpenFiles?.() ?? [];

    const files = rawPaths
      .map((p) => this.app.vault.getAbstractFileByPath(p))
      .filter((f): f is TFile => f instanceof TFile)
      .slice(0, 10);

    if (files.length === 0) return;

    this.recentFiles = files;

    this.recentSection.createDiv("acp-section-label").setText("Recent Files");

    const grid = this.recentSection.createDiv("acp-recent-grid");

    files.forEach((file) => {
      const card = grid.createDiv("acp-recent-card");

      const icon = card.createDiv("acp-recent-card-icon");
      setIcon(icon, "file-text");

      card.createDiv("acp-recent-card-name").setText(file.basename);

      card.addEventListener("click", () => {
        this.openFile(file);
        this.close();
      });

      this.recentCards.push(card);
    });

    // Smooth horizontal scroll from vertical wheel
    let scrollTarget = grid.scrollLeft;
    let scrolling = false;

    const smoothScroll = () => {
      const diff = scrollTarget - grid.scrollLeft;
      if (Math.abs(diff) < 0.5) {
        grid.scrollLeft = scrollTarget;
        scrolling = false;
        return;
      }
      grid.scrollLeft += diff * 0.2;
      requestAnimationFrame(smoothScroll);
    };

    grid.addEventListener("wheel", (e) => {
      if (e.deltaY !== 0) {
        e.preventDefault();
        scrollTarget = Math.max(
          0,
          Math.min(
            grid.scrollWidth - grid.clientWidth,
            scrollTarget + e.deltaY
          )
        );
        if (!scrolling) {
          scrolling = true;
          requestAnimationFrame(smoothScroll);
        }
      }
    }, { passive: false });
  }

  // ── Default state (no query) ─────────────────────────────────────────────────

  private renderDefaultCommands() {
    this.resultsContainer.empty();
    this.results = [];
    this.selectedIndex = 0;
    this.showingHidden = false;

    const hiddenSet = new Set(this.plugin.settings.hiddenCommands);
    const recent = this.plugin.settings.recentCommands;
    const recentSet = new Set(recent);
    const commands = this.getAllCommands();

    // Recent commands first (in order of recency), then the rest alphabetically
    const allSorted = [
      ...recent
        .map((id) => commands.find((c) => c.id === id))
        .filter((c): c is ObsidianCommand => c !== undefined),
      ...commands.filter((c) => !recentSet.has(c.id)),
    ];

    const visible = allSorted.filter((c) => !hiddenSet.has(c.id));
    const hiddenCmds = allSorted.filter((c) => hiddenSet.has(c.id));

    // "X entries hidden" label
    if (hiddenCmds.length > 0) {
      this.renderHiddenLabel(hiddenCmds);
    }

    const list = this.resultsContainer.createDiv("acp-list");

    visible.forEach((cmd, i) => {
      this.results.push({
        type: "command",
        title: cmd.name,
        command: cmd,
        action: () => this.runCommand(cmd),
      });
      const el = this.buildCommandEl(list, cmd);
      if (i === 0) el.addClass("acp-selected");
    });
  }

  private renderHiddenLabel(
    hiddenCmds: ObsidianCommand[]
  ) {
    const count = hiddenCmds.length;
    if (count === 0) return;

    const label = this.resultsContainer.createDiv("acp-hidden-label");
    const iconEl = label.createDiv("acp-hidden-label-icon");
    setIcon(iconEl, "eye-off");
    const textEl = label.createSpan();
    textEl.setText(`${count} ${count === 1 ? "entry" : "entries"} hidden`);

    label.addEventListener("click", () => {
      this.showingHidden = !this.showingHidden;
      if (this.showingHidden) {
        let hiddenList = this.resultsContainer.querySelector(".acp-hidden-list") as HTMLElement;
        if (!hiddenList) {
          hiddenList = this.resultsContainer.createDiv("acp-hidden-list");
          label.after(hiddenList);

          hiddenCmds.forEach((cmd) => {
            this.buildHiddenCommandEl(hiddenList, cmd, label, textEl, iconEl);
          });
        }
        hiddenList.show();
        label.addClass("acp-hidden-label-active");
        iconEl.empty();
        setIcon(iconEl, "eye");
      } else {
        const hiddenList = this.resultsContainer.querySelector(".acp-hidden-list") as HTMLElement;
        if (hiddenList) hiddenList.hide();
        label.removeClass("acp-hidden-label-active");
        iconEl.empty();
        setIcon(iconEl, "eye-off");
      }
    });
  }

  private buildHiddenCommandEl(container: HTMLElement, cmd: ObsidianCommand, labelEl: HTMLElement, labelTextEl: HTMLElement, labelIconEl: HTMLElement): HTMLElement {
    const el = container.createDiv("acp-result-item acp-hidden-item");

    const iconEl = el.createDiv("acp-item-icon");
    setIcon(iconEl, "eye-off");

    const content = el.createDiv("acp-item-content");
    content.createDiv("acp-item-name").setText(cmd.name);

    // Click to unhide
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const idx = this.plugin.settings.hiddenCommands.indexOf(cmd.id);
      if (idx !== -1) this.plugin.settings.hiddenCommands.splice(idx, 1);
      this.plugin.saveSettings();
      el.remove();

      // Update label count
      const remaining = this.plugin.settings.hiddenCommands.length;
      if (remaining === 0) {
        labelEl.remove();
        container.remove();
      } else {
        labelTextEl.setText(`${remaining} ${remaining === 1 ? "entry" : "entries"} hidden`);
      }
    });

    return el;
  }

  // ── Search ───────────────────────────────────────────────────────────────────

  private handleInput() {
    this.recentTabIndex = -1;
    this.clearRecentHighlight();
    this.resultsContainer.addClass("acp-no-hover");
    const query = this.searchInput.value.trim();
    this.currentQuery = query;

    if (this.searchTimeout) clearTimeout(this.searchTimeout);

    if (!query) {
      this.recentSection.show();
      this.renderDefaultCommands();
      return;
    }

    this.recentSection.hide();
    this.runSyncSearch(query);

    // Content search runs after a short delay
    this.searchTimeout = setTimeout(() => {
      if (this.currentQuery === query) this.runContentSearch(query);
    }, 280);
  }

  private runSyncSearch(query: string) {
    this.resultsContainer.empty();
    this.results = [];
    this.selectedIndex = 0;

    const pq = prepareQuery(query);
    const hiddenSet = new Set(this.plugin.settings.hiddenCommands);

    // Collect all matches into one list
    type Match =
      | { kind: "cmd"; cmd: ObsidianCommand; score: number }
      | { kind: "file"; file: TFile; score: number };

    const all: Match[] = [];

    // Commands
    const matchingHidden: ObsidianCommand[] = [];
    for (const cmd of this.getAllCommands()) {
      let best = fuzzySearch(pq, cmd.name)?.score ?? null;

      const aliases = this.plugin.settings.aliases[cmd.id] ?? [];
      for (const alias of aliases) {
        const s = fuzzySearch(pq, alias)?.score ?? null;
        if (s !== null && (best === null || s > best)) best = s;
      }

      if (best === null) {
        best = this.charFreqScore(query, cmd.name);
        if (best === null) {
          for (const alias of aliases) {
            const s = this.charFreqScore(query, alias);
            if (s !== null) { best = s; break; }
          }
        }
      }

      if (best !== null) {
        if (hiddenSet.has(cmd.id)) {
          matchingHidden.push(cmd);
        } else {
          all.push({ kind: "cmd", cmd, score: best });
        }
      }
    }

    // Files by name
    const searchFiles = this.plugin.settings.searchAllFileTypes
      ? this.app.vault.getFiles()
      : this.app.vault.getMarkdownFiles();
    for (const file of searchFiles) {
      let s = fuzzySearch(pq, file.basename)?.score ?? null;
      if (s === null) s = this.charFreqScore(query, file.basename);
      if (s !== null) all.push({ kind: "file", file, score: s });
    }

    // Sort everything by score descending
    all.sort((a, b) => b.score - a.score);

    // Render unified list
    if (all.length > 0) {
      const list = this.resultsContainer.createDiv("acp-list");
      all.slice(0, 30).forEach((m) => {
        if (m.kind === "cmd") {
          this.results.push({
            type: "command",
            title: m.cmd.name,
            command: m.cmd,
            action: () => this.runCommand(m.cmd),
          });
          this.buildCommandEl(list, m.cmd);
        } else {
          this.results.push({
            type: "file",
            title: m.file.basename,
            file: m.file,
            action: () => {
              this.openFile(m.file);
              this.close();
            },
          });
          this.buildFileEl(list, m.file);
        }
      });
    } else {
      this.renderCreateNew(query);
    }

    // Show hidden label for matching hidden commands
    if (matchingHidden.length > 0) {
      this.showingHidden = false;
      this.renderHiddenLabel(matchingHidden);
    }

    this.syncSelectedVisual();
  }

  private async runContentSearch(query: string) {
    const lq = query.toLowerCase();
    const alreadyFoundPaths = new Set(
      this.results.filter((r) => r.file).map((r) => r.file!.path)
    );

    const matches: Array<{ file: TFile; excerpt: string }> = [];
    const files = this.app.vault.getMarkdownFiles().slice(0, 300);

    for (const file of files) {
      if (alreadyFoundPaths.has(file.path)) continue;
      try {
        const content = await this.app.vault.cachedRead(file);
        const idx = content.toLowerCase().indexOf(lq);
        if (idx === -1) continue;

        const start = Math.max(0, idx - 45);
        const end = Math.min(content.length, idx + lq.length + 80);
        const excerpt =
          (start > 0 ? "…" : "") +
          content.slice(start, end).replace(/\n+/g, " ") +
          (end < content.length ? "…" : "");

        matches.push({ file, excerpt });
        if (matches.length >= 8) break;
      } catch {
        // unreadable file – skip
      }
    }

    if (!matches.length || this.currentQuery !== query) return;

    // Remove stale "create new" placeholder if it exists
    this.resultsContainer.querySelector(".acp-create-section")?.remove();

    // Append content results
    const list = this.resultsContainer.createDiv("acp-list");

    matches.forEach(({ file, excerpt }) => {
      this.results.push({
        type: "content",
        title: file.basename,
        subtitle: excerpt,
        file,
        action: () => {
          this.openFile(file);
          this.close();
        },
      });
      this.buildFileEl(list, file, excerpt);
    });

    // If originally no results, remove "create new" and re-check
    this.resultsContainer.querySelector(".acp-no-results")?.remove();
  }

  // ── No-results / Create new ──────────────────────────────────────────────────

  private renderCreateNew(query: string) {
    const wrap = this.resultsContainer.createDiv(
      "acp-create-section acp-no-results"
    );
    const list = wrap.createDiv("acp-list");

    this.results.push({
      type: "create",
      title: query,
      action: () => this.createAndOpenFile(query),
    });

    const el = list.createDiv("acp-result-item acp-create-item");
    el.dataset.acpIdx = "0";

    const icon = el.createDiv("acp-item-icon");
    setIcon(icon, "file-plus");

    const content = el.createDiv("acp-item-content");
    content.createDiv("acp-item-name").setText(`Create new file: "${query}"`);

    el.addEventListener("click", () => this.createAndOpenFile(query));
    el.addEventListener("mouseenter", () => this.setSelected(0, false));

    el.addClass("acp-selected");
  }

  // ── DOM builders ─────────────────────────────────────────────────────────────

  private buildCommandEl(
    container: HTMLElement,
    cmd: ObsidianCommand
  ): HTMLElement {
    const idx = this.results.length - 1;
    const el = container.createDiv("acp-result-item");
    el.dataset.acpIdx = String(idx);

    // Icon: terminal by default, swaps to eye on hover (for hiding)
    const iconEl = el.createDiv("acp-item-icon acp-cmd-icon");
    const termIcon = iconEl.createDiv("acp-icon-default");
    setIcon(termIcon, "terminal");
    const eyeIcon = iconEl.createDiv("acp-icon-hover");
    setIcon(eyeIcon, "eye");

    eyeIcon.addEventListener("click", (e) => {
      e.stopPropagation();
      this.hideCommand(cmd.id, el);
    });

    const content = el.createDiv("acp-item-content");
    content.createDiv("acp-item-name").setText(cmd.name);

    const aliases = this.plugin.settings.aliases[cmd.id];
    if (aliases?.length) {
      content
        .createDiv("acp-item-meta")
        .setText(`Aliases: ${aliases.join(", ")}`);
    }

    // Right side: bind button + hotkey badge
    const rightSide = el.createDiv("acp-item-right");

    const bindBtn = rightSide.createDiv("acp-bind-btn");
    setIcon(bindBtn, "plus-circle");

    const hotkeys = (this.app as any).hotkeyManager?.getHotkeys(cmd.id);
    if (hotkeys?.length) {
      const badge = rightSide.createDiv("acp-hotkey-badge");
      badge.createSpan("acp-hotkey-text").setText(this.formatHotkey(hotkeys[0]));
      const removeBtn = badge.createDiv("acp-hotkey-remove");
      setIcon(removeBtn, "x");
      removeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.removeHotkey(cmd.id).then(() => {
          badge.remove();
        });
      });
    }
    bindBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.startHotkeyCapture(rightSide, cmd);
    });

    el.addEventListener("click", () => this.runCommand(cmd));
    el.addEventListener("mouseenter", () =>
      this.setSelectedByEl(el)
    );

    return el;
  }

  private hideCommand(cmdId: string, el: HTMLElement) {
    if (!this.plugin.settings.hiddenCommands.includes(cmdId)) {
      this.plugin.settings.hiddenCommands.push(cmdId);
      this.plugin.saveSettings();
    }

    // Grey out the entry and swap icon to eye-off so user can undo
    el.addClass("acp-just-hidden");
    const iconEl = el.querySelector(".acp-cmd-icon");
    if (iconEl) {
      iconEl.empty();
      const offIcon = (iconEl as HTMLElement).createDiv("acp-icon-default");
      setIcon(offIcon, "eye-off");
    }

    // Clicking it again unhides
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const idx = this.plugin.settings.hiddenCommands.indexOf(cmdId);
      if (idx !== -1) this.plugin.settings.hiddenCommands.splice(idx, 1);
      this.plugin.saveSettings();
      this.renderDefaultCommands();
    }, { once: true });
  }

  private startHotkeyCapture(rightSide: HTMLElement, cmd: ObsidianCommand) {
    this.capturingHotkey = true;
    rightSide.empty();

    const captureWrap = rightSide.createDiv("acp-hotkey-capture");
    captureWrap.setText("Press hotkey…");

    const rebuildRightSide = () => {
      this.capturingHotkey = false;
      rightSide.empty();
      const hks = (this.app as any).hotkeyManager?.getHotkeys(cmd.id);
      if (hks?.length) {
        const badge = rightSide.createDiv("acp-hotkey-badge");
        badge.createSpan("acp-hotkey-text").setText(this.formatHotkey(hks[0]));
        const removeBtn = badge.createDiv("acp-hotkey-remove");
        setIcon(removeBtn, "x");
        removeBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.removeHotkey(cmd.id).then(() => {
            badge.remove();
          });
        });
      }
      const btn = rightSide.createDiv("acp-bind-btn");
      setIcon(btn, "plus-circle");
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.startHotkeyCapture(rightSide, cmd);
      });
    };

    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      // Ignore lone modifier keys
      if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;

      // Escape cancels
      if (e.key === "Escape") {
        cleanup();
        rebuildRightSide();
        this.searchInput.focus();
        return;
      }

      const modifiers: string[] = [];
      if (e.ctrlKey || e.metaKey) modifiers.push("Mod");
      if (e.shiftKey) modifiers.push("Shift");
      if (e.altKey) modifiers.push("Alt");

      const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
      const hotkey = { modifiers, key };

      // Check for collision
      const conflict = this.findHotkeyConflict(modifiers, key, cmd.id);
      if (conflict) {
        captureWrap.empty();
        captureWrap.addClass("acp-hotkey-conflict");
        captureWrap.createSpan().setText(this.formatHotkey(hotkey));
        captureWrap.createSpan({ cls: "acp-conflict-msg" }).setText(
          ` already used by "${conflict}"`
        );
        return;
      }

      // Save the hotkey, then rebuild once persisted
      cleanup();
      this.saveHotkey(cmd.id, hotkey).then(() => {
        rebuildRightSide();
        this.searchInput.focus();
      });
    };

    const cleanup = () => {
      document.removeEventListener("keydown", onKey, true);
    };

    // Use document-level capture to intercept all keys
    document.addEventListener("keydown", onKey, true);
  }

  private findHotkeyConflict(
    modifiers: string[],
    key: string,
    excludeCmdId: string
  ): string | null {
    const hkManager = (this.app as any).hotkeyManager;
    const allCmds = (this.app as any).commands.commands as Record<
      string,
      ObsidianCommand
    >;

    for (const [cmdId, cmd] of Object.entries(allCmds)) {
      if (cmdId === excludeCmdId) continue;
      const hotkeys = hkManager?.getHotkeys(cmdId);
      if (!hotkeys) continue;
      for (const hk of hotkeys) {
        if (
          hk.key === key &&
          hk.modifiers?.length === modifiers.length &&
          modifiers.every((m) => hk.modifiers.includes(m))
        ) {
          return cmd.name;
        }
      }
    }
    return null;
  }

  private async removeHotkey(cmdId: string) {
    const hkManager = (this.app as any).hotkeyManager;
    if (!hkManager) return;

    hkManager.customKeys[cmdId] = [];
    await hkManager.save();
    await hkManager.load();
  }

  private async saveHotkey(
    cmdId: string,
    hotkey: { modifiers: string[]; key: string }
  ) {
    const hkManager = (this.app as any).hotkeyManager;
    if (!hkManager) return;

    hkManager.customKeys[cmdId] = [hotkey];
    await hkManager.save();
    await hkManager.load();
  }

  private buildFileEl(
    container: HTMLElement,
    file: TFile,
    subtitle?: string
  ): HTMLElement {
    const idx = this.results.length - 1;
    const el = container.createDiv("acp-result-item");
    el.dataset.acpIdx = String(idx);

    const iconEl = el.createDiv("acp-item-icon");
    setIcon(iconEl, "file-text");

    const content = el.createDiv("acp-item-content");
    content.createDiv("acp-item-name").setText(file.basename);

    if (subtitle) {
      content.createDiv("acp-item-meta").setText(subtitle);
    } else {
      const folder = file.parent?.path ?? "";
      if (folder && folder !== "/") {
        content.createDiv("acp-item-meta").setText(file.path);
      }
    }

    el.addEventListener("click", () => {
      this.openFile(file);
      this.close();
    });
    el.addEventListener("mouseenter", () => this.setSelectedByEl(el));

    return el;
  }

  // ── Keyboard navigation ───────────────────────────────────────────────────────

  private handleKeyDown(e: KeyboardEvent) {
    if (this.capturingHotkey) return;
    const items = this.getAllResultEls();
    const max = items.length - 1;

    if (e.key === "Tab" && this.recentCards.length > 0 && !this.recentSection.hasClass("is-hidden")) {
      e.preventDefault();
      if (e.shiftKey) {
        this.recentTabIndex = this.recentTabIndex <= 0
          ? this.recentCards.length - 1
          : this.recentTabIndex - 1;
      } else {
        this.recentTabIndex = (this.recentTabIndex + 1) % this.recentCards.length;
      }
      this.highlightRecentCard();
    } else if (e.key === "Enter" && this.recentTabIndex >= 0 && !this.recentSection.hasClass("is-hidden")) {
      e.preventDefault();
      this.openFile(this.recentFiles[this.recentTabIndex]);
      this.close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      this.recentTabIndex = -1;
      this.clearRecentHighlight();
      this.resultsContainer.addClass("acp-no-hover");
      this.setSelected(Math.min(this.selectedIndex + 1, max));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      this.recentTabIndex = -1;
      this.clearRecentHighlight();
      this.resultsContainer.addClass("acp-no-hover");
      this.setSelected(Math.max(this.selectedIndex - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      this.executeSelected();
    } else if (e.key === "Escape") {
      this.close();
    }
  }

  private highlightRecentCard() {
    this.recentCards.forEach((c, i) => {
      c.toggleClass("acp-recent-card-active", i === this.recentTabIndex);
    });
    this.recentCards[this.recentTabIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  private clearRecentHighlight() {
    this.recentCards.forEach((c) => c.removeClass("acp-recent-card-active"));
  }

  private setSelected(index: number, scroll = true) {
    this.selectedIndex = index;
    this.syncSelectedVisual(scroll);
  }

  private setSelectedByEl(el: HTMLElement) {
    if (this.resultsContainer.hasClass("acp-no-hover")) return;
    const all = this.getAllResultEls();
    const idx = all.indexOf(el);
    if (idx !== -1) this.setSelected(idx, false);
  }

  private syncSelectedVisual(scroll = true) {
    const items = this.getAllResultEls();
    items.forEach((el, i) => {
      el.toggleClass("acp-selected", i === this.selectedIndex);
    });
    if (scroll) {
      items[this.selectedIndex]?.scrollIntoView({ block: "nearest" });
    }
  }

  private getAllResultEls(): HTMLElement[] {
    return Array.from(
      this.resultsContainer.querySelectorAll<HTMLElement>(".acp-result-item")
    );
  }

  private executeSelected() {
    const items = this.getAllResultEls();
    items[this.selectedIndex]?.click();
  }

  // ── Actions ──────────────────────────────────────────────────────────────────

  private runCommand(cmd: ObsidianCommand) {
    this.trackRecentCommand(cmd.id);
    this.close();
    // Defer so the modal fully closes before running
    setTimeout(() => {
      (this.app as any).commands.executeCommandById(cmd.id);
    }, 10);
  }

  private trackRecentCommand(id: string) {
    const recent = this.plugin.settings.recentCommands;
    const idx = recent.indexOf(id);
    if (idx !== -1) recent.splice(idx, 1);
    recent.unshift(id);
    if (recent.length > MAX_RECENT_COMMANDS) recent.length = MAX_RECENT_COMMANDS;
    this.plugin.saveSettings();
  }

  private openFile(file: TFile) {
    this.app.workspace.getLeaf(false).openFile(file);
  }

  private async createAndOpenFile(name: string) {
    const fileName = name.endsWith(".md") ? name : `${name}.md`;
    let file = this.app.vault.getAbstractFileByPath(fileName);

    if (!(file instanceof TFile)) {
      try {
        file = await this.app.vault.create(fileName, "");
      } catch {
        file = this.app.vault.getAbstractFileByPath(fileName);
      }
    }

    if (file instanceof TFile) {
      this.openFile(file);
    }
    this.close();
  }

  // ── Helpers ──────────────────────────────────────────────────────────────────

  // Returns a score if ≥80% of query chars (by frequency) exist in text.
  // This handles transpositions that subsequence-matching misses.
  private charFreqScore(query: string, text: string): number | null {
    const q = query.toLowerCase();
    const t = text.toLowerCase();

    const qFreq: Record<string, number> = {};
    for (const c of q) qFreq[c] = (qFreq[c] ?? 0) + 1;

    const tFreq: Record<string, number> = {};
    for (const c of t) tFreq[c] = (tFreq[c] ?? 0) + 1;

    let matched = 0;
    for (const [c, count] of Object.entries(qFreq)) {
      matched += Math.min(count, tFreq[c] ?? 0);
    }

    const ratio = matched / q.length;
    // Use a score clearly below normal fuzzy matches so exact matches rank higher
    return ratio >= 0.8 ? -10 + ratio : null;
  }

  private getAllCommands(): ObsidianCommand[] {
    const cmds = (this.app as any).commands.commands as Record<
      string,
      ObsidianCommand
    >;
    return Object.values(cmds).sort((a, b) => a.name.localeCompare(b.name));
  }

  private formatHotkey(hk: any): string {
    const parts: string[] = [];
    if (hk.modifiers?.includes("Mod")) parts.push("Ctrl");
    if (hk.modifiers?.includes("Shift")) parts.push("Shift");
    if (hk.modifiers?.includes("Alt")) parts.push("Alt");
    parts.push((hk.key ?? "").toUpperCase());
    return parts.join("+");
  }
}
