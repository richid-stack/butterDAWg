// How the app writes a file the user exports (a rendered song). The Electron build asks the main process, which
// shows the save dialog and writes only the file that was chosen; a browser build will download the file instead.

export interface ExportStore {
    /** Asks the user where to save an exported file. Null if they cancel. */
    pickFile(suggestedName: string, extension: string): Promise<string | null>;
    /** Writes the chosen file. */
    writeFile(path: string, bytes: Uint8Array): Promise<void>;
}

export const exportStore: ExportStore = {
    pickFile: (name, extension) => window.bridge.exports.pickFile(name, extension),
    writeFile: (path, bytes) => window.bridge.exports.writeFile(path, bytes),
};
