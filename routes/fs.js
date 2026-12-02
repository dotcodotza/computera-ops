import express from 'express';
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from '../config/env.js';
import { paths } from '../config/paths.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MEMORY_DIR = path.join(__dirname, 'memory');

function isPathAllowed(target, req) {
  const resolved = path.resolve(target).toLowerCase();
  const isShared = config.WORKSPACE_SHARE !== 'off' && resolved.startsWith(paths.sharedFsRoot);
  if (isShared) {
    const rel = path.relative(paths.sharedFsRoot, resolved).toLowerCase();
    const first = rel.split(path.sep)[0];
    if (paths.sharedFsDeny.has(first)) return false;
    return true;
  }
  return paths.allowedFsRoots.some(root => resolved.startsWith(root) && (resolved === root || resolved[root.length] === path.sep));
}

function canWriteWorkspace(req) {
  return config.WORKSPACE_SHARE === 'write';
}

async function extractDocumentText(target) {
  const ext = path.extname(target).toLowerCase();
  if (ext === '.pdf') {
    const pdfParse = (await import('pdf-parse')).default;
    const dataBuffer = await fs.readFile(target);
    const data = await pdfParse(dataBuffer);
    return data.text;
  }
  if (ext === '.docx') {
    const mammoth = (await import('mammoth')).default;
    const result = await mammoth.extractRawText({ path: target });
    return result.value;
  }
  return fs.readFile(target, 'utf-8');
}

export function createFsRoutes() {
  const router = express.Router();

  // Read file
  router.post('/read', async (req, res) => {
    try {
      const { filepath } = req.body;
      if (!filepath) return res.status(400).json({ error: 'filepath required' });
      const target = path.resolve(__dirname, filepath);
      if (!isPathAllowed(target, req)) return res.status(403).json({ error: 'Access denied' });
      const stat = await fs.stat(target);
      if (stat.isDirectory()) return res.status(400).json({ error: 'Specified path is a directory, not a file' });
      const content = await fs.readFile(target, 'utf-8');
      res.json({ filepath: target, name: path.basename(target), content, size: stat.size, mtime: stat.mtime });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // Write file
  router.post('/write', async (req, res) => {
    try {
      const { filepath, content } = req.body;
      if (!filepath) return res.status(400).json({ error: 'filepath required' });
      const target = path.resolve(__dirname, filepath);
      if (!isPathAllowed(target, req)) return res.status(403).json({ error: 'Access denied' });
      if (!canWriteWorkspace(req)) return res.status(403).json({ error: 'This link has read-only workspace access' });
      await fs.outputFile(target, content !== undefined ? content : '');
      const stat = await fs.stat(target);
      res.json({ success: true, filepath: target, size: stat.size, mtime: stat.mtime });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // Delete file or directory
  router.post('/delete', async (req, res) => {
    try {
      const { filepath } = req.body;
      if (!filepath) return res.status(400).json({ error: 'filepath required' });
      const target = path.resolve(__dirname, filepath);
      if (!isPathAllowed(target, req)) return res.status(403).json({ error: 'Access denied' });
      if (!canWriteWorkspace(req)) return res.status(403).json({ error: 'This link has read-only workspace access' });
      if (target === __dirname) return res.status(400).json({ error: 'Cannot delete project root' });
      await fs.remove(target);
      res.json({ success: true, filepath: target });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // Create directory
  router.post('/mkdir', async (req, res) => {
    try {
      const { dirpath } = req.body;
      if (!dirpath) return res.status(400).json({ error: 'dirpath required' });
      const target = path.resolve(__dirname, dirpath);
      if (!isPathAllowed(target, req)) return res.status(403).json({ error: 'Access denied' });
      if (!canWriteWorkspace(req)) return res.status(403).json({ error: 'This link has read-only workspace access' });
      await fs.ensureDir(target);
      res.json({ success: true, dirpath: target });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // List files in directory
  router.post('/list', async (req, res) => {
    try {
      const { dirpath } = req.body;
      const target = dirpath ? path.resolve(__dirname, dirpath) : __dirname;
      if (!isPathAllowed(target, req)) return res.status(403).json({ error: 'Access denied' });
      const exists = await fs.pathExists(target);
      if (!exists) return res.status(404).json({ error: 'Directory not found' });
      const entries = await fs.readdir(target, { withFileTypes: true });
      const files = await Promise.all(
        entries.map(async (e) => {
          const itemPath = path.join(target, e.name);
          let size = 0, mtime = null;
          try { const s = await fs.stat(itemPath); size = s.size; mtime = s.mtime; } catch {}
          return { name: e.name, path: itemPath, isDirectory: e.isDirectory(), size, mtime, extension: path.extname(e.name).toLowerCase() };
        })
      );
      files.sort((a, b) => { if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1; return a.name.localeCompare(b.name); });
      res.json({ dirpath: target, parent: path.dirname(target) !== target ? path.dirname(target) : null, files });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // Document text extraction
  router.post('/document/read-text', async (req, res) => {
    try {
      const { filepath } = req.body;
      if (!filepath) return res.status(400).json({ error: 'filepath required' });
      const target = path.resolve(__dirname, filepath);
      if (!isPathAllowed(target, req)) return res.status(403).json({ error: 'Access denied' });
      const exists = await fs.pathExists(target);
      if (!exists) return res.status(404).json({ error: 'File not found' });
      const text = await extractDocumentText(target);
      res.json({ success: true, filepath: target, name: path.basename(target), text, size: text.length });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // Serve raw document for viewing
  router.get('/document/view', async (req, res) => {
    try {
      const filepath = req.query.path;
      if (!filepath) return res.status(400).json({ error: 'path query required' });
      const target = path.resolve(filepath);
      if (!isPathAllowed(target, req)) return res.status(403).json({ error: 'Access denied' });
      if (!(await fs.pathExists(target))) return res.status(404).send('File not found');
      const ext = path.extname(target).toLowerCase();
      const mimeTypes = {
        '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.html': 'text/html',
        '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json',
        '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml',
      };
      res.setHeader('Content-Type', mimeTypes[ext] || 'application/octet-stream');
      res.setHeader('Content-Disposition', 'inline');
      res.sendFile(target);
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // Get PDF raw bytes for PDF.js rendering
  router.get('/document/pdf-bytes', async (req, res) => {
    try {
      const filepath = req.query.path;
      if (!filepath) return res.status(400).json({ error: 'path query required' });
      const target = path.resolve(filepath);
      if (!isPathAllowed(target, req)) return res.status(403).json({ error: 'Access denied' });
      if (!(await fs.pathExists(target))) return res.status(404).send('File not found');
      const ext = path.extname(target).toLowerCase();
      if (ext !== '.pdf') return res.status(400).json({ error: 'Not a PDF file' });
      const bytes = await fs.readFile(target);
      res.setHeader('Content-Type', 'application/pdf');
      res.send(bytes);
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // Save PDF bytes back
  router.post('/document/save-bytes', express.raw({ type: 'application/octet-stream', limit: '100mb' }), async (req, res) => {
    try {
      const filepath = req.query.path;
      if (!filepath) return res.status(400).json({ error: 'path query required' });
      if (!canWriteWorkspace(req)) return res.status(403).json({ error: 'This link has read-only workspace access' });
      const target = path.resolve(filepath);
      if (!isPathAllowed(target, req)) return res.status(403).json({ error: 'Access denied' });
      if (path.extname(target).toLowerCase() !== '.pdf') return res.status(400).json({ error: 'Only .pdf files can be saved here' });
      if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Empty body' });
      if (req.body.subarray(0, 5).toString('latin1') !== '%PDF-') return res.status(400).json({ error: 'Body is not a PDF' });
      if (!(await fs.pathExists(target))) return res.status(404).json({ error: 'File not found' });
      const backupDir = path.join(__dirname, 'data', 'backups', 'pdf');
      await fs.ensureDir(backupDir);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      await fs.copy(target, path.join(backupDir, `${path.basename(target, '.pdf')}-${stamp}.pdf`));
      const tmp = `${target}.${crypto.randomUUID()}.tmp`;
      await fs.writeFile(tmp, req.body);
      await fs.move(tmp, target, { overwrite: true });
      const st = await fs.stat(target);
      res.json({ success: true, path: target, size: st.size, mtimeMs: st.mtimeMs });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // Edit PDF
  router.post('/document/edit-pdf', async (req, res) => {
    try {
      const { filepath, text, pageNumber = 1 } = req.body;
      if (!filepath) return res.status(400).json({ error: 'filepath required' });
      if (!text) return res.status(400).json({ error: 'text required' });
      const target = path.resolve(__dirname, filepath);
      if (!isPathAllowed(target, req)) return res.status(403).json({ error: 'Access denied' });
      if (!canWriteWorkspace(req)) return res.status(403).json({ error: 'This link has read-only workspace access' });
      const exists = await fs.pathExists(target);
      if (!exists) return res.status(404).json({ error: 'File not found' });
      const { PDFDocument, rgb } = await import('pdf-lib');
      const existingPdfBytes = await fs.readFile(target);
      const pdfDoc = await PDFDocument.load(existingPdfBytes);
      const pages = pdfDoc.getPages();
      const pageIndex = Math.max(0, Math.min(pageNumber - 1, pages.length - 1));
      const targetPage = pages[pageIndex];
      targetPage.drawText(text, { x: 50, y: targetPage.getHeight() - 100, size: 12, color: rgb(0, 0, 0) });
      const modifiedPdfBytes = await pdfDoc.save();
      await fs.writeFile(target, modifiedPdfBytes);
      res.json({ success: true, filepath: target, message: 'PDF modified successfully', pageEdited: pageIndex + 1 });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // Save memory
  router.post('/memory/save', async (req, res) => {
    try {
      const { key, data } = req.body;
      if (!key) return res.status(400).json({ error: 'key required' });
      const sanitizedKey = key.replace(/[^a-zA-Z0-9_-]/g, '_');
      const memoryFile = path.join(MEMORY_DIR, `${sanitizedKey}.json`);
      await fs.writeJson(memoryFile, { key, data, updatedAt: new Date().toISOString() }, { spaces: 2 });
      res.json({ success: true, key });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // Load memory
  router.post('/memory/load', async (req, res) => {
    try {
      const { key } = req.body;
      if (!key) return res.status(400).json({ error: 'key required' });
      const sanitizedKey = key.replace(/[^a-zA-Z0-9_-]/g, '_');
      const memoryFile = path.join(MEMORY_DIR, `${sanitizedKey}.json`);
      const exists = await fs.pathExists(memoryFile);
      if (!exists) return res.status(404).json({ error: 'Memory not found' });
      const data = await fs.readJson(memoryFile);
      res.json({ success: true, key, data: data.data, updatedAt: data.updatedAt });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // List memory
  router.get('/memory/list', async (req, res) => {
    try {
      const files = await fs.readdir(MEMORY_DIR);
      const memories = await Promise.all(
        files.filter(f => f.endsWith('.json')).map(async (f) => {
          const memoryFile = path.join(MEMORY_DIR, f);
          const data = await fs.readJson(memoryFile);
          return { key: data.key, updatedAt: data.updatedAt };
        })
      );
      res.json({ memories });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  // Delete memory
  router.post('/memory/delete', async (req, res) => {
    try {
      const { key } = req.body;
      if (!key) return res.status(400).json({ error: 'key required' });
      const sanitizedKey = key.replace(/[^a-zA-Z0-9_-]/g, '_');
      const memoryFile = path.join(MEMORY_DIR, `${sanitizedKey}.json`);
      await fs.remove(memoryFile);
      res.json({ success: true, key });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  return router;
}