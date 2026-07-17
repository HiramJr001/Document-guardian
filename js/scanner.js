// scanner.js — Localiza empresas e arquivos dentro da pasta raiz selecionada
import { CONFIG } from './config.js';

// Recebe o FileSystemDirectoryHandle raiz e retorna:
// { companies: [{ name, files: [File...] }], totalFiles, pdfCount, imageCount }
export async function scanRootFolder(rootHandle, onProgress) {
  const companies = [];
  const unsupported = []; // formatos conhecidos mas não processáveis no browser (.msg, .eml, .doc...)
  let totalFiles = 0, pdfCount = 0, imageCount = 0, officeCount = 0;

  for await (const [name, handle] of rootHandle.entries()) {
    if (handle.kind !== 'directory') continue;
    if (CONFIG.IGNORED_FOLDERS.includes(name)) continue;

    const files = [];
    await collectFilesRecursive(handle, files, '');
    const relevant = files.filter(f => isAllowedExtension(f.file.name));

    for (const f of files) {
      const ext = getExtension(f.file.name);
      if (CONFIG.UNSUPPORTED_NOTIFY.includes(ext)) {
        unsupported.push({ path: `${name}/${f.path}`, ext });
      }
    }

    for (const f of relevant) {
      const ext = getExtension(f.file.name);
      if (ext === '.pdf') pdfCount++;
      else if (CONFIG.OFFICE_EXTENSIONS.includes(ext)) officeCount++;
      else imageCount++;
    }

    totalFiles += relevant.length;
    companies.push({ name, files: relevant });
    onProgress?.({ companiesFound: companies.length, totalFiles, currentCompany: name });
  }

  return { companies, totalFiles, pdfCount, imageCount, officeCount, unsupported };
}

async function collectFilesRecursive(dirHandle, out, relPath) {
  for await (const [name, handle] of dirHandle.entries()) {
    if (CONFIG.IGNORED_FOLDERS.includes(name)) continue;
    const childPath = relPath ? `${relPath}/${name}` : name;
    if (handle.kind === 'file') {
      try {
        const file = await handle.getFile();
        out.push({ file, path: childPath, handle });
      } catch (e) { /* arquivo inacessível — ignorado silenciosamente, logado depois */ }
    } else if (handle.kind === 'directory') {
      await collectFilesRecursive(handle, out, childPath);
    }
  }
}

function getExtension(filename) {
  const idx = filename.lastIndexOf('.');
  return idx === -1 ? '' : filename.slice(idx).toLowerCase();
}

function isAllowedExtension(filename) {
  return CONFIG.ALLOWED_EXTENSIONS.includes(getExtension(filename));
}

export { getExtension, isAllowedExtension };
