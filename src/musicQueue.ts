import type { Item, Session } from "./client";
import { compactSong, musicKey, read } from "./musicData";

export type Entry = { item: Item; order: number };
type Snapshot = {
  queue: Entry[];
  index: number;
  repeat: number;
  shuffle: boolean;
};

function openQueue() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("lumora-music", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("queues");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function queueStore(s: Session) {
  const key = musicKey(s, "queue");
  const legacy = read<Snapshot | null>(s, "queue", null);
  let last: Entry[] | undefined;
  let pending = Promise.resolve();
  return {
    legacy,
    async load(): Promise<Snapshot | undefined> {
      const db = await openQueue();
      try {
        return await new Promise<Snapshot | undefined>((resolve, reject) => {
          const tx = db.transaction("queues");
          const store = tx.objectStore("queues");
          const tracks = store.get(key);
          const cursor = store.get(key + ":cursor");
          tx.onabort = () => reject(tx.error);
          tx.oncomplete = () => {
            if (!tracks.result || !cursor.result) return resolve(undefined);
            last = tracks.result;
            resolve({ ...cursor.result, queue: last });
          };
        });
      } finally {
        db.close();
      }
    },
    save({ queue, ...cursor }: Snapshot) {
      // Serialize edits so a slow write cannot replace a newer queue.
      const write = pending.then(async () => {
        const db = await openQueue();
        try {
          const changed = last !== queue;
          const tracks =
            changed &&
            queue.map(({ item, order }) => ({
              item: compactSong(item),
              order,
            }));
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction("queues", "readwrite");
            const store = tx.objectStore("queues");
            tx.onabort = () => reject(tx.error);
            tx.oncomplete = () => resolve();
            if (tracks) store.put(tracks, key);
            store.put(cursor, key + ":cursor");
          });
          last = queue;
          if (legacy) localStorage.removeItem(key);
        } finally {
          db.close();
        }
      });
      pending = write.catch(() => {});
      return write;
    },
  };
}
