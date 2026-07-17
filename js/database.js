// database.js — Toda a comunicação com IndexedDB
import { CONFIG } from './config.js';

let dbInstance = null;

export function openDatabase() {
  return new Promise((resolve, reject) => {
    if (dbInstance) return resolve(dbInstance);
    const req = indexedDB.open(CONFIG.DB_NAME, CONFIG.DB_VERSION);

    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(CONFIG.STORE_FILES)) {
        const store = db.createObjectStore(CONFIG.STORE_FILES, { keyPath: 'hash' });
        store.createIndex('empresa', 'empresa', { unique: false });
        store.createIndex('tipo', 'tipo', { unique: false });
        store.createIndex('status', 'status', { unique: false });
        store.createIndex('path', 'path', { unique: false });
      }
      if (!db.objectStoreNames.contains(CONFIG.STORE_CONFIG)) {
        db.createObjectStore(CONFIG.STORE_CONFIG, { keyPath: 'key' });
      }
    };

    req.onsuccess = (e) => { dbInstance = e.target.result; resolve(dbInstance); };
    req.onerror = (e) => reject(e.target.error);
  });
}

export async function getRecord(hash) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CONFIG.STORE_FILES, 'readonly');
    const req = tx.objectStore(CONFIG.STORE_FILES).get(hash);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function putRecord(record) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CONFIG.STORE_FILES, 'readwrite');
    tx.objectStore(CONFIG.STORE_FILES).put(record);
    tx.oncomplete = () => resolve(record);
    tx.onerror = () => reject(tx.error);
  });
}

export async function putRecords(records) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CONFIG.STORE_FILES, 'readwrite');
    const store = tx.objectStore(CONFIG.STORE_FILES);
    for (const r of records) store.put(r);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllRecords() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CONFIG.STORE_FILES, 'readonly');
    const req = tx.objectStore(CONFIG.STORE_FILES).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function clearAllRecords() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CONFIG.STORE_FILES, 'readwrite');
    tx.objectStore(CONFIG.STORE_FILES).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getSetting(key, fallback = null) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CONFIG.STORE_CONFIG, 'readonly');
    const req = tx.objectStore(CONFIG.STORE_CONFIG).get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : fallback);
    req.onerror = () => reject(req.error);
  });
}

export async function setSetting(key, value) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CONFIG.STORE_CONFIG, 'readwrite');
    tx.objectStore(CONFIG.STORE_CONFIG).put({ key, value });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
