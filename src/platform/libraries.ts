// The sample libraries: folders the user added, read where they are. The Electron build keeps the list in the main
// process, which also decides what the page may read (only inside these folders); a browser build will use
// folders picked with the File System Access API.

export interface Library {
    id: string;
    name: string;
    /** the folder, an absolute path */
    path: string;
    /** the user confirmed they have the rights to ship this library inside the app (nothing is bundled without it) */
    bundle: boolean;
    /** the folder is not there any more (a drive that is not plugged in) */
    missing: boolean;
}

export interface LibraryStore {
    list(): Promise<Library[]>;
    /** Asks the user for a folder and adds it. Null if they cancel. */
    add(): Promise<Library | null>;
    remove(id: string): Promise<void>;
    setBundle(id: string, bundle: boolean): Promise<void>;
}

export const libraries: LibraryStore = {
    list: () => window.bridge.libraries.list(),
    add: () => window.bridge.libraries.add(),
    remove: (id) => window.bridge.libraries.remove(id),
    setBundle: (id, bundle) => window.bridge.libraries.setBundle(id, bundle),
};
