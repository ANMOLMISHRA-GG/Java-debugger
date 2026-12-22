import com.sun.jdi.*;
import com.sun.jdi.connect.Connector;
import com.sun.jdi.connect.LaunchingConnector;
import com.sun.jdi.event.*;
import com.sun.jdi.request.*;

import javax.tools.Diagnostic;
import javax.tools.DiagnosticCollector;
import javax.tools.JavaCompiler;
import javax.tools.JavaFileObject;
import javax.tools.StandardJavaFileManager;
import javax.tools.ToolProvider;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.locks.LockSupport;

/**
 * JDI-based execution tracer for Java programs.
 * Launches the target program in a child JVM, steps through user code line by line,
 * captures call stack frames, local variables, heap object graphs, collection summaries,
 * return values, exceptions, and synchronized stdout/stderr per step, and writes a JSON trace.
 */
public class JdiTracer {

    private static final String[] JDK_EXCLUSIONS = {
        "java.*", "javax.*", "jdk.*", "sun.*", "com.sun.*",
        "org.ietf.*", "org.omg.*", "org.w3c.*", "org.xml.*"
    };

    private static final int MAX_HEAP_OBJECTS_PER_STEP = 120;
    private static final int MAX_ARRAY_ELEMENTS = 50;
    private static final int MAX_STRING_LEN = 200;
    private static final int MAX_COLLECTION_ITEMS = 40;
    private static final long WALL_TIMEOUT_MS = 12_000;

    private final String classpath;
    private final String mainClass;
    private final int maxSteps;
    private final String stdinFile;
    private final String outFile;
    private final Set<String> userClasses = new LinkedHashSet<>();

    private final StringBuilder stdoutBuf = new StringBuilder();
    private final StringBuilder stderrBuf = new StringBuilder();
    private final AtomicLong streamSeq = new AtomicLong(0);

    private final List<String> stepJsonList = new ArrayList<>();
    private final Map<Long, List<String>> pendingReturnsByThread = new HashMap<>();
    private final Map<Long, Integer> lastDepthByThread = new HashMap<>();

    private boolean mainEntered = false;
    private boolean mainExited = false;
    private boolean truncatedByMaxSteps = false;
    private boolean truncatedByTimeout = false;
    private String fatalRuntimeError = null;

    private Process targetProc;

    public JdiTracer(String classpath, String mainClass, int maxSteps, String stdinFile, String outFile) {
        this.classpath = classpath;
        this.mainClass = mainClass;
        this.maxSteps = maxSteps;
        this.stdinFile = stdinFile;
        this.outFile = outFile;
    }

    public static void main(String[] args) throws Exception {
        for (String a : args) {
            if ("--server".equals(a)) {
                runServer();
                return;
            }
        }

        String cp = ".";
        String mainCls = null;
        int maxSteps = 1500;
        String stdinFile = null;
        String outFile = "trace.json";

        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--cp" -> cp = args[++i];
                case "--main" -> mainCls = args[++i];
                case "--max-steps" -> maxSteps = Integer.parseInt(args[++i]);
                case "--stdin-file" -> stdinFile = args[++i];
                case "--out" -> outFile = args[++i];
            }
        }

        if (mainCls == null || mainCls.isBlank()) {
            System.err.println("Missing --main argument");
            System.exit(2);
        }

        JdiTracer tracer = new JdiTracer(cp, mainCls, maxSteps, stdinFile, outFile);
        tracer.run();
    }

    private static void runServer() throws Exception {
        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        // Warm up JDI connector manager once at daemon boot
        Bootstrap.virtualMachineManager().defaultConnector();

        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        PrintStream out = new PrintStream(System.out, true, StandardCharsets.UTF_8);
        Object outLock = new Object();
        Object compileLock = new Object();
        ExecutorService pool = Executors.newCachedThreadPool(r -> {
            Thread t = new Thread(r, "tracer-worker");
            t.setDaemon(true);
            return t;
        });

        synchronized (outLock) {
            out.println("READY");
            out.flush();
        }

        String line;
        while ((line = in.readLine()) != null) {
            if (line.isBlank()) continue;
            if (line.equals("QUIT")) break;

            String[] parts = line.split("\t", -1);
            String cmd = parts[0];

            if ("COMPILE".equals(cmd) && parts.length >= 4) {
                String reqId = parts[1];
                String clsDir = parts[2];
                int count = Integer.parseInt(parts[3]);
                List<String> filePaths = new ArrayList<>(count);
                for (int i = 0; i < count; i++) {
                    String fp = in.readLine();
                    if (fp != null) filePaths.add(fp);
                }

                pool.submit(() -> {
                    int exitCode = 1;
                    String diagText = "";
                    try {
                        if (compiler == null) {
                            diagText = "System JavaCompiler not available.";
                        } else {
                            synchronized (compileLock) {
                                DiagnosticCollector<JavaFileObject> diags = new DiagnosticCollector<>();
                                try (StandardJavaFileManager fm = compiler.getStandardFileManager(diags, null, StandardCharsets.UTF_8)) {
                                    Iterable<? extends JavaFileObject> units = fm.getJavaFileObjectsFromStrings(filePaths);
                                    List<String> opts = List.of("-g", "-encoding", "UTF-8", "-d", clsDir);
                                    boolean ok = Boolean.TRUE.equals(compiler.getTask(null, fm, diags, opts, null, units).call());
                                    exitCode = ok ? 0 : 1;
                                    StringBuilder dsb = new StringBuilder();
                                    for (Diagnostic<? extends JavaFileObject> d : diags.getDiagnostics()) {
                                        if (d.getKind() == Diagnostic.Kind.ERROR || d.getKind() == Diagnostic.Kind.MANDATORY_WARNING) {
                                            String srcName = d.getSource() != null ? d.getSource().getName() : "Main.java";
                                            long ln = Math.max(1, d.getLineNumber());
                                            dsb.append(srcName).append(":").append(ln)
                                               .append(": error: ").append(d.getMessage(Locale.ENGLISH)).append("\n");
                                        }
                                    }
                                    diagText = dsb.toString();
                                }
                            }
                        }
                    } catch (Throwable t) {
                        exitCode = 1;
                        diagText = t.getClass().getSimpleName() + ": " + t.getMessage();
                    }
                    String b64 = Base64.getEncoder().encodeToString(diagText.getBytes(StandardCharsets.UTF_8));
                    synchronized (outLock) {
                        out.println("RES\t" + reqId + "\t" + exitCode + "\t" + b64);
                        out.flush();
                    }
                });
            } else if ("TRACE".equals(cmd) && parts.length >= 7) {
                String reqId = parts[1];
                String clsDir = parts[2];
                String mainCls = parts[3];
                int mSteps = Integer.parseInt(parts[4]);
                String sFile = parts[5];
                String oFile = parts[6];

                pool.submit(() -> {
                    int exitCode = 0;
                    String errText = "";
                    try {
                        new JdiTracer(clsDir, mainCls, mSteps, sFile, oFile).run();
                    } catch (Throwable t) {
                        exitCode = 1;
                        errText = t.getClass().getSimpleName() + ": " + t.getMessage();
                    }
                    String b64 = Base64.getEncoder().encodeToString(errText.getBytes(StandardCharsets.UTF_8));
                    synchronized (outLock) {
                        out.println("RES\t" + reqId + "\t" + exitCode + "\t" + b64);
                        out.flush();
                    }
                });
            }
        }
        pool.shutdownNow();
    }

    public void run() throws Exception {
        LaunchingConnector connector = Bootstrap.virtualMachineManager().defaultConnector();
        Map<String, Connector.Argument> env = connector.defaultArguments();
        env.get("main").setValue(mainClass);
        env.get("options").setValue("-cp \"" + classpath + "\" -Xmx48m -XX:+UseSerialGC -XX:TieredStopAtLevel=1 -Xss256k -Djava.net.preferIPv4Stack=true -Dfile.encoding=UTF-8");
        env.get("suspend").setValue("true");

        VirtualMachine vm = connector.launch(env);
        Process proc = vm.process();
        this.targetProc = proc;

        // Feed stdin cleanly then close so Scanner doesn't hang waiting for EOF
        Thread stdinThread = new Thread(() -> {
            try (OutputStream os = proc.getOutputStream()) {
                if (stdinFile != null && !stdinFile.isBlank()) {
                    Path p = Path.of(stdinFile);
                    if (Files.exists(p)) {
                        byte[] bytes = Files.readAllBytes(p);
                        os.write(bytes);
                        if (bytes.length > 0 && bytes[bytes.length - 1] != '\n') {
                            os.write('\n');
                        }
                    }
                }
                os.flush();
            } catch (IOException ignored) {
            }
        }, "tracer-stdin");
        stdinThread.setDaemon(true);
        stdinThread.start();

        Thread outReader = startStreamReader(proc.getInputStream(), stdoutBuf, streamSeq, "tracer-stdout");
        Thread errReader = startStreamReader(proc.getErrorStream(), stderrBuf, streamSeq, "tracer-stderr");

        EventRequestManager erm = vm.eventRequestManager();

        // Watch for user classes loading (especially mainClass)
        ClassPrepareRequest cpr = erm.createClassPrepareRequest();
        for (String excl : JDK_EXCLUSIONS) {
            cpr.addClassExclusionFilter(excl);
        }
        cpr.setSuspendPolicy(EventRequest.SUSPEND_ALL);
        cpr.enable();

        long startTime = System.currentTimeMillis();
        boolean running = true;

        try {
            while (running) {
                if (System.currentTimeMillis() - startTime > WALL_TIMEOUT_MS) {
                    truncatedByTimeout = true;
                    break;
                }

                EventSet eventSet = vm.eventQueue().remove(250);
                if (eventSet == null) {
                    continue;
                }

                // Order events carefully if multiple arrive together: helper MethodExit before StepEvent, main Exit last
                List<MethodExitEvent> helperExits = new ArrayList<>();
                MethodExitEvent mainExitEvt = null;
                List<Event> ordered = new ArrayList<>();
                for (Event ev : eventSet) {
                    if (ev instanceof MethodExitEvent mee) {
                        Method m = mee.method();
                        if (m.name().equals("main") && m.declaringType().name().equals(mainClass)) {
                            mainExitEvt = mee;
                        } else {
                            helperExits.add(mee);
                        }
                    } else {
                        ordered.add(ev);
                    }
                }
                List<Event> finalOrder = new ArrayList<>(helperExits.size() + ordered.size() + 1);
                finalOrder.addAll(helperExits);
                finalOrder.addAll(ordered);
                if (mainExitEvt != null) finalOrder.add(mainExitEvt);

                for (Event event : finalOrder) {
                    if (event instanceof VMStartEvent) {
                        // Continue waiting for mainClass ClassPrepareEvent
                    } else if (event instanceof ClassPrepareEvent cpe) {
                        ReferenceType refType = cpe.referenceType();
                        String typeName = refType.name();
                        if (!isExcluded(typeName)) {
                            userClasses.add(typeName);
                        }
                        if (!mainEntered && typeName.equals(mainClass)) {
                            List<Method> mains = refType.methodsByName("main");
                            List<Method> preferred = new ArrayList<>();
                            for (Method m : mains) {
                                List<String> argTypes = m.argumentTypeNames();
                                if (argTypes.isEmpty() || (argTypes.size() == 1 && argTypes.get(0).equals("java.lang.String[]"))) {
                                    preferred.add(m);
                                }
                            }
                            for (Method m : (preferred.isEmpty() ? mains : preferred)) {
                                Location loc = m.location();
                                if (loc != null) {
                                    BreakpointRequest bp = erm.createBreakpointRequest(loc);
                                    bp.setSuspendPolicy(EventRequest.SUSPEND_ALL);
                                    bp.enable();
                                }
                            }
                        }
                    } else if (event instanceof BreakpointEvent bpe) {
                        if (!mainEntered) {
                            mainEntered = true;
                            for (BreakpointRequest bp : new ArrayList<>(erm.breakpointRequests())) {
                                bp.disable();
                                erm.deleteEventRequest(bp);
                            }

                            ThreadReference thread = bpe.thread();
                            enableSteppingRequests(erm, thread);
                            recordStep(vm, thread, bpe.location(), "step", null, null);
                        }
                    } else if (event instanceof StepEvent se) {
                        Location loc = se.location();
                        if (loc != null && loc.lineNumber() > 0 && !isExcluded(loc.declaringType().name())) {
                            recordStep(vm, se.thread(), loc, "step", null, null);
                            if (stepJsonList.size() >= maxSteps) {
                                truncatedByMaxSteps = true;
                                running = false;
                                break;
                            }
                        }
                    } else if (event instanceof MethodExitEvent mee) {
                        Location loc = mee.location();
                        if (loc != null && !isExcluded(loc.declaringType().name())) {
                            Method m = mee.method();
                            if (!m.isConstructor()) {
                                String methodLabel = shortType(m.declaringType().name()) + "." + m.name() + "()";
                                if (!m.returnTypeName().equals("void")) {
                                    String retStr = formatShortValue(mee.returnValue());
                                    pendingReturnsByThread
                                        .computeIfAbsent(mee.thread().uniqueID(), k -> new ArrayList<>())
                                        .add("{\"method\":" + jsonStr(methodLabel) + ",\"value\":" + jsonStr(retStr) + ",\"isVoid\":false}");
                                } else if (!m.name().equals("main")) {
                                    pendingReturnsByThread
                                        .computeIfAbsent(mee.thread().uniqueID(), k -> new ArrayList<>())
                                        .add("{\"method\":" + jsonStr(methodLabel) + ",\"value\":\"void\",\"isVoid\":true}");
                                }
                            }
                            if (!mainExited && m.name().equals("main") && m.declaringType().name().equals(mainClass)) {
                                mainExited = true;
                                recordStep(vm, mee.thread(), loc, "end", null, null);
                            }
                        }
                    } else if (event instanceof ExceptionEvent ee) {
                        Location loc = ee.location();
                        boolean uncaught = ee.catchLocation() == null;
                        boolean inUserCode = loc != null && !isExcluded(loc.declaringType().name());
                        boolean caughtInUserCode = ee.catchLocation() != null && !isExcluded(ee.catchLocation().declaringType().name());
                        if (uncaught || inUserCode || caughtInUserCode) {
                            String exType = ee.exception().referenceType().name();
                            String exMsg = extractExceptionMessage(ee.exception());
                            String exJson = "{\"type\":" + jsonStr(exType)
                                + ",\"message\":" + jsonStr(exMsg)
                                + ",\"uncaught\":" + uncaught + "}";
                            Location reportLoc = findNearestUserLocation(ee.thread(), loc);
                            recordStep(vm, ee.thread(), reportLoc, "exception", exJson, null);
                            if (stepJsonList.size() >= maxSteps) {
                                truncatedByMaxSteps = true;
                                running = false;
                                break;
                            }
                        }
                    } else if (event instanceof ThreadStartEvent tse) {
                        if (mainEntered) {
                            ThreadReference t = tse.thread();
                            String tName = t.name();
                            if (!isSystemThread(tName)) {
                                attachStepToThread(erm, t);
                            }
                        }
                    } else if (event instanceof VMDeathEvent || event instanceof VMDisconnectEvent) {
                        running = false;
                        break;
                    }
                }

                if (running) {
                    eventSet.resume();
                }
            }
        } catch (VMDisconnectedException ignored) {
            // Normal on target exit
        } catch (Exception e) {
            fatalRuntimeError = e.getClass().getSimpleName() + ": " + e.getMessage();
        } finally {
            try {
                vm.exit(0);
            } catch (Exception ignored) {
            }
            try {
                proc.destroyForcibly();
            } catch (Exception ignored) {
            }
            outReader.join(300);
            errReader.join(300);
        }

        // Capture any trailing stdout/stderr emitted on final line/exit
        String trailingOut = drainBuffer(stdoutBuf);
        String trailingErr = drainBuffer(stderrBuf);

        writeTraceJson(trailingOut, trailingErr);
    }

    private void enableSteppingRequests(EventRequestManager erm, ThreadReference thread) {
        attachStepToThread(erm, thread);

        MethodExitRequest mer = erm.createMethodExitRequest();
        for (String excl : JDK_EXCLUSIONS) {
            mer.addClassExclusionFilter(excl);
        }
        mer.setSuspendPolicy(EventRequest.SUSPEND_ALL);
        mer.enable();

        ExceptionRequest exReq = erm.createExceptionRequest(null, true, true);
        exReq.setSuspendPolicy(EventRequest.SUSPEND_ALL);
        exReq.enable();

        ThreadStartRequest tsr = erm.createThreadStartRequest();
        tsr.setSuspendPolicy(EventRequest.SUSPEND_ALL);
        tsr.enable();
    }

    private void attachStepToThread(EventRequestManager erm, ThreadReference thread) {
        try {
            // Avoid duplicate StepRequest on same thread
            for (StepRequest existing : erm.stepRequests()) {
                if (existing.thread().equals(thread)) {
                    return;
                }
            }
            StepRequest sr = erm.createStepRequest(thread, StepRequest.STEP_LINE, StepRequest.STEP_INTO);
            for (String excl : JDK_EXCLUSIONS) {
                sr.addClassExclusionFilter(excl);
            }
            sr.setSuspendPolicy(EventRequest.SUSPEND_ALL);
            sr.enable();
        } catch (Exception ignored) {
        }
    }

    private static boolean isExcluded(String className) {
        for (String prefix : JDK_EXCLUSIONS) {
            String p = prefix.substring(0, prefix.length() - 1);
            if (className.startsWith(p)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isSystemThread(String name) {
        return name == null
            || name.equals("Reference Handler")
            || name.equals("Finalizer")
            || name.equals("Signal Dispatcher")
            || name.equals("Notification Thread")
            || name.equals("Common-Cleaner")
            || name.startsWith("Attach ");
    }

    private Location findNearestUserLocation(ThreadReference thread, Location fallback) {
        try {
            for (StackFrame f : thread.frames()) {
                Location l = f.location();
                if (l != null && l.lineNumber() > 0 && !isExcluded(l.declaringType().name())) {
                    return l;
                }
            }
        } catch (IncompatibleThreadStateException ignored) {
        }
        return fallback;
    }

    private void awaitOutputIfNeeded(boolean isEnd) {
        long initialSeq = streamSeq.get();
        int maxChecks = isEnd ? 8 : 2;
        for (int i = 0; i < maxChecks; i++) {
            if (streamSeq.get() != initialSeq) {
                return;
            }
            LockSupport.parkNanos(150_000L);
        }
    }

    private void recordStep(VirtualMachine vm, ThreadReference thread, Location loc,
                            String kind, String exceptionJson, String extraNote) {
        awaitOutputIfNeeded("end".equals(kind));

        String stepOut = drainBuffer(stdoutBuf);
        String stepErr = drainBuffer(stderrBuf);

        StringBuilder sb = new StringBuilder(1024);
        sb.append("{");
        sb.append("\"index\":").append(stepJsonList.size()).append(",");
        sb.append("\"kind\":").append(jsonStr(kind)).append(",");
        sb.append("\"thread\":").append(jsonStr(thread.name())).append(",");

        if (loc != null) {
            String srcName = safeSourceName(loc);
            String srcPath = safeSourcePath(loc);
            sb.append("\"file\":").append(jsonStr(srcName)).append(",");
            sb.append("\"sourcePath\":").append(jsonStr(srcPath)).append(",");
            sb.append("\"className\":").append(jsonStr(loc.declaringType().name())).append(",");
            sb.append("\"method\":").append(jsonStr(loc.method().name())).append(",");
            sb.append("\"line\":").append(loc.lineNumber()).append(",");
        } else {
            sb.append("\"file\":null,\"sourcePath\":null,\"className\":null,\"method\":null,\"line\":-1,");
        }

        sb.append("\"stdout\":").append(jsonStr(stepOut)).append(",");
        sb.append("\"stderr\":").append(jsonStr(stepErr)).append(",");

        List<String> retList = pendingReturnsByThread.remove(thread.uniqueID());
        if (retList != null && !retList.isEmpty()) {
            sb.append("\"returned\":[").append(String.join(",", retList)).append("],");
        } else {
            sb.append("\"returned\":[],");
        }
        sb.append("\"exception\":").append(exceptionJson != null ? exceptionJson : "null").append(",");

        // Capture stack frames & reachable heap objects
        Map<Long, ObjectReference> heapQueue = new LinkedHashMap<>();
        StringBuilder framesJson = new StringBuilder("[");
        int userDepth = 0;

        try {
            List<StackFrame> allFrames = thread.frames();
            // Collect from bottom (caller) to top (callee) for natural visual stack order
            List<StackFrame> visibleFrames = new ArrayList<>();
            for (int i = allFrames.size() - 1; i >= 0; i--) {
                StackFrame sf = allFrames.get(i);
                Location sfLoc = sf.location();
                if (sfLoc != null && !isExcluded(sfLoc.declaringType().name())) {
                    visibleFrames.add(sf);
                } else if (!visibleFrames.isEmpty()) {
                    // Keep intermediate JDK frames (e.g. Comparator/Stream calling back into user lambda)
                    visibleFrames.add(sf);
                }
            }
            userDepth = visibleFrames.size();

            for (int i = 0; i < visibleFrames.size(); i++) {
                if (i > 0) framesJson.append(",");
                StackFrame sf = visibleFrames.get(i);
                Location sfLoc = sf.location();
                String fCls = sfLoc != null ? sfLoc.declaringType().name() : "?";
                String fMethod = sfLoc != null ? sfLoc.method().name() : "?";
                String fFile = sfLoc != null ? safeSourceName(sfLoc) : null;
                int fLine = sfLoc != null ? sfLoc.lineNumber() : -1;
                boolean isUser = sfLoc != null && !isExcluded(fCls);

                framesJson.append("{");
                framesJson.append("\"className\":").append(jsonStr(fCls)).append(",");
                framesJson.append("\"method\":").append(jsonStr(fMethod)).append(",");
                framesJson.append("\"file\":").append(jsonStr(fFile)).append(",");
                framesJson.append("\"line\":").append(fLine).append(",");
                framesJson.append("\"isUser\":").append(isUser).append(",");
                framesJson.append("\"locals\":[");

                boolean firstLocal = true;
                if (isUser) {
                    // Include `this` if instance method
                    try {
                        ObjectReference thisObj = sf.thisObject();
                        if (thisObj != null) {
                            framesJson.append("{\"name\":\"this\",\"type\":")
                                .append(jsonStr(shortType(thisObj.referenceType().name())))
                                .append(",\"isArg\":false,\"value\":")
                                .append(encodeValue(thisObj, heapQueue))
                                .append("}");
                            firstLocal = false;
                        }
                    } catch (Exception ignored) {
                    }

                    try {
                        List<LocalVariable> vars = sf.visibleVariables();
                        Map<LocalVariable, Value> vals = sf.getValues(vars);
                        for (LocalVariable lv : vars) {
                            if (!firstLocal) framesJson.append(",");
                            firstLocal = false;
                            Value v = vals.get(lv);
                            framesJson.append("{");
                            framesJson.append("\"name\":").append(jsonStr(lv.name())).append(",");
                            framesJson.append("\"type\":").append(jsonStr(shortType(lv.typeName()))).append(",");
                            framesJson.append("\"isArg\":").append(lv.isArgument()).append(",");
                            framesJson.append("\"value\":").append(encodeValue(v, heapQueue));
                            framesJson.append("}");
                        }
                    } catch (AbsentInformationException | InvalidStackFrameException ignored) {
                    }
                }
                framesJson.append("]}");
            }
        } catch (IncompatibleThreadStateException ignored) {
        }
        framesJson.append("]");

        sb.append("\"depth\":").append(userDepth).append(",");
        sb.append("\"frames\":").append(framesJson).append(",");

        // Capture loaded user classes in Metaspace & their static fields
        sb.append("\"classes\":[");
        boolean firstCls = true;
        for (String uCls : userClasses) {
            List<ReferenceType> types = vm.classesByName(uCls);
            for (ReferenceType rt : types) {
                if (!firstCls) sb.append(",");
                firstCls = false;
                String clsFile = "";
                try { clsFile = rt.sourceName(); } catch (AbsentInformationException ignored) {}
                sb.append("{\"name\":").append(jsonStr(shortType(uCls)))
                  .append(",\"fullName\":").append(jsonStr(uCls))
                  .append(",\"file\":").append(jsonStr(clsFile))
                  .append(",\"methods\":[");
                boolean firstM = true;
                for (Method m : rt.methods()) {
                    if (m.isSynthetic() || m.isBridge() || m.name().equals("<clinit>")) continue;
                    if (!firstM) sb.append(",");
                    firstM = false;
                    String mLabel = m.isConstructor() ? ("new " + shortType(uCls) + "()") : (m.name() + "()");
                    sb.append(jsonStr(mLabel));
                }
                sb.append("]}");
            }
        }
        sb.append("],");

        // Also capture static fields of user classes
        sb.append("\"statics\":[");
        boolean firstStatic = true;
        for (String uCls : userClasses) {
            List<ReferenceType> types = vm.classesByName(uCls);
            for (ReferenceType rt : types) {
                for (Field f : rt.fields()) {
                    if (f.isStatic() && !f.isSynthetic() && !f.name().startsWith("$")) {
                        if (!firstStatic) sb.append(",");
                        firstStatic = false;
                        Value v = rt.getValue(f);
                        sb.append("{");
                        sb.append("\"className\":").append(jsonStr(shortType(uCls))).append(",");
                        sb.append("\"name\":").append(jsonStr(f.name())).append(",");
                        sb.append("\"type\":").append(jsonStr(shortType(f.typeName()))).append(",");
                        sb.append("\"value\":").append(encodeValue(v, heapQueue));
                        sb.append("}");
                    }
                }
            }
        }
        sb.append("],");

        // BFS expand heap objects
        sb.append("\"heap\":{");
        Set<Long> processed = new HashSet<>();
        List<Long> order = new ArrayList<>(heapQueue.keySet());
        boolean firstHeapObj = true;
        int idx = 0;

        while (idx < order.size() && processed.size() < MAX_HEAP_OBJECTS_PER_STEP) {
            Long id = order.get(idx++);
            if (!processed.add(id)) continue;
            ObjectReference obj = heapQueue.get(id);
            if (obj == null) continue;

            if (!firstHeapObj) sb.append(",");
            firstHeapObj = false;
            sb.append(jsonStr(String.valueOf(id))).append(":");
            sb.append(encodeHeapObject(obj, heapQueue, order));
        }
        sb.append("}");

        sb.append("}");
        stepJsonList.add(sb.toString());
        lastDepthByThread.put(thread.uniqueID(), userDepth);
    }

    private String encodeValue(Value val, Map<Long, ObjectReference> heapQueue) {
        if (val == null) {
            return "{\"kind\":\"null\",\"display\":\"null\"}";
        }
        if (val instanceof BooleanValue bv) {
            return "{\"kind\":\"primitive\",\"type\":\"boolean\",\"display\":" + jsonStr(String.valueOf(bv.value())) + "}";
        }
        if (val instanceof ByteValue bv) {
            return "{\"kind\":\"primitive\",\"type\":\"byte\",\"display\":" + jsonStr(String.valueOf(bv.value())) + "}";
        }
        if (val instanceof ShortValue sv) {
            return "{\"kind\":\"primitive\",\"type\":\"short\",\"display\":" + jsonStr(String.valueOf(sv.value())) + "}";
        }
        if (val instanceof IntegerValue iv) {
            return "{\"kind\":\"primitive\",\"type\":\"int\",\"display\":" + jsonStr(String.valueOf(iv.value())) + "}";
        }
        if (val instanceof LongValue lv) {
            return "{\"kind\":\"primitive\",\"type\":\"long\",\"display\":" + jsonStr(lv.value() + "L") + "}";
        }
        if (val instanceof FloatValue fv) {
            return "{\"kind\":\"primitive\",\"type\":\"float\",\"display\":" + jsonStr(String.valueOf(fv.value())) + "}";
        }
        if (val instanceof DoubleValue dv) {
            return "{\"kind\":\"primitive\",\"type\":\"double\",\"display\":" + jsonStr(String.valueOf(dv.value())) + "}";
        }
        if (val instanceof CharValue cv) {
            return "{\"kind\":\"primitive\",\"type\":\"char\",\"display\":" + jsonStr("'" + cv.value() + "'") + "}";
        }
        if (val instanceof StringReference sr) {
            String s = sr.value();
            if (s.length() > MAX_STRING_LEN) {
                s = s.substring(0, MAX_STRING_LEN) + "...";
            }
            return "{\"kind\":\"string\",\"id\":" + sr.uniqueID()
                + ",\"display\":" + jsonStr("\"" + s + "\"")
                + ",\"raw\":" + jsonStr(s) + "}";
        }
        if (val instanceof ObjectReference obj) {
            try {
                String typeName = obj.referenceType().name();
                String boxedVal = tryDecodeBoxed(obj, typeName);
                if (boxedVal != null) {
                    return "{\"kind\":\"boxed\",\"type\":" + jsonStr(shortType(typeName))
                        + ",\"id\":" + obj.uniqueID()
                        + ",\"display\":" + jsonStr(boxedVal) + "}";
                }
                String enumVal = tryDecodeEnum(obj);
                if (enumVal != null) {
                    return "{\"kind\":\"enum\",\"type\":" + jsonStr(shortType(typeName))
                        + ",\"display\":" + jsonStr(shortType(typeName) + "." + enumVal) + "}";
                }
                heapQueue.putIfAbsent(obj.uniqueID(), obj);
                return "{\"kind\":\"ref\",\"id\":" + obj.uniqueID()
                    + ",\"type\":" + jsonStr(shortType(typeName)) + "}";
            } catch (ObjectCollectedException e) {
                return "{\"kind\":\"null\",\"display\":\"(collected)\"}";
            }
        }
        return "{\"kind\":\"other\",\"display\":" + jsonStr(val.toString()) + "}";
    }

    private String encodeHeapObject(ObjectReference obj, Map<Long, ObjectReference> heapQueue, List<Long> order) {
        StringBuilder sb = new StringBuilder();
        long id = obj.uniqueID();

        if (obj instanceof ArrayReference arr) {
            int len = arr.length();
            int limit = Math.min(len, MAX_ARRAY_ELEMENTS);
            List<Value> elems = limit > 0 ? arr.getValues(0, limit) : List.of();
            sb.append("{");
            sb.append("\"id\":").append(id).append(",");
            sb.append("\"kind\":\"array\",");
            sb.append("\"type\":").append(jsonStr(shortType(arr.referenceType().name()))).append(",");
            sb.append("\"length\":").append(len).append(",");
            sb.append("\"truncated\":").append(len > limit).append(",");
            sb.append("\"elements\":[");
            for (int i = 0; i < elems.size(); i++) {
                if (i > 0) sb.append(",");
                Value ev = elems.get(i);
                sb.append(encodeValueAndEnqueue(ev, heapQueue, order));
            }
            sb.append("]}");
            return sb.toString();
        }

        ReferenceType rt = obj.referenceType();
        String fullType = rt.name();

        // Friendly collection unpacking for common Java collections
        String collectionJson = tryEncodeCollection(obj, fullType, heapQueue, order);
        if (collectionJson != null) {
            return collectionJson;
        }

        // Keep noisy JDK utility internals clean for learners
        if (fullType.equals("java.util.Scanner")) {
            return "{\"id\":" + id + ",\"kind\":\"object\",\"type\":\"Scanner\",\"fullType\":\"java.util.Scanner\","
                + "\"fields\":[{\"name\":\"input\",\"type\":\"Stream\",\"value\":{\"kind\":\"primitive\",\"type\":\"String\",\"display\":\"Reading System.in / text\"}}]}";
        }
        if (fullType.equals("java.util.Random") || fullType.equals("java.security.SecureRandom")) {
            return "{\"id\":" + id + ",\"kind\":\"object\",\"type\":" + jsonStr(shortType(fullType)) + ",\"fullType\":" + jsonStr(fullType)
                + ",\"fields\":[{\"name\":\"generator\",\"type\":\"Status\",\"value\":{\"kind\":\"primitive\",\"type\":\"String\",\"display\":\"Ready to roll random numbers\"}}]}";
        }
        if (fullType.equals("java.lang.StringBuilder") || fullType.equals("java.lang.StringBuffer")) {
            Field countF = rt.fieldByName("count");
            Field valueF = rt.fieldByName("value");
            Field coderF = rt.fieldByName("coder");
            int cnt = countF != null ? ((IntegerValue) obj.getValue(countF)).value() : 0;
            String preview = "";
            if (cnt > 0 && valueF != null && obj.getValue(valueF) instanceof ArrayReference byteArr) {
                byte coder = coderF != null ? ((ByteValue) obj.getValue(coderF)).value() : 0;
                int maxBytes = Math.min(byteArr.length(), (coder == 0 ? MAX_STRING_LEN : MAX_STRING_LEN * 2));
                int lenBytes = Math.min(maxBytes, coder == 0 ? cnt : cnt * 2);
                List<Value> bVals = byteArr.getValues(0, lenBytes);
                byte[] raw = new byte[lenBytes];
                for (int bi = 0; bi < lenBytes; bi++) {
                    raw[bi] = ((ByteValue) bVals.get(bi)).value();
                }
                preview = coder == 0
                    ? new String(raw, StandardCharsets.ISO_8859_1)
                    : new String(raw, StandardCharsets.UTF_16LE);
                if (cnt > MAX_STRING_LEN) preview += "...";
            }
            return "{\"id\":" + id + ",\"kind\":\"object\",\"type\":" + jsonStr(shortType(fullType)) + ",\"fullType\":" + jsonStr(fullType)
                + ",\"fields\":[{\"name\":\"text\",\"type\":\"String\",\"value\":{\"kind\":\"primitive\",\"type\":\"String\",\"display\":" + jsonStr("\"" + preview + "\"") + "}},"
                + "{\"name\":\"length\",\"type\":\"int\",\"value\":{\"kind\":\"primitive\",\"type\":\"int\",\"display\":" + jsonStr(String.valueOf(cnt)) + "}}]}";
        }

        // Standard object with fields
        sb.append("{");
        sb.append("\"id\":").append(id).append(",");
        sb.append("\"kind\":\"object\",");
        sb.append("\"type\":").append(jsonStr(shortType(fullType))).append(",");
        sb.append("\"fullType\":").append(jsonStr(fullType)).append(",");
        sb.append("\"fields\":[");

        List<Field> fields = rt.allFields();
        Map<Field, Value> fieldVals = obj.getValues(fields);
        boolean first = true;
        for (Field f : fields) {
            if (f.isStatic() || f.isSynthetic() || f.name().startsWith("$")) continue;
            // Skip noisy internal fields for JDK types like Scanner, StringBuilder, Random
            if (isExcluded(f.declaringType().name()) && isExcluded(fullType)) {
                if (fullType.equals("java.lang.StringBuilder") && !f.name().equals("count")) {
                    continue;
                }
            }
            if (!first) sb.append(",");
            first = false;
            Value fv = fieldVals.get(f);
            sb.append("{");
            sb.append("\"name\":").append(jsonStr(f.name())).append(",");
            sb.append("\"type\":").append(jsonStr(shortType(f.typeName()))).append(",");
            sb.append("\"value\":").append(encodeValueAndEnqueue(fv, heapQueue, order));
            sb.append("}");
        }
        sb.append("]}");
        return sb.toString();
    }

    private String encodeValueAndEnqueue(Value v, Map<Long, ObjectReference> heapQueue, List<Long> order) {
        int before = heapQueue.size();
        String encoded = encodeValue(v, heapQueue);
        if (heapQueue.size() > before && v instanceof ObjectReference ref) {
            order.add(ref.uniqueID());
        }
        return encoded;
    }

    private String tryEncodeCollection(ObjectReference obj, String fullType,
                                       Map<Long, ObjectReference> heapQueue, List<Long> order) {
        try {
            if (fullType.equals("java.util.ArrayList") || fullType.equals("java.util.Vector") || fullType.equals("java.util.Stack")) {
                Field sizeF = obj.referenceType().fieldByName("size");
                Field dataF = obj.referenceType().fieldByName("elementData");
                if (sizeF != null && dataF != null) {
                    int size = ((IntegerValue) obj.getValue(sizeF)).value();
                    ArrayReference arr = (ArrayReference) obj.getValue(dataF);
                    int limit = Math.min(size, MAX_COLLECTION_ITEMS);
                    List<Value> elems = (arr != null && limit > 0) ? arr.getValues(0, Math.min(limit, arr.length())) : List.of();
                    StringBuilder sb = new StringBuilder();
                    sb.append("{\"id\":").append(obj.uniqueID())
                      .append(",\"kind\":\"list\",\"type\":").append(jsonStr(shortType(fullType)))
                      .append(",\"length\":").append(size)
                      .append(",\"truncated\":").append(size > limit)
                      .append(",\"elements\":[");
                    for (int i = 0; i < elems.size(); i++) {
                        if (i > 0) sb.append(",");
                        sb.append(encodeValueAndEnqueue(elems.get(i), heapQueue, order));
                    }
                    sb.append("]}");
                    return sb.toString();
                }
            }

            if (fullType.equals("java.util.LinkedList")) {
                Field sizeF = obj.referenceType().fieldByName("size");
                Field firstF = obj.referenceType().fieldByName("first");
                if (sizeF != null && firstF != null) {
                    int size = ((IntegerValue) obj.getValue(sizeF)).value();
                    ObjectReference node = (ObjectReference) obj.getValue(firstF);
                    StringBuilder sb = new StringBuilder();
                    sb.append("{\"id\":").append(obj.uniqueID())
                      .append(",\"kind\":\"list\",\"type\":\"LinkedList\"")
                      .append(",\"length\":").append(size)
                      .append(",\"truncated\":").append(size > MAX_COLLECTION_ITEMS)
                      .append(",\"elements\":[");
                    int count = 0;
                    while (node != null && count < MAX_COLLECTION_ITEMS) {
                        if (count > 0) sb.append(",");
                        Field itemF = node.referenceType().fieldByName("item");
                        Field nextF = node.referenceType().fieldByName("next");
                        Value item = itemF != null ? node.getValue(itemF) : null;
                        sb.append(encodeValueAndEnqueue(item, heapQueue, order));
                        node = nextF != null ? (ObjectReference) node.getValue(nextF) : null;
                        count++;
                    }
                    sb.append("]}");
                    return sb.toString();
                }
            }

            if (fullType.equals("java.util.HashMap") || fullType.equals("java.util.LinkedHashMap")) {
                Field sizeF = obj.referenceType().fieldByName("size");
                Field tableF = obj.referenceType().fieldByName("table");
                if (sizeF != null && tableF != null) {
                    int size = ((IntegerValue) obj.getValue(sizeF)).value();
                    Value tableVal = obj.getValue(tableF);
                    List<String> entries = new ArrayList<>();
                    if (tableVal instanceof ArrayReference table) {
                        for (Value bucket : table.getValues()) {
                            ObjectReference node = (bucket instanceof ObjectReference r) ? r : null;
                            while (node != null && entries.size() < MAX_COLLECTION_ITEMS) {
                                Field kf = node.referenceType().fieldByName("key");
                                Field vf = node.referenceType().fieldByName("value");
                                Field nf = node.referenceType().fieldByName("next");
                                Value kv = kf != null ? node.getValue(kf) : null;
                                Value vv = vf != null ? node.getValue(vf) : null;
                                entries.add("{\"key\":" + encodeValueAndEnqueue(kv, heapQueue, order)
                                    + ",\"value\":" + encodeValueAndEnqueue(vv, heapQueue, order) + "}");
                                node = nf != null ? (ObjectReference) node.getValue(nf) : null;
                            }
                            if (entries.size() >= MAX_COLLECTION_ITEMS) break;
                        }
                    }
                    return "{\"id\":" + obj.uniqueID()
                        + ",\"kind\":\"map\",\"type\":" + jsonStr(shortType(fullType))
                        + ",\"length\":" + size
                        + ",\"truncated\":" + (size > MAX_COLLECTION_ITEMS)
                        + ",\"entries\":[" + String.join(",", entries) + "]}";
                }
            }

            if (fullType.equals("java.util.HashSet") || fullType.equals("java.util.LinkedHashSet")) {
                Field mapF = obj.referenceType().fieldByName("map");
                if (mapF != null) {
                    Value mapVal = obj.getValue(mapF);
                    if (mapVal instanceof ObjectReference mapObj) {
                        Field sizeF = mapObj.referenceType().fieldByName("size");
                        Field tableF = mapObj.referenceType().fieldByName("table");
                        int size = sizeF != null ? ((IntegerValue) mapObj.getValue(sizeF)).value() : 0;
                        Value tableVal = tableF != null ? mapObj.getValue(tableF) : null;
                        List<String> elems = new ArrayList<>();
                        if (tableVal instanceof ArrayReference table) {
                            for (Value bucket : table.getValues()) {
                                ObjectReference node = (bucket instanceof ObjectReference r) ? r : null;
                                while (node != null && elems.size() < MAX_COLLECTION_ITEMS) {
                                    Field kf = node.referenceType().fieldByName("key");
                                    Field nf = node.referenceType().fieldByName("next");
                                    Value kv = kf != null ? node.getValue(kf) : null;
                                    elems.add(encodeValueAndEnqueue(kv, heapQueue, order));
                                    node = nf != null ? (ObjectReference) node.getValue(nf) : null;
                                }
                                if (elems.size() >= MAX_COLLECTION_ITEMS) break;
                            }
                        }
                        return "{\"id\":" + obj.uniqueID()
                            + ",\"kind\":\"set\",\"type\":" + jsonStr(shortType(fullType))
                            + ",\"length\":" + size
                            + ",\"truncated\":" + (size > MAX_COLLECTION_ITEMS)
                            + ",\"elements\":[" + String.join(",", elems) + "]}";
                    }
                }
            }

            if (fullType.equals("java.util.Arrays$ArrayList")) {
                Field aF = obj.referenceType().fieldByName("a");
                if (aF != null && obj.getValue(aF) instanceof ArrayReference arr) {
                    int size = arr.length();
                    int limit = Math.min(size, MAX_COLLECTION_ITEMS);
                    List<Value> elems = limit > 0 ? arr.getValues(0, limit) : List.of();
                    StringBuilder sb = new StringBuilder();
                    sb.append("{\"id\":").append(obj.uniqueID())
                      .append(",\"kind\":\"list\",\"type\":\"Arrays.asList\"")
                      .append(",\"length\":").append(size)
                      .append(",\"truncated\":").append(size > limit)
                      .append(",\"elements\":[");
                    for (int i = 0; i < elems.size(); i++) {
                        if (i > 0) sb.append(",");
                        sb.append(encodeValueAndEnqueue(elems.get(i), heapQueue, order));
                    }
                    sb.append("]}");
                    return sb.toString();
                }
            }

            if (fullType.equals("java.util.PriorityQueue")) {
                Field sizeF = obj.referenceType().fieldByName("size");
                Field queueF = obj.referenceType().fieldByName("queue");
                if (sizeF != null && queueF != null) {
                    int size = ((IntegerValue) obj.getValue(sizeF)).value();
                    ArrayReference arr = (ArrayReference) obj.getValue(queueF);
                    int limit = Math.min(size, MAX_COLLECTION_ITEMS);
                    List<Value> elems = (arr != null && limit > 0) ? arr.getValues(0, Math.min(limit, arr.length())) : List.of();
                    StringBuilder sb = new StringBuilder();
                    sb.append("{\"id\":").append(obj.uniqueID())
                      .append(",\"kind\":\"list\",\"type\":\"PriorityQueue\"")
                      .append(",\"length\":").append(size)
                      .append(",\"truncated\":").append(size > limit)
                      .append(",\"elements\":[");
                    for (int i = 0; i < elems.size(); i++) {
                        if (i > 0) sb.append(",");
                        sb.append(encodeValueAndEnqueue(elems.get(i), heapQueue, order));
                    }
                    sb.append("]}");
                    return sb.toString();
                }
            }

            if (fullType.equals("java.util.ArrayDeque")) {
                Field elementsF = obj.referenceType().fieldByName("elements");
                Field headF = obj.referenceType().fieldByName("head");
                Field tailF = obj.referenceType().fieldByName("tail");
                if (elementsF != null && headF != null && tailF != null) {
                    ArrayReference arr = (ArrayReference) obj.getValue(elementsF);
                    int head = ((IntegerValue) obj.getValue(headF)).value();
                    int tail = ((IntegerValue) obj.getValue(tailF)).value();
                    if (arr != null && arr.length() > 0) {
                        int cap = arr.length();
                        List<Value> all = arr.getValues();
                        List<String> items = new ArrayList<>();
                        int cur = head;
                        int total = (tail - head) & (cap - 1);
                        while (cur != tail && items.size() < MAX_COLLECTION_ITEMS) {
                            items.add(encodeValueAndEnqueue(all.get(cur), heapQueue, order));
                            cur = (cur + 1) % cap;
                        }
                        return "{\"id\":" + obj.uniqueID()
                            + ",\"kind\":\"list\",\"type\":\"ArrayDeque\""
                            + ",\"length\":" + total
                            + ",\"truncated\":" + (total > MAX_COLLECTION_ITEMS)
                            + ",\"elements\":[" + String.join(",", items) + "]}";
                    }
                }
            }

            if (fullType.equals("java.util.TreeMap")) {
                Field sizeF = obj.referenceType().fieldByName("size");
                Field rootF = obj.referenceType().fieldByName("root");
                if (sizeF != null && rootF != null) {
                    int size = ((IntegerValue) obj.getValue(sizeF)).value();
                    ObjectReference root = (ObjectReference) obj.getValue(rootF);
                    List<String> entries = new ArrayList<>();
                    collectTreeMapInOrder(root, entries, heapQueue, order);
                    return "{\"id\":" + obj.uniqueID()
                        + ",\"kind\":\"map\",\"type\":\"TreeMap\""
                        + ",\"length\":" + size
                        + ",\"truncated\":" + (size > MAX_COLLECTION_ITEMS)
                        + ",\"entries\":[" + String.join(",", entries) + "]}";
                }
            }

            if (fullType.equals("java.util.TreeSet")) {
                Field mF = obj.referenceType().fieldByName("m");
                if (mF != null && obj.getValue(mF) instanceof ObjectReference mapObj) {
                    Field sizeF = mapObj.referenceType().fieldByName("size");
                    Field rootF = mapObj.referenceType().fieldByName("root");
                    int size = sizeF != null ? ((IntegerValue) mapObj.getValue(sizeF)).value() : 0;
                    ObjectReference root = rootF != null ? (ObjectReference) mapObj.getValue(rootF) : null;
                    List<String> keys = new ArrayList<>();
                    collectTreeSetInOrder(root, keys, heapQueue, order);
                    return "{\"id\":" + obj.uniqueID()
                        + ",\"kind\":\"set\",\"type\":\"TreeSet\""
                        + ",\"length\":" + size
                        + ",\"truncated\":" + (size > MAX_COLLECTION_ITEMS)
                        + ",\"elements\":[" + String.join(",", keys) + "]}";
                }
            }

            if (fullType.startsWith("java.util.ImmutableCollections$List")) {
                Field e0F = obj.referenceType().fieldByName("e0");
                Field e1F = obj.referenceType().fieldByName("e1");
                Field elemsF = obj.referenceType().fieldByName("elements");
                List<String> items = new ArrayList<>();
                if (elemsF != null && obj.getValue(elemsF) instanceof ArrayReference arr) {
                    int lim = Math.min(arr.length(), MAX_COLLECTION_ITEMS);
                    for (Value v : arr.getValues(0, lim)) items.add(encodeValueAndEnqueue(v, heapQueue, order));
                    return "{\"id\":" + obj.uniqueID() + ",\"kind\":\"list\",\"type\":\"List.of\",\"length\":" + arr.length()
                        + ",\"truncated\":" + (arr.length() > lim) + ",\"elements\":[" + String.join(",", items) + "]}";
                } else if (e0F != null) {
                    Value e0 = obj.getValue(e0F);
                    if (e0 != null && !isImmutableEmptySentinel(e0)) items.add(encodeValueAndEnqueue(e0, heapQueue, order));
                    Value e1 = e1F != null ? obj.getValue(e1F) : null;
                    if (e1 != null && !isImmutableEmptySentinel(e1)) items.add(encodeValueAndEnqueue(e1, heapQueue, order));
                    return "{\"id\":" + obj.uniqueID() + ",\"kind\":\"list\",\"type\":\"List.of\",\"length\":" + items.size()
                        + ",\"truncated\":false,\"elements\":[" + String.join(",", items) + "]}";
                }
            }

            if (fullType.startsWith("java.util.ImmutableCollections$Set")) {
                Field e0F = obj.referenceType().fieldByName("e0");
                Field e1F = obj.referenceType().fieldByName("e1");
                Field elemsF = obj.referenceType().fieldByName("elements");
                List<String> items = new ArrayList<>();
                if (elemsF != null && obj.getValue(elemsF) instanceof ArrayReference arr) {
                    for (Value v : arr.getValues()) {
                        if (v != null && !isImmutableEmptySentinel(v)) {
                            items.add(encodeValueAndEnqueue(v, heapQueue, order));
                            if (items.size() >= MAX_COLLECTION_ITEMS) break;
                        }
                    }
                    Field sizeF = obj.referenceType().fieldByName("size");
                    int size = sizeF != null ? ((IntegerValue) obj.getValue(sizeF)).value() : items.size();
                    return "{\"id\":" + obj.uniqueID() + ",\"kind\":\"set\",\"type\":\"Set.of\",\"length\":" + size
                        + ",\"truncated\":" + (size > items.size()) + ",\"elements\":[" + String.join(",", items) + "]}";
                } else if (e0F != null) {
                    Value e0 = obj.getValue(e0F);
                    if (e0 != null && !isImmutableEmptySentinel(e0)) items.add(encodeValueAndEnqueue(e0, heapQueue, order));
                    Value e1 = e1F != null ? obj.getValue(e1F) : null;
                    if (e1 != null && !isImmutableEmptySentinel(e1)) items.add(encodeValueAndEnqueue(e1, heapQueue, order));
                    return "{\"id\":" + obj.uniqueID() + ",\"kind\":\"set\",\"type\":\"Set.of\",\"length\":" + items.size()
                        + ",\"truncated\":false,\"elements\":[" + String.join(",", items) + "]}";
                }
            }

            if (fullType.startsWith("java.util.ImmutableCollections$Map")) {
                Field k0F = obj.referenceType().fieldByName("k0");
                Field v0F = obj.referenceType().fieldByName("v0");
                Field tableF = obj.referenceType().fieldByName("table");
                List<String> entries = new ArrayList<>();
                if (k0F != null && v0F != null) {
                    Value k0 = obj.getValue(k0F);
                    Value v0 = obj.getValue(v0F);
                    if (k0 != null) {
                        entries.add("{\"key\":" + encodeValueAndEnqueue(k0, heapQueue, order)
                            + ",\"value\":" + encodeValueAndEnqueue(v0, heapQueue, order) + "}");
                    }
                    return "{\"id\":" + obj.uniqueID() + ",\"kind\":\"map\",\"type\":\"Map.of\",\"length\":" + entries.size()
                        + ",\"truncated\":false,\"entries\":[" + String.join(",", entries) + "]}";
                } else if (tableF != null && obj.getValue(tableF) instanceof ArrayReference table) {
                    List<Value> tv = table.getValues();
                    for (int ti = 0; ti + 1 < tv.size() && entries.size() < MAX_COLLECTION_ITEMS; ti += 2) {
                        Value k = tv.get(ti);
                        Value v = tv.get(ti + 1);
                        if (k != null && !isImmutableEmptySentinel(k)) {
                            entries.add("{\"key\":" + encodeValueAndEnqueue(k, heapQueue, order)
                                + ",\"value\":" + encodeValueAndEnqueue(v, heapQueue, order) + "}");
                        }
                    }
                    Field sizeF = obj.referenceType().fieldByName("size");
                    int size = sizeF != null ? ((IntegerValue) obj.getValue(sizeF)).value() : entries.size();
                    return "{\"id\":" + obj.uniqueID() + ",\"kind\":\"map\",\"type\":\"Map.of\",\"length\":" + size
                        + ",\"truncated\":" + (size > entries.size()) + ",\"entries\":[" + String.join(",", entries) + "]}";
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private void collectTreeMapInOrder(ObjectReference node, List<String> entries,
                                       Map<Long, ObjectReference> heapQueue, List<Long> order) {
        if (node == null || entries.size() >= MAX_COLLECTION_ITEMS) return;
        Field lf = node.referenceType().fieldByName("left");
        Field rf = node.referenceType().fieldByName("right");
        Field kf = node.referenceType().fieldByName("key");
        Field vf = node.referenceType().fieldByName("value");
        if (lf != null && node.getValue(lf) instanceof ObjectReference left) {
            collectTreeMapInOrder(left, entries, heapQueue, order);
        }
        if (entries.size() >= MAX_COLLECTION_ITEMS) return;
        Value kv = kf != null ? node.getValue(kf) : null;
        Value vv = vf != null ? node.getValue(vf) : null;
        entries.add("{\"key\":" + encodeValueAndEnqueue(kv, heapQueue, order)
            + ",\"value\":" + encodeValueAndEnqueue(vv, heapQueue, order) + "}");
        if (rf != null && node.getValue(rf) instanceof ObjectReference right) {
            collectTreeMapInOrder(right, entries, heapQueue, order);
        }
    }

    private void collectTreeSetInOrder(ObjectReference node, List<String> keys,
                                       Map<Long, ObjectReference> heapQueue, List<Long> order) {
        if (node == null || keys.size() >= MAX_COLLECTION_ITEMS) return;
        Field lf = node.referenceType().fieldByName("left");
        Field rf = node.referenceType().fieldByName("right");
        Field kf = node.referenceType().fieldByName("key");
        if (lf != null && node.getValue(lf) instanceof ObjectReference left) {
            collectTreeSetInOrder(left, keys, heapQueue, order);
        }
        if (keys.size() >= MAX_COLLECTION_ITEMS) return;
        Value kv = kf != null ? node.getValue(kf) : null;
        keys.add(encodeValueAndEnqueue(kv, heapQueue, order));
        if (rf != null && node.getValue(rf) instanceof ObjectReference right) {
            collectTreeSetInOrder(right, keys, heapQueue, order);
        }
    }

    private String tryDecodeEnum(ObjectReference obj) {
        try {
            ReferenceType rt = obj.referenceType();
            if (rt instanceof ClassType ct) {
                ClassType sup = ct.superclass();
                if (sup != null && sup.name().equals("java.lang.Enum")) {
                    Field nameF = sup.fieldByName("name");
                    if (nameF != null && obj.getValue(nameF) instanceof StringReference sr) {
                        return sr.value();
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private String tryDecodeBoxed(ObjectReference obj, String typeName) {
        return switch (typeName) {
            case "java.lang.Integer", "java.lang.Double", "java.lang.Float",
                 "java.lang.Long", "java.lang.Short", "java.lang.Byte",
                 "java.lang.Boolean", "java.lang.Character" -> {
                try {
                    Field f = obj.referenceType().fieldByName("value");
                    if (f != null) {
                        Value v = obj.getValue(f);
                        if (v instanceof CharValue cv) yield "'" + cv.value() + "'";
                        if (v != null) yield v.toString();
                    }
                } catch (Exception ignored) {
                }
                yield null;
            }
            default -> null;
        };
    }

    private String formatShortValue(Value val) {
        if (val == null) return "null";
        if (val instanceof StringReference sr) {
            String s = sr.value();
            if (s.length() > 80) s = s.substring(0, 80) + "...";
            return "\"" + s + "\"";
        }
        if (val instanceof CharValue cv) return "'" + cv.value() + "'";
        if (val instanceof ObjectReference obj) {
            String boxed = tryDecodeBoxed(obj, obj.referenceType().name());
            if (boxed != null) return boxed;
            String enumVal = tryDecodeEnum(obj);
            if (enumVal != null) return shortType(obj.referenceType().name()) + "." + enumVal;
            if (obj instanceof ArrayReference arr) {
                return shortType(arr.referenceType().name()) + "[" + arr.length() + "]";
            }
            return shortType(obj.referenceType().name()) + "#" + obj.uniqueID();
        }
        return val.toString();
    }

    private String extractExceptionMessage(ObjectReference ex) {
        try {
            Field f = ex.referenceType().fieldByName("detailMessage");
            if (f != null) {
                Value v = ex.getValue(f);
                if (v instanceof StringReference sr) {
                    return sr.value();
                }
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    private static String safeSourceName(Location loc) {
        try {
            return loc.sourceName();
        } catch (AbsentInformationException e) {
            return loc.declaringType().name() + ".java";
        }
    }

    private static String safeSourcePath(Location loc) {
        try {
            return loc.sourcePath();
        } catch (AbsentInformationException e) {
            return loc.declaringType().name().replace('.', '/') + ".java";
        }
    }

    private static String shortType(String name) {
        if (name == null) return "?";
        int idx = name.lastIndexOf('.');
        if (idx >= 0) {
            return name.substring(idx + 1);
        }
        return name;
    }

    private static boolean isImmutableEmptySentinel(Value v) {
        return v instanceof ObjectReference ref && "java.lang.Object".equals(ref.referenceType().name());
    }

    private Thread startStreamReader(InputStream is, StringBuilder target, AtomicLong seq, String name) {
        Thread t = new Thread(() -> {
            try (InputStreamReader reader = new InputStreamReader(is, StandardCharsets.UTF_8)) {
                char[] buf = new char[1024];
                int n;
                while ((n = reader.read(buf)) != -1) {
                    synchronized (target) {
                        target.append(buf, 0, n);
                    }
                    seq.incrementAndGet();
                }
            } catch (IOException ignored) {
            }
        }, name);
        t.setPriority(Math.min(Thread.MAX_PRIORITY, Thread.NORM_PRIORITY + 2));
        t.setDaemon(true);
        t.start();
        return t;
    }

    private String drainBuffer(StringBuilder buf) {
        synchronized (buf) {
            if (buf.isEmpty()) return "";
            String s = buf.toString();
            buf.setLength(0);
            return s;
        }
    }

    private void writeTraceJson(String trailingOut, String trailingErr) throws IOException {
        StringBuilder out = new StringBuilder(4096);
        out.append("{");
        out.append("\"ok\":true,");
        out.append("\"mainClass\":").append(jsonStr(mainClass)).append(",");
        out.append("\"stepCount\":").append(stepJsonList.size()).append(",");
        out.append("\"truncatedByMaxSteps\":").append(truncatedByMaxSteps).append(",");
        out.append("\"truncatedByTimeout\":").append(truncatedByTimeout).append(",");
        out.append("\"fatalError\":").append(fatalRuntimeError != null ? jsonStr(fatalRuntimeError) : "null").append(",");
        out.append("\"trailingStdout\":").append(jsonStr(trailingOut)).append(",");
        out.append("\"trailingStderr\":").append(jsonStr(trailingErr)).append(",");
        out.append("\"steps\":[");
        for (int i = 0; i < stepJsonList.size(); i++) {
            if (i > 0) out.append(",");
            out.append(stepJsonList.get(i));
        }
        out.append("]}");

        Files.writeString(Path.of(outFile), out.toString(), StandardCharsets.UTF_8);
    }

    private static String jsonStr(String s) {
        if (s == null) return "null";
        StringBuilder sb = new StringBuilder(s.length() + 4);
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                }
            }
        }
        sb.append('"');
        return sb.toString();
    }
}
