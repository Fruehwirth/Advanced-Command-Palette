import {
  App,
  Notice,
  PluginSettingTab,
  Setting,
  TextComponent,
  fuzzySearch,
  prepareQuery,
} from "obsidian";
import type AdvancedCommandPalettePlugin from "./plugin";

export class ACPSettingTab extends PluginSettingTab {
  plugin: AdvancedCommandPalettePlugin;
  private filterText = "";

  constructor(app: App, plugin: AdvancedCommandPalettePlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Advanced Command Palette" });

    // ── General ──
    new Setting(containerEl)
      .setName("Show recent files")
      .setDesc("Display recently opened files as a horizontal grid in the palette")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showRecentFiles)
          .onChange(async (val) => {
            this.plugin.settings.showRecentFiles = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Search all file types")
      .setDesc("Include all files in search results, not just Markdown files")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.searchAllFileTypes)
          .onChange(async (val) => {
            this.plugin.settings.searchAllFileTypes = val;
            await this.plugin.saveSettings();
          })
      );

    // ── Add alias ──
    containerEl.createEl("h3", { text: "Add Command Alias" });
    containerEl.createEl("p", {
      text: 'Aliases let you find a command by an alternative name. Type part of a command name to filter the list, then add aliases separated by commas.',
      cls: "setting-item-description",
    });

    // Filter input
    let selectedCmdId = "";
    let selectedCmdName = "";

    const filterSetting = new Setting(containerEl)
      .setName("Filter commands")
      .addText((text) => {
        text.setPlaceholder("Type to filter…");
        text.onChange((val) => {
          this.filterText = val;
          renderCommandList();
        });
      });

    // Command list
    const cmdListEl = containerEl.createDiv("acp-settings-cmd-list");

    const renderCommandList = () => {
      cmdListEl.empty();
      const pq = this.filterText ? prepareQuery(this.filterText) : null;
      const cmds = Object.values(
        (this.app as any).commands.commands as Record<string, { id: string; name: string }>
      )
        .filter((cmd) =>
          pq ? fuzzySearch(pq, cmd.name) !== null : true
        )
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 40);

      cmds.forEach((cmd) => {
        const row = cmdListEl.createDiv("acp-settings-cmd-row");
        row.createEl("span", { text: cmd.name, cls: "acp-settings-cmd-name" });
        row.addEventListener("click", () => {
          cmdListEl.querySelectorAll(".acp-settings-cmd-row").forEach((r) =>
            r.removeClass("acp-settings-cmd-selected")
          );
          row.addClass("acp-settings-cmd-selected");
          selectedCmdId = cmd.id;
          selectedCmdName = cmd.name;
          aliasText.setValue(
            (this.plugin.settings.aliases[cmd.id] ?? []).join(", ")
          );
        });
      });
    };

    renderCommandList();

    // Alias input + save
    let aliasText: TextComponent;

    new Setting(containerEl)
      .setName("Aliases for selected command")
      .setDesc("Comma-separated list of aliases")
      .addText((text) => {
        aliasText = text;
        text.setPlaceholder("alias one, alias two, …");
        text.inputEl.style.width = "260px";
        return text;
      })
      .addButton((btn) =>
        btn.setButtonText("Save").setCta().onClick(async () => {
          if (!selectedCmdId) {
            new Notice("Please select a command first.");
            return;
          }
          const raw = aliasText.getValue();
          const aliases = raw
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          if (aliases.length) {
            this.plugin.settings.aliases[selectedCmdId] = aliases;
          } else {
            delete this.plugin.settings.aliases[selectedCmdId];
          }
          await this.plugin.saveSettings();
          new Notice(`Aliases saved for "${selectedCmdName}".`);
          renderAliasList();
        })
      );

    // ── Existing aliases ──
    containerEl.createEl("h3", { text: "Configured Aliases" });
    const aliasListEl = containerEl.createDiv();

    const renderAliasList = () => {
      aliasListEl.empty();
      const entries = Object.entries(this.plugin.settings.aliases);
      if (!entries.length) {
        aliasListEl.createEl("p", {
          text: "No aliases configured.",
          cls: "setting-item-description",
        });
        return;
      }
      entries.forEach(([cmdId, aliasList]) => {
        const cmds = (this.app as any).commands.commands as Record<string, { name: string }>;
        const cmdName = cmds[cmdId]?.name ?? cmdId;
        new Setting(aliasListEl)
          .setName(cmdName)
          .setDesc(aliasList.join(", "))
          .addButton((btn) =>
            btn
              .setButtonText("Remove")
              .setWarning()
              .onClick(async () => {
                delete this.plugin.settings.aliases[cmdId];
                await this.plugin.saveSettings();
                renderAliasList();
              })
          );
      });
    };

    renderAliasList();
  }
}
