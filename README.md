# Philosopher — Visual Animated Java Debugger

A real JVM (`jdk.jdi`) powered time-travel Java debugger designed so **10-year-old students** can understand every line of Java code through animation — supporting classes, objects, recursion, arrays, `ArrayList`, `HashMap`, linked structures, exceptions, `Scanner` input, packages, and Java 25 compact source files.

## Quick Start (Local)

Requires **Node.js 20+** and **OpenJDK 21/25**.

```bash
npm start
```

Then open **http://localhost:3456** in your browser.

## Features
- **Real JVM Stepping (`jdk.jdi`)**: Compiles with `javac -g` and records every line, Call Stack frame, Heap object, String Pool entry, Metaspace class/static field, return value, and exception.
- **Interactive Lessons & Auto-Grader**: Switch between **Sandbox** and **Lessons** (`0/7` progress) with concept demos, starter exercises, hints, and hidden test-case grading (`/api/grade`).
- **Binary Search Visualizer**: Automatically animates `L / M / R` pointers, active `[L..R]` window, and eliminated halves on iterative or recursive Binary Search code.
- **Color-Coded Reference Arrows**: Objects sharing references share colors and animated SVG arrows.
- **Time-Travel Scrubbing**: Step Forward (`Step` / `Over` / `Out`), Step Back, Play/Pause (`0.5× / 1× / 2×`), click lines to jump, and toggle breakpoints.

## Deploy (Docker — Render / Railway / Fly.io)

Because **Philosopher** runs `javac` and `jdk.jdi` inside a real JDK, deploy using the included `Dockerfile` (not Vercel Node.js serverless, which lacks OpenJDK):

- **Render**: Connect your GitHub repo on [Render](https://render.com) — `render.yaml` configures the Docker web service and `/api/health` check automatically.
- **Railway / Fly.io**: Connect your GitHub repo (`ANMOLMISHRA-GG/Java-debugger`) and deploy using `Dockerfile`.
