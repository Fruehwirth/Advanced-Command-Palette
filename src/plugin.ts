import { Plugin } from "obsidian";
import { PluginSettings, DEFAULT_SETTINGS } from "./types";
import { AdvancedCommandPaletteModal } from "./modal";
import { ACPSettingTab } from "./settings";

export default class AdvancedCommandPalettePlugin extends Plugin {
  settings: PluginSettings;

  async onload() {
    await this.loadSettings();

    this.addCommand({
      id: "open-advanced-palette",
      name: "Open Advanced Command Palette",
      callback: () => {
        new AdvancedCommandPaletteModal(this.app, this).open();
      },
    });

    this.addSettingTab(new ACPSettingTab(this.app, this));
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}
