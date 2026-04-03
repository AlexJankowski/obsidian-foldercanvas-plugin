import {
	App,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TAbstractFile,
	TFile,
	TFolder,
} from "obsidian";
import CanvasNode, {
	TCanvasData,
	TCanvasNode,
} from "src/components/CanvasNode";
import { createCanvasWithNodes } from "./components/CanvasGenerator";
import { FolderSuggestModal } from "./components/FolderSuggestModal";
import { normalizeFileName, parseFileName } from "./utils";

export interface FolderCanvasPluginSettings {
	nodesPerRow: number;
	openOnCreate: boolean;
	canvasFileName: string;
	watchFolder: boolean;
	nodeWidth: number;
	nodeHeight: number;
	nodeSpacing: number;
	maxWidth: number;
	maxHeight: number;
	maxSpacing: number;
	selectedHeading: string;
	hideHeadingTitles: boolean;
	syncOnStartup: boolean;
}

const DEFAULT_SETTINGS: FolderCanvasPluginSettings = {
	nodesPerRow: 4,
	openOnCreate: true,
	canvasFileName: "Canvas.canvas",
	watchFolder: true,
	nodeWidth: 300,
	nodeHeight: 300,
	nodeSpacing: 20,
	maxWidth: 1000,
	maxHeight: 1000,
	maxSpacing: 100,
	selectedHeading: "",
	hideHeadingTitles: false,
	syncOnStartup: true,
};

const PLUGIN_NAME = "foldercanvas";
const COMMMAND_ID = "generate-canvas-from-folder";
const COMMAND_NAME = "Generate Canvas from folder";
const COMMAND_FULL_ID = `${PLUGIN_NAME}:${COMMMAND_ID}`;

export default class FolderCanvasPlugin extends Plugin {
	settings: FolderCanvasPluginSettings;
	private cssEl: HTMLStyleElement | null = null;

	async onload() {
		await this.loadSettings();

		if (this.settings.hideHeadingTitles) {
			this.applyCSSStyle();
		}

		this.addRibbonIcon("palette", "Folder Canvas", (evt: MouseEvent) =>
			this.triggerCommandById()
		);

		this.addSettingTab(new FolderCanvasSettingTab(this.app, this));

		this.addCommand({
			id: COMMMAND_ID,
			name: COMMAND_NAME,
			callback: async () => {
				new FolderSuggestModal(this.app, async (folder) => {
					try {
						await this.generateCanvas(folder);
					} catch (error) {
						new Notice(
							"Failed to generate a Canvas file. Please try again."
						);
						console.error(error);
					}
				}).open();
			},
		});

		this.registerEvent(
			this.app.workspace.on("editor-menu", (menu, editor, view) => {
				menu.addItem((item) => {
					item.setTitle("Generate a Canvas view")
						.setIcon("palette")
						.onClick(async () => this.triggerCommandById());
				});
			})
		);

		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				menu.addItem((item) => {
					item.setTitle("Generate a Canvas view")
						.setIcon("palette")
						.onClick(async () => this.triggerCommandById());
				});
			})
		);

		this.app.workspace.onLayoutReady(async () => {
			if (this.settings.syncOnStartup && this.settings.watchFolder) {
				// Wait a bit to ensure the vault is fully loaded and indexed
				setTimeout(async () => {
					await this.syncAllCanvases();
				}, 2000);
			}

			this.registerEvent(
				this.app.vault.on("create", async (file) => {
					if (
						file instanceof TFile &&
						(file.extension === "md" || file.extension === "docx")
					) {
						setTimeout(() => this.updateCanvas("add", file), 100); // add 100ms delay to ensure file is fully created
					}
				})
			);

			this.registerEvent(
				this.app.vault.on("delete", async (file) => {
					if (
						file instanceof TFile &&
						(file.extension === "md" || file.extension === "docx")
					) {
						this.updateCanvas("remove", file);
					}
				})
			);

			this.registerEvent(
				this.app.vault.on("rename", async (file, oldPath) => {
					if (
						file instanceof TFile &&
						(file.extension === "md" || file.extension === "docx")
					) {
						setTimeout(
							() => this.updateCanvas("rename", file, oldPath),
							100
						);
					}
				})
			);
		});
	}

	async onunload() {
		this.removeCSSStyle();
	}

	async loadSettings() {
		this.settings = Object.assign(
			{},
			DEFAULT_SETTINGS,
			await this.loadData()
		);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	async generateCanvas(folder: TFolder) {
		const canvasFilename = this.settings.canvasFileName;

		const files = folder.children.filter(
			(file): file is TFile =>
				file instanceof TFile &&
				(file.extension === "md" || file.extension === "docx")
		);

		await createCanvasWithNodes(
			this.app,
			folder.path,
			files,
			canvasFilename,
			this.settings
		);
	}

	async getCurrentCanvasFile(file: TFile) {
		// Find the latest canvas file in the parent folder
		const parentPath = file.parent ? file.parent.path : "";

		const folder = parentPath
			? this.app.vault.getFolderByPath(parentPath)
			: this.app.vault.getRoot();
		if (!folder) return;

		const canvases: TFile[] = [];

		const getCurrentCanvas = (file: TAbstractFile) => {
			if (file instanceof TFile) {
				const normalizedFileName = normalizeFileName(
					this.settings.canvasFileName
				);
				const components = parseFileName(normalizedFileName);
				if (
					file.extension === "canvas" &&
					file.name.includes(components.baseName)
				) {
					canvases.push(file);
				}
			} else if (file instanceof TFolder) {
				file.children?.forEach((child) => getCurrentCanvas(child));
			}
		};

		getCurrentCanvas(folder);
		return canvases?.pop();
	}

	async updateCanvas(
		action: "add" | "remove" | "rename",
		file: TFile,
		oldPath?: string
	) {
		if (!this.settings.watchFolder) return;

		const canvasFile = await this.getCurrentCanvasFile(file);
		if (!canvasFile) return;

		const canvasData: TCanvasData = JSON.parse(
			await this.app.vault.read(canvasFile)
		);

		if (action === "add") {
			if (canvasFile.parent) {
				const index = canvasData.nodes.length;
				const newNode = new CanvasNode(index, file.path, this.settings);
				canvasData.nodes.push(newNode.toJSON());
			}
		} else if (action === "remove") {
			canvasData.nodes = canvasData.nodes.filter(
				(node) => !node.file.endsWith(file.path)
			);
		} else if (action === "rename" && oldPath) {
			canvasData.nodes.forEach((node: TCanvasNode) => {
				if (node.file === oldPath) {
					node.file = file.path; // Update to the new file path
				}
			});
		}

		// Update the canvas file with modified data
		await this.app.vault.modify(
			canvasFile,
			JSON.stringify(canvasData, null, 2)
		);
		new Notice("Canvas updated.");
	}

	async syncAllCanvases() {
		const canvasFiles = this.app.vault
			.getFiles()
			.filter((file) => file.extension === "canvas");

		if (canvasFiles.length === 0) return;

		console.log(`[Folder Canvas] Starting startup sync for ${canvasFiles.length} canvas files...`);

		let updateCount = 0;
		const normalizedFileName = normalizeFileName(
			this.settings.canvasFileName
		);
		const components = parseFileName(normalizedFileName);

		for (const canvasFile of canvasFiles) {
			// Logic: Match if the filename contains the baseName from settings
			// OR if the canvas data contains nodes specifically from this folder?
			// For now, we stick to filename matching but make it case-insensitive.
			if (canvasFile.name.toLowerCase().includes(components.baseName.toLowerCase())) {
				const parentFolder = canvasFile.parent;
				if (!parentFolder) continue;

				const folderFiles = parentFolder.children.filter(
					(file): file is TFile =>
						file instanceof TFile &&
						(file.extension === "md" || file.extension === "docx")
				);

				try {
					const content = await this.app.vault.read(canvasFile);
					let canvasData: TCanvasData;
					try {
						canvasData = JSON.parse(content);
					} catch (e) {
						continue;
					}

					let changed = false;

					// Remove nodes for files that no longer exist
					const nodesBefore = canvasData.nodes.length;
					if (canvasData.nodes) {
						canvasData.nodes = canvasData.nodes.filter((node) => {
							return folderFiles.some((f) => f.path === node.file);
						});
						if (canvasData.nodes.length !== nodesBefore) changed = true;

						// Add missing files
						for (const file of folderFiles) {
							const alreadyInCanvas = canvasData.nodes.some(
								(node) => node.file === file.path
							);
							if (!alreadyInCanvas) {
								const index = canvasData.nodes.length;
								const newNode = new CanvasNode(
									index,
									file.path,
									this.settings
								);
								canvasData.nodes.push(newNode.toJSON());
								changed = true;
							}
						}
					}

					if (changed) {
						await this.app.vault.modify(
							canvasFile,
							JSON.stringify(canvasData, null, 2)
						);
						updateCount++;
					}
				} catch (err) {
					console.error(`[Folder Canvas] Failed to sync ${canvasFile.path}:`, err);
				}
			}
		}

		if (updateCount > 0) {
			new Notice(`Synchronized ${updateCount} Canvas files.`);
			console.log(`[Folder Canvas] Sync complete. Updated ${updateCount} files.`);
		}
	}

	async triggerCommandById() {
		(this.app as any).commands.executeCommandById(COMMAND_FULL_ID);
	}

	async getHeadings(): Promise<string[]> {
		const activeFile = this.app.workspace.getActiveFile();
		if (!activeFile) return [];

		return new Promise<string[]>((resolve) => {
			this.app.vault.read(activeFile).then((content) => {
				const headings = content
					.split("\n")
					.filter((line) => line.trim().match(/^#+\s+/))
					.map((line) => line.replace(/^#+\s*/, ""));
				resolve(headings);
			});
		});
	}

	public applyCSSStyle(): void {
		if (this.cssEl) return; // Already applied

		this.cssEl = document.createElement("style");
		this.cssEl.textContent = `.inline-title.markdown-rendered { 
			color: transparent; 
			height: 0;
		}`;
		document.head.appendChild(this.cssEl);
	}

	public removeCSSStyle(): void {
		if (this.cssEl) {
			this.cssEl.remove();
			this.cssEl = null;
		}
	}

	public toggleCSSStyle(enabled: boolean): void {
		if (enabled) {
			this.applyCSSStyle();
		} else {
			this.removeCSSStyle();
		}
	}
}

class FolderCanvasSettingTab extends PluginSettingTab {
	plugin: FolderCanvasPlugin;

	constructor(app: App, plugin: FolderCanvasPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	async display(): Promise<void> {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Canvas filename pattern")
			.setDesc(
				"Specify the default filename for a new canvas. (Cannot contain '/' or '\\')"
			)
			.addText((text) =>
				text
					.setPlaceholder("Canvas-<Date>.canvas")
					.setValue(this.plugin.settings.canvasFileName)
					.onChange(async (value) => {
						// Check for invalid characters
						if (/[\\/]/.test(value)) {
							new Notice(
								"Invalid characters: '/' and '\\' are not allowed."
							);
							text.setValue(this.plugin.settings.canvasFileName);
						} else {
							this.plugin.settings.canvasFileName =
								value || DEFAULT_SETTINGS.canvasFileName;
							await this.plugin.saveSettings();
						}
					})
			);

		// Toggle setting for opening canvas on creation
		new Setting(containerEl)
			.setName("Open Canvas on creation")
			.setDesc(
				"Automatically open the new Canvas file after it is created."
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.openOnCreate)
					.onChange(async (value) => {
						this.plugin.settings.openOnCreate = value;
						await this.plugin.saveSettings();
					})
			);

		// Toggle setting for watching file changes in canvas folder
		new Setting(containerEl)
			.setName("Watch Canvas folder")
			.setDesc(
				"Automatically update the Canvas when files are added or removed from the folder."
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.watchFolder)
					.onChange(async (value) => {
						this.plugin.settings.watchFolder = value;
						await this.plugin.saveSettings();
					})
			);

		// Toggle setting for sync on startup
		new Setting(containerEl)
			.setName("Sync on startup")
			.setDesc(
				"Automatically sync all project Canvas files when Obsidian starts."
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.syncOnStartup)
					.onChange(async (value) => {
						this.plugin.settings.syncOnStartup = value;
						await this.plugin.saveSettings();
					})
			);

		// Slider setting for nodes per row
		const nodesPerRowSetting = new Setting(containerEl)
			.setName(`Nodes per row: ${this.plugin.settings.nodesPerRow}`)
			.setDesc("Number of nodes to display per row in the Canvas.")
			.addSlider((slider) =>
				slider
					.setLimits(1, 10, 1)
					.setValue(this.plugin.settings.nodesPerRow)
					.onChange(async (value) => {
						this.plugin.settings.nodesPerRow = value;
						await this.plugin.saveSettings();
						nodesPerRowSetting.setName(`Nodes per row: ${value}`);
					})
			);

		// Adjust the dimensions and spacing
		let nodeWidthInput: HTMLInputElement;
		new Setting(containerEl)
			.setName("Node width")
			.setDesc("Set the width of nodes (default: 250, max: 1000).")
			.addText((text) => {
				text.setValue(
					this.plugin.settings.nodeWidth.toString()
				).onChange(async (value) => {
					const parsedValue = this.validateInput(
						value,
						this.plugin.settings.maxWidth
					);
					this.plugin.settings.nodeWidth = parsedValue;
					await this.plugin.saveSettings();
				});
				nodeWidthInput = text.inputEl;
			})
			.addButton((button) => {
				button
					.setButtonText("Reset")
					.setTooltip("Reset to default")
					.onClick(async () => {
						this.plugin.settings.nodeWidth =
							DEFAULT_SETTINGS.nodeWidth;
						await this.plugin.saveSettings();
						nodeWidthInput.value =
							DEFAULT_SETTINGS.nodeWidth.toString();
					});
			});

		let nodeHeightInput: HTMLInputElement;
		new Setting(containerEl)
			.setName("Node height")
			.setDesc("Set the height of nodes (default: 100, max: 1000).")
			.addText((text) => {
				text.setValue(
					this.plugin.settings.nodeHeight.toString()
				).onChange(async (value) => {
					const parsedValue = this.validateInput(
						value,
						this.plugin.settings.maxWidth
					);
					this.plugin.settings.nodeHeight = parsedValue;
					await this.plugin.saveSettings();
				});
				nodeHeightInput = text.inputEl;
			})
			.addButton((button) => {
				button
					.setButtonText("Reset")
					.setTooltip("Reset to default")
					.onClick(async () => {
						this.plugin.settings.nodeHeight =
							DEFAULT_SETTINGS.nodeHeight;
						await this.plugin.saveSettings();
						nodeHeightInput.value =
							DEFAULT_SETTINGS.nodeHeight.toString();
					});
			});

		let nodeSpacingInput: HTMLInputElement;
		new Setting(containerEl)
			.setName("Node spacing")
			.setDesc("Set the spacing between nodes (default: 20, max: 100).")
			.addText((text) => {
				text.setValue(
					this.plugin.settings.nodeSpacing.toString()
				).onChange(async (value) => {
					const parsedValue = this.validateInput(
						value,
						this.plugin.settings.maxWidth
					);
					this.plugin.settings.nodeSpacing = parsedValue;
					await this.plugin.saveSettings();
				});
				nodeSpacingInput = text.inputEl;
			})
			.addButton((button) => {
				button
					.setButtonText("Reset")
					.setTooltip("Reset to default")
					.onClick(async () => {
						this.plugin.settings.nodeSpacing =
							DEFAULT_SETTINGS.nodeSpacing;
						await this.plugin.saveSettings();
						nodeSpacingInput.value =
							DEFAULT_SETTINGS.nodeSpacing.toString();
					});
			});

		const headings = await this.plugin.getHeadings();

		new Setting(containerEl)
			.setName("Narrow to heading")
			.setDesc(
				"Choose a heading from the active file to apply to all nodes in a Canvas file."
			)
			.addDropdown((dropdown) => {
				dropdown.addOption("", "Select a heading");
				headings.forEach((heading) =>
					dropdown.addOption(heading, heading)
				);
				dropdown.setValue(this.plugin.settings.selectedHeading);
				dropdown.onChange(async (value) => {
					this.plugin.settings.selectedHeading = value;
					await this.plugin.saveSettings();
				});
			});

		// New toggle setting for hiding heading titles
		new Setting(containerEl)
			.setName("Hide heading titles")
			.setDesc(
				"Toggle to hide heading titles by applying custom CSS styling."
			)
			.addToggle((toggle) => {
				toggle
					.setValue(this.plugin.settings.hideHeadingTitles || false)
					.onChange(async (value) => {
						this.plugin.settings.hideHeadingTitles = value;
						await this.plugin.saveSettings();

						this.plugin.toggleCSSStyle(value);
					});
			});
	}

	validateInput(value: string, max: number): number {
		let num = parseInt(value, 10);

		if (isNaN(num)) {
			num = 0;
		}

		return Math.min(num, max); // Enforce maximum constraint
	}
}
