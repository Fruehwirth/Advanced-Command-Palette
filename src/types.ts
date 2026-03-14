import { TFile } from "obsidian";

export interface PluginSettings {
  aliases: Record<string, string[]>; // commandId -> alias list
  recentCommands: string[]; // ordered list of recently used command IDs
  showRecentFiles: boolean;
  searchAllFileTypes: boolean;
  hiddenCommands: string[]; // command IDs hidden from the list
}

export const DEFAULT_SETTINGS: PluginSettings = {
  aliases: {},
  recentCommands: [],
  showRecentFiles: true,
  searchAllFileTypes: true,
  hiddenCommands: [],
};

export const MAX_RECENT_COMMANDS = 50;

export interface ObsidianCommand {
  id: string;
  name: string;
  callback?: () => void;
  checkCallback?: (checking: boolean) => boolean | void;
}

export type ResultType = "command" | "file" | "content" | "create";

export interface ResultItem {
  type: ResultType;
  title: string;
  subtitle?: string;
  command?: ObsidianCommand;
  file?: TFile;
  action: () => void;
}
