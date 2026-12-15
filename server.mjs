import http from 'node:http';
import fs from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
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

  const tokenRe = /\bclass\s+([A-Za-z_$][\w$]*)|([{}])/g;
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

async function compileUserFiles(workDir, inputFiles, requestedMainClass) {
  const srcDir = path.join(workDir, 'src');
  const clsDir = path.join(workDir, 'classes');
  await fs.mkdir(srcDir, { recursive: true });
  await fs.mkdir(clsDir, { recursive: true });

  const normalizedFiles = [];
  const javaFilePaths = [];
  const diskToTabName = new Map();
  const usedDiskPaths = new Set();

  for (const f of inputFiles) {
    const tabRel = sanitizeRelPath(f.name);
    const content = String(f.content || '');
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

  const compileRes = await runProcess(
    resolveJavaBin('javac'),
    ['-J-Xmx128m', '-J-XX:TieredStopAtLevel=1', '-g', '-encoding', 'UTF-8', '-d', clsDir, ...javaFilePaths],
    { cwd: srcDir, timeoutMs: 20000 }
  );

  if (compileRes.code !== 0) {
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

  return { ok: true, srcDir, clsDir, mainClass, normalizedFiles, diskToTabName };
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

  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'philosopher-'));
  const stdinFile = path.join(workDir, 'stdin.txt');
  const traceFile = path.join(workDir, 'trace.json');

  try {
    const compiled = await compileUserFiles(workDir, inputFiles, payload.mainClass);
    if (!compiled.ok) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(compiled.failure));
      return;
    }

    await fs.writeFile(stdinFile, stdinText, 'utf8');
    const { clsDir, mainClass, normalizedFiles, diskToTabName } = compiled;

    // 3. Run JdiTracer
    const tracerCp = await ensureTracerCompiled();
    const traceRes = await runProcess(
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
      { cwd: workDir, timeoutMs: 25000 }
    );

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
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(traceObj));
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: err.message }));
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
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

  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'philosopher-grade-'));
  try {
    const compiled = await compileUserFiles(workDir, inputFiles, payload.mainClass);
    if (!compiled.ok) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(compiled.failure));
      return;
    }

    const { clsDir, mainClass } = compiled;
    const results = [];
    for (let i = 0; i < tests.length; i++) {
      const t = tests[i];
      const runRes = await runProcess(
        resolveJavaBin('java'),
        ['-cp', clsDir, '-Xmx64m', '-XX:+UseSerialGC', '-XX:TieredStopAtLevel=1', '-Xss256k', '-Dfile.encoding=UTF-8', mainClass],
        { cwd: workDir, stdinText: t.stdin || '', timeoutMs: 5000 }
      );

      const actual = normalizeOutput(runRes.stdout);
      const expected = normalizeOutput(t.expected);
      const passed = !runRes.timedOut && runRes.code === 0 && actual === expected;

      results.push({
        index: i,
        label: t.label,
        hidden: Boolean(t.hidden),
        passed,
        timedOut: runRes.timedOut,
        stdin: t.hidden ? null : t.stdin,
        expected: t.hidden ? null : expected,
        actual: t.hidden && !passed ? actual : actual,
        stderr: runRes.stderr.trim(),
      });
    }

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
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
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
});
