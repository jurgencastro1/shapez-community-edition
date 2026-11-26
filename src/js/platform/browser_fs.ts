/**
 * Almacenamiento para navegador (sin Electron).
 * Reemplaza el "fs-job" de ipcRenderer usando IndexedDB.
 *
 * Guarda cada archivo con la clave "<id del storage>/<nombre de archivo>".
 * Los contenidos llegan ya comprimidos (Uint8Array), así que se guardan tal cual.
 */

export interface BrowserFsJob {
    type: string;
    filename?: string;
    contents?: Uint8Array;
    extension?: string;
}

const DB_NAME = "shapez-browser-fs";
const STORE = "files";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
    if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => {
                req.result.createObjectStore(STORE);
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }
    return dbPromise;
}

/**
 * Ejecuta una operación y resuelve cuando la transacción termina,
 * para asegurar que lo escrito quedó guardado.
 */
function request<T>(
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
    return openDb().then(
        db =>
            new Promise<T>((resolve, reject) => {
                const tx = db.transaction(STORE, mode);
                const req = fn(tx.objectStore(STORE));
                tx.oncomplete = () => resolve(req.result);
                tx.onerror = () => reject(tx.error);
                tx.onabort = () => reject(tx.error);
            })
    );
}

/** Selector de archivos. Devuelve undefined si el usuario cancela. */
function pickFile(extension?: string): Promise<Uint8Array | undefined> {
    return new Promise(resolve => {
        const input = document.createElement("input");
        input.type = "file";
        if (extension) {
            input.accept = extension.startsWith(".") ? extension : "." + extension;
        }
        input.onchange = async () => {
            const file = input.files && input.files[0];
            resolve(file ? new Uint8Array(await file.arrayBuffer()) : undefined);
        };
        input.addEventListener("cancel", () => resolve(undefined));
        input.click();
    });
}

/** "Guardar como": en navegador se descarga el archivo. */
function downloadFile(filename: string, contents: Uint8Array): Promise<boolean> {
    const blob = new Blob([contents as BlobPart], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return Promise.resolve(true);
}

export function browserFsJob(id: string, job: BrowserFsJob): Promise<any> {
    const key = `${id}/${job.filename ?? ""}`;

    switch (job.type) {
        case "initialize":
            // Pide que el navegador no borre los datos automáticamente
            try {
                navigator.storage?.persist?.();
            } catch (e) {
                // no es crítico
            }
            return openDb().then(() => undefined);

        case "read":
            return request<Uint8Array | undefined>("readonly", s => s.get(key)).then(value => {
                if (value === undefined) {
                    throw new Error(`File not found: ${job.filename}`);
                }
                return value;
            });

        case "write":
            return request("readwrite", s => s.put(job.contents, key)).then(() => undefined);

        case "delete":
            return request("readwrite", s => s.delete(key)).then(() => undefined);

        case "open-external":
            return pickFile(job.extension);

        case "save-external":
            return downloadFile(job.filename ?? "file", job.contents as Uint8Array);

        default:
            return Promise.reject(new Error(`Unsupported fs job: ${job.type}`));
    }
}
