import http from 'node:http';
import fs from 'node:fs/promises';
import { existsSync, statSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LESSON_TESTS } from './server/lessonTests.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const ENGINE_SRC = path.join(__dirname, 'engine', 'JdiTracer.java');
const ENGINE_BUILD = path.join(__dirname, 'engine', 'build');
let activeEngineBuild = ENGINE_BUILD;
const PORT = Number(process.env.PORT || 3456);
const HOST = process.env.HOST || '0.0.0.0';

function resolveJavaBin(tool) {
  if (process.env.JAVA_HOME) {
    const candidate = path.join(process.env.JAVA_HOME, 'bin', tool);
    if (existsSync(candidate)) return candidate;
  }
  return tool;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function runProcess(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const hasStdin = typeof opts.stdinText === 'string';
    const child = spawn(cmd, args, {
      cwd: opts.cwd || __dirname,
      stdio: [hasStdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    });
    if (hasStdin) {
      child.stdin.write(opts.stdinText);
      child.stdin.end();
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill('SIGKILL');
        }, opts.timeoutMs)
      : null;

    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });
    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: stderr + err.message, timedOut });
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

async function ensureTracerCompiled() {
  const prebuiltClass = path.join(ENGINE_BUILD, 'JdiTracer.class');
  if (existsSync(prebuiltClass)) {
    const srcMtime = statSync(ENGINE_SRC).mtimeMs;
    const clsMtime = statSync(prebuiltClass).mtimeMs;
    if (clsMtime >= srcMtime) {
      activeEngineBuild = ENGINE_BUILD;
      return activeEngineBuild;
    }
  }

  // Try compiling into ENGINE_BUILD; fall back to /tmp if app dir is read-only
  let targetDir = ENGINE_BUILD;
  try {
    await fs.mkdir(targetDir, { recursive: true });
    await fs.access(targetDir);
  } catch {
    targetDir = path.join(os.tmpdir(), 'philosopher-engine-build');
    await fs.mkdir(targetDir, { recursive: true });
  }

  const targetClass = path.join(targetDir, 'JdiTracer.class');
  const needsBuild = !existsSync(targetClass)
    || statSync(ENGINE_SRC).mtimeMs > statSync(targetClass).mtimeMs;

  if (needsBuild) {
    const res = await runProcess(
      resolveJavaBin('javac'),
      ['-J-Xmx128m', '-J-XX:TieredStopAtLevel=1', '-d', targetDir, ENGINE_SRC],
      { timeoutMs: 20000 }
    );
    if (res.code !== 0) {
      throw new Error(`Failed to compile JdiTracer.java:\n${res.stderr}`);
    }
  }
  activeEngineBuild = targetDir;
  return activeEngineBuild;
}

// Persistent warm JVM worker for ultra-fast in-process javac compilation and warm JDI launching
class JavaEngineDaemon {
  constructor() {
    this.proc = null;
    this.ready = false;
    this.bootPromise = null;
    this.reqSeq = 0;
    this.pending = new Map();
    this.stdoutBuf = '';
  }

  async ensureReady() {
    if (this.proc && this.ready && !this.proc.killed) return true;
    if (this.bootPromise) return this.bootPromise;

    this.bootPromise = (async () => {
      try {
        const tracerCp = await ensureTracerCompiled();
        const child = spawn(
          resolveJavaBin('java'),
          [
            '-Xmx96m',
            '-XX:+UseSerialGC',
            '-XX:TieredStopAtLevel=1',
            '-Xss256k',
            '-Djava.net.preferIPv4Stack=true',
            '-Dfile.encoding=UTF-8',
            '-cp',
            tracerCp,
            'JdiTracer',
            '--server',
          ],
          { cwd: __dirname, stdio: ['pipe', 'pipe', 'pipe'] }
        );
        this.proc = child;
        this.stdoutBuf = '';
        this.ready = false;

        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Engine daemon boot timeout')), 8000);
          const onData = (chunk) => {
            this.stdoutBuf += chunk.toString('utf8');
            const nl = this.stdoutBuf.indexOf('\n');
            if (nl >= 0) {
              const firstLine = this.stdoutBuf.slice(0, nl).trim();
              this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
              if (firstLine === 'READY') {
                clearTimeout(timer);
                child.stdout.off('data', onData);
                this.ready = true;
                this.attachStreams(child);
                resolve();
              }
            }
          };
          child.stdout.on('data', onData);
          child.once('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
          child.once('close', () => {
            clearTimeout(timer);
            reject(new Error('Engine daemon exited during boot'));
          });
        });

        return true;
      } catch {
        this.teardown(new Error('Warm engine unavailable'));
        return false;
      } finally {
        this.bootPromise = null;
      }
    })();

    return this.bootPromise;
  }

  attachStreams(child) {
    child.stdout.on('data', (chunk) => {
      this.stdoutBuf += chunk.toString('utf8');
      let nl;
      while ((nl = this.stdoutBuf.indexOf('\n')) >= 0) {
        const line = this.stdoutBuf.slice(0, nl).replace(/\r$/, '');
        this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
        if (!line.startsWith('RES\t')) continue;
        const parts = line.split('\t');
        const reqId = parts[1];
        const code = Number(parts[2] ?? 1);
        const text = parts[3] ? Buffer.from(parts[3], 'base64').toString('utf8') : '';
        const entry = this.pending.get(reqId);
        if (entry) {
          this.pending.delete(reqId);
          clearTimeout(entry.timer);
          entry.resolve({ code, stderr: text, timedOut: false });
        }
      }
    });

    child.on('close', () => {
      this.teardown(new Error('Engine daemon stopped'));
    });
    child.on('error', (err) => {
      this.teardown(err);
    });
  }

  teardown(err) {
    this.ready = false;
    const p = this.proc;
    this.proc = null;
    if (p && !p.killed) {
      try { p.kill('SIGKILL'); } catch {}
    }
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.resolve({ code: -1, stderr: err?.message || 'Daemon terminated', timedOut: false });
      this.pending.delete(id);
    }
  }

  async send(header, extraLines = [], timeoutMs = 20000) {
    const ok = await this.ensureReady();
    if (!ok || !this.proc || !this.proc.stdin.writable) {
      return null;
    }

    const reqId = String(++this.reqSeq);
    const payload = [header.replace('__ID__', reqId), ...extraLines].join('\n') + '\n';

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        // Reset daemon if a worker stalled beyond timeout
        this.teardown(new Error('Engine request timed out'));
        resolve({ code: -1, stderr: 'Timed out', timedOut: true });
      }, timeoutMs);

      this.pending.set(reqId, { resolve, timer });
      try {
        this.proc.stdin.write(payload, 'utf8');
      } catch {
        clearTimeout(timer);
        this.pending.delete(reqId);
        this.teardown(new Error('Engine pipe write error'));
        resolve(null);
      }
    });
  }
}

const engineDaemon = new JavaEngineDaemon();

// Bounded LRU caches for deterministic compilation & deterministic debug traces
const COMPILE_CACHE = new Map();
const MAX_COMPILE_CACHE = 24;
const TRACE_CACHE = new Map();
const MAX_TRACE_CACHE = 48;
const NONDETERMINISTIC_RE = /\b(?:Random|SecureRandom|ThreadLocalRandom|SplittableRandom|UUID|Math\.random|nanoTime|currentTimeMillis|LocalDate|LocalTime|LocalDateTime|Instant|Clock|ZonedDateTime)\b/;

function getLru(map, key) {
  if (!map.has(key)) return undefined;
  const val = map.get(key);
  map.delete(key);
  map.set(key, val);
  return val;
}

function setLru(map, key, val, maxEntries, onEvict) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  while (map.size > maxEntries) {
    const oldestKey = map.keys().next().value;
    const evicted = map.get(oldestKey);
    map.delete(oldestKey);
    if (onEvict) onEvict(evicted);
  }
}

process.on('exit', () => {
  for (const entry of COMPILE_CACHE.values()) {
    try { rmSync(entry.workDir, { recursive: true, force: true }); } catch {}
  }
});

function sanitizeRelPath(name) {
  const cleaned = String(name || 'Main.java')
    .replaceAll('\\', '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
  return cleaned.endsWith('.java') ? cleaned : `${cleaned || 'Main'}.java`;
}

function detectMainClasses(files) {
  const candidates = [];
  for (const f of files) {
    const src = f.content || '';
    const pkgMatch = src.match(/^\s*package\s+([a-zA-Z_][\w.]*)\s*;/m);
    const pkg = pkgMatch ? pkgMatch[1] : '';

    const ownerClass = findEnclosingMainClass(src);
    if (!ownerClass) continue;

    if (ownerClass === '__COMPACT__') {
      // Java 25 compact source file (unnamed class -> filename without .java)
      const baseName = path.basename(f.tabName || f.name, '.java');
      const clsName = pkg ? `${pkg}.${baseName}` : baseName;
      candidates.push({ file: f.name, className: clsName });
    } else {
      const clsName = pkg ? `${pkg}.${ownerClass}` : ownerClass;
      candidates.push({ file: f.name, className: clsName });
    }
  }
  return candidates;
}

/**
 * Strips comments/strings and uses a brace-depth stack to find the exact class
 * enclosing `void main(...)`, or '__COMPACT__' for Java 25 unnamed classes.
 */
function findEnclosingMainClass(src) {
  // Mask out comments and string/char literals while preserving indices/newlines
  const masked = src.replace(
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,
    (m) => ' '.repeat(m.length)
  );

  const mainMatch = /\bvoid\s+main\s*\(/.exec(masked);
  if (!mainMatch) return null;
  const mainPos = mainMatch.index;

  const tokenRe = /\b(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)|([{}])/g;
  const classStack = [];
  let pendingClass = null;
  let depth = 0;

  let m;
  while ((m = tokenRe.exec(masked)) !== null) {
    if (m.index >= mainPos) break;
    if (m[1]) {
      pendingClass = m[1];
    } else if (m[2] === '{') {
      depth++;
      if (pendingClass) {
        classStack.push({ name: pendingClass, depth });
        pendingClass = null;
      }
    } else if (m[2] === '}') {
      while (classStack.length > 0 && classStack[classStack.length - 1].depth >= depth) {
        classStack.pop();
      }
      depth = Math.max(0, depth - 1);
    }
  }

  if (classStack.length === 0) return '__COMPACT__';
  return classStack.map((c) => c.name).join('$');
}

function translateCompileError(msg) {
  const lower = msg.toLowerCase();
  if (lower.includes("';' expected")) {
    return "You forgot a semicolon `;`! Java needs `;` at the end of statements — like a period at the end of a sentence.";
  }
  if (lower.includes('is public, should be declared in a file named')) {
    return "In Java, a `public class` name must match its `.java` file name (or remove the word `public`).";
  }
  if (lower.includes('cannot find symbol')) {
    return "Java doesn't recognize a word here! Check spelling, capital letters (Java cares about `Name` vs `name`!), or make sure you created the variable first.";
  }
  if (lower.includes('incompatible types')) {
    return "Box type mismatch! You tried to put one kind of value (like text `String`) into a box made for a different kind (like a number `int`).";
  }
  if (lower.includes("'}' expected") || lower.includes('reached end of file while parsing')) {
    return "Missing a closing curly brace `}`! Every `{` needs a partner `}` to close the block.";
  }
  if (lower.includes("'(' expected") || lower.includes("')' expected")) {
    return "Missing parentheses `(` or `)`! Check that every `(` has a matching `)`.";
  }
  if (lower.includes('cannot be referenced from a static context')) {
    return "You called a method or used a field from `main` without `static` on it (or without creating an object with `new` first!).";
  }
  if (lower.includes('might not have been initialized')) {
    return "Empty variable box! You created a variable, then tried to read it before putting a starting value inside.";
  }
  if (lower.includes('array required')) {
    return "You used `[...]` like an array, but this variable isn't an array!";
  }
  if (lower.includes('class, interface, enum, or record expected')) {
    return "Code is sitting outside a class or missing a `{` / `}` around a class or method!";
  }
  if (lower.includes('illegal start of expression')) {
    return "Something looks out of place on this line — check extra symbols, missing brackets, or keywords.";
  }
  return "Java's compiler spotted a syntax puzzle on this line — check the highlighted hint below!";
}

function parseJavacErrors(stderr, workDir) {
  const lines = stderr.split(/\r?\n/);
  const errors = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(.+?\.java):(\d+):\s*(error|warning):\s*(.+)$/);
    if (m) {
      const relFile = path.relative(path.join(workDir, 'src'), m[1]).replaceAll('\\', '/');
      const lineNum = Number(m[2]);
      const severity = m[3];
      const message = m[4].trim();
      const snippet = [];
      let j = i + 1;
      while (j < lines.length && !lines[j].match(/^.+?\.java:\d+:\s*(error|warning):/) && !lines[j].match(/^\d+\s+(error|warning)/)) {
        snippet.push(lines[j]);
        j++;
      }
      errors.push({
        file: relFile,
        line: lineNum,
        severity,
        message,
        detail: snippet.join('\n').trimEnd(),
        kidHint: translateCompileError(message),
      });
    }
  }
  return errors;
}

async function readJsonBody(req, res) {
  let rawBody = '';
  for await (const chunk of req) {
    rawBody += chunk;
    if (rawBody.length > 2 * 1024 * 1024) {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Payload too large (max 2MB).' }));
      return null;
    }
  }
  try {
    return JSON.parse(rawBody || '{}');
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Invalid JSON request body.' }));
    return null;
  }
}

async function compileUserFiles(inputFiles, requestedMainClass) {
  const normalizedMeta = inputFiles.map((f) => ({
    name: sanitizeRelPath(f.name),
    content: String(f.content || ''),
  }));
  const compileHash = crypto
    .createHash('sha256')
    .update(JSON.stringify({ files: normalizedMeta, mainClass: requestedMainClass || '' }))
    .digest('hex')
    .slice(0, 24);

  const cached = getLru(COMPILE_CACHE, compileHash);
  if (cached && existsSync(cached.clsDir)) {
    return { ok: true, ...cached, compileHash };
  }

  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'philosopher-cls-'));
  const srcDir = path.join(workDir, 'src');
  const clsDir = path.join(workDir, 'classes');
  await fs.mkdir(srcDir, { recursive: true });
  await fs.mkdir(clsDir, { recursive: true });

  const normalizedFiles = [];
  const javaFilePaths = [];
  const diskToTabName = new Map();
  const usedDiskPaths = new Set();

  for (const f of normalizedMeta) {
    const tabRel = f.name;
    const content = f.content;
    let diskRel = tabRel;

    const pubMatch = content.match(/\bpublic\s+(?:final\s+|abstract\s+)?(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/);
    if (pubMatch) {
      const pubName = pubMatch[1];
      const pkgMatch = content.match(/^\s*package\s+([a-zA-Z_][\w.]*)\s*;/m);
      const pkgDir = pkgMatch ? pkgMatch[1].replaceAll('.', '/') + '/' : '';
      const candidateRel = `${pkgDir}${pubName}.java`;
      if (!usedDiskPaths.has(candidateRel)) {
        diskRel = candidateRel;
      }
    }

    usedDiskPaths.add(diskRel);
    diskToTabName.set(diskRel, tabRel);
    diskToTabName.set(path.basename(diskRel), tabRel);

    const fullPath = path.join(srcDir, diskRel);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, content, 'utf8');
    normalizedFiles.push({ name: diskRel, tabName: tabRel, content });
    javaFilePaths.push(fullPath);
  }

  // Prefer warm resident JavaCompiler (~10-25ms), fall back to javac CLI if unavailable
  let compileRes = await engineDaemon.send(
    `COMPILE\t__ID__\t${clsDir}\t${javaFilePaths.length}`,
    javaFilePaths,
    20000
  );
  if (!compileRes || compileRes.code === -1) {
    compileRes = await runProcess(
      resolveJavaBin('javac'),
      ['-J-Xmx128m', '-J-XX:TieredStopAtLevel=1', '-g', '-encoding', 'UTF-8', '-d', clsDir, ...javaFilePaths],
      { cwd: srcDir, timeoutMs: 20000 }
    );
  }

  if (compileRes.code !== 0) {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    const parsedErrors = parseJavacErrors(compileRes.stderr, workDir).map((err) => ({
      ...err,
      file: diskToTabName.get(err.file) || err.file,
    }));
    return {
      ok: false,
      failure: {
        ok: false,
        stage: 'compile',
        rawCompilerOutput: compileRes.stderr,
        errors: parsedErrors,
      },
    };
  }

  const candidates = detectMainClasses(normalizedFiles);
  const mainClass = typeof requestedMainClass === 'string' && requestedMainClass.trim()
    ? requestedMainClass.trim()
    : candidates[0]?.className;

  if (!mainClass) {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    return {
      ok: false,
      failure: {
        ok: false,
        stage: 'launch',
        rawCompilerOutput: 'No main method found in any Java file.',
        errors: [
          {
            file: normalizedFiles[0].tabName,
            line: 1,
            severity: 'error',
            message: 'No `main` method found!',
            kidHint: 'Every Java program needs a starting door called `public static void main(String[] args)` (or `void main()` in Java 25)!',
          },
        ],
      },
    };
  }

  const compiledObj = { workDir, srcDir, clsDir, mainClass, normalizedFiles, diskToTabName };
  setLru(COMPILE_CACHE, compileHash, compiledObj, MAX_COMPILE_CACHE, (evicted) => {
    fs.rm(evicted.workDir, { recursive: true, force: true }).catch(() => {});
  });
  return { ok: true, ...compiledObj, compileHash };
}

async function handleDebugRequest(req, res) {
  const payload = await readJsonBody(req, res);
  if (!payload) return;

  const inputFiles = Array.isArray(payload.files) ? payload.files : [];
  if (inputFiles.length === 0) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Please provide at least one Java file.' }));
    return;
  }

  const maxSteps = Math.max(50, Math.min(5000, Number(payload.maxSteps || 1500)));
  const stdinText = typeof payload.stdin === 'string' ? payload.stdin : '';

  const canCacheTrace = !inputFiles.some((f) => NONDETERMINISTIC_RE.test(String(f.content || '')));
  const traceKey = canCacheTrace
    ? crypto
        .createHash('sha256')
        .update(JSON.stringify({ files: inputFiles, mainClass: payload.mainClass || '', stdin: stdinText, maxSteps }))
        .digest('hex')
    : null;

  if (traceKey) {
    const cachedTraceJson = getLru(TRACE_CACHE, traceKey);
    if (cachedTraceJson) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(cachedTraceJson);
      return;
    }
  }

  const runDir = await fs.mkdtemp(path.join(os.tmpdir(), 'philosopher-run-'));
  const stdinFile = path.join(runDir, 'stdin.txt');
  const traceFile = path.join(runDir, 'trace.json');

  try {
    const compiled = await compileUserFiles(inputFiles, payload.mainClass);
    if (!compiled.ok) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(compiled.failure));
      return;
    }

    await fs.writeFile(stdinFile, stdinText, 'utf8');
    const { clsDir, mainClass, normalizedFiles, diskToTabName } = compiled;

    // Prefer warm resident JdiTracer daemon; fall back to CLI subprocess if needed
    let traceRes = await engineDaemon.send(
      `TRACE\t__ID__\t${clsDir}\t${mainClass}\t${maxSteps}\t${stdinFile}\t${traceFile}`,
      [],
      25000
    );

    if (!traceRes || !existsSync(traceFile)) {
      const tracerCp = await ensureTracerCompiled();
      traceRes = await runProcess(
        resolveJavaBin('java'),
        [
          '-Xmx64m',
          '-XX:+UseSerialGC',
          '-XX:TieredStopAtLevel=1',
          '-Xss256k',
          '-Djava.net.preferIPv4Stack=true',
          '-cp',
          tracerCp,
          'JdiTracer',
          '--cp',
          clsDir,
          '--main',
          mainClass,
          '--max-steps',
          String(maxSteps),
          '--stdin-file',
          stdinFile,
          '--out',
          traceFile,
        ],
        { cwd: runDir, timeoutMs: 25000 }
      );
    }

    if (!existsSync(traceFile)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: false,
          stage: 'runtime',
          rawCompilerOutput: traceRes.stderr || traceRes.stdout || 'Tracer did not produce output.',
          errors: [
            {
              file: normalizedFiles[0].tabName,
              line: 1,
              severity: 'error',
              message: traceRes.stderr || 'Failed to launch Java debugger VM.',
              kidHint: 'The Java Debug Engine could not start this program. Check that your class name matches the file name!',
            },
          ],
        })
      );
      return;
    }

    const traceRaw = await fs.readFile(traceFile, 'utf8');
    const traceObj = JSON.parse(traceRaw);
    traceObj.fileMap = Object.fromEntries(diskToTabName);
    const bodyJson = JSON.stringify(traceObj);
    if (traceKey && traceObj.ok) {
      setLru(TRACE_CACHE, traceKey, bodyJson, MAX_TRACE_CACHE);
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(bodyJson);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: err.message }));
  } finally {
    await fs.rm(runDir, { recursive: true, force: true }).catch(() => {});
  }
}

function normalizeOutput(text) {
  return String(text || '')
    .replaceAll('\r\n', '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

async function handleGradeRequest(req, res) {
  const payload = await readJsonBody(req, res);
  if (!payload) return;

  const lessonId = String(payload.lessonId || '');
  const tests = LESSON_TESTS[lessonId];
  if (!tests) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Unknown lesson exercise.' }));
    return;
  }

  const inputFiles = Array.isArray(payload.files) ? payload.files : [];
  if (inputFiles.length === 0) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Please provide at least one Java file.' }));
    return;
  }

  try {
    const compiled = await compileUserFiles(inputFiles, payload.mainClass);
    if (!compiled.ok) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(compiled.failure));
      return;
    }

    const { clsDir, mainClass } = compiled;
    const results = await Promise.all(
      tests.map(async (t, i) => {
        const runRes = await runProcess(
          resolveJavaBin('java'),
          ['-cp', clsDir, '-Xmx48m', '-XX:+UseSerialGC', '-XX:TieredStopAtLevel=1', '-Xss256k', '-Dfile.encoding=UTF-8', mainClass],
          { cwd: clsDir, stdinText: t.stdin || '', timeoutMs: 5000 }
        );

        const actual = normalizeOutput(runRes.stdout);
        const expected = normalizeOutput(t.expected);
        const passed = !runRes.timedOut && runRes.code === 0 && actual === expected;

        return {
          index: i,
          label: t.label,
          hidden: Boolean(t.hidden),
          passed,
          timedOut: runRes.timedOut,
          stdin: t.hidden ? null : t.stdin,
          expected: t.hidden ? null : expected,
          actual,
          stderr: runRes.stderr.trim(),
        };
      })
    );

    const passedCount = results.filter((r) => r.passed).length;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        lessonId,
        passedAll: passedCount === results.length,
        passedCount,
        totalCount: results.length,
        results,
      })
    );
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: err.message }));
  }
}

async function serveStatic(req, res) {
  const urlPath = (req.url || '/').split('?')[0];
  let relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  relPath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, relPath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  try {
    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && req.url === '/api/health') {
    const tracerReady = existsSync(path.join(activeEngineBuild, 'JdiTracer.class'));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        service: 'Philosopher Visual Java Debugger',
        javaBin: resolveJavaBin('java'),
        javacBin: resolveJavaBin('javac'),
        tracerReady,
        engineWarm: engineDaemon.ready,
      })
    );
    return;
  }

  if (req.method === 'POST' && req.url === '/api/debug') {
    await handleDebugRequest(req, res);
    return;
  }

  if (req.method === 'POST' && req.url === '/api/grade') {
    await handleGradeRequest(req, res);
    return;
  }

  if (req.method === 'GET') {
    await serveStatic(req, res);
    return;
  }

  res.writeHead(405);
  res.end('Method not allowed');
});

await ensureTracerCompiled();
server.listen(PORT, HOST, () => {
  console.log(`Philosopher Visual Java Debugger running at http://${HOST}:${PORT}`);
  // Pre-warm Java compiler + JDI daemon right after listening so the very first user run is fast
  engineDaemon.ensureReady().catch(() => {});
});
