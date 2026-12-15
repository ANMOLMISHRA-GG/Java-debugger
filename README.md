# Philosopher — Visual Animated Java Debugger

A real JVM (`jdk.jdi`) powered time-travel Java debugger designed so **10-year-old students** can understand every line of Java code through animation — while supporting real Java programs (classes, objects, recursion, arrays, `ArrayList`, `HashMap`, linked structures, exceptions, `Scanner` input, packages, and Java 25 compact source files).

## Quick Start

```bash
npm start
```

Then open **http://127.0.0.1:3456** in your browser.

## Features
- **Real JVM Stepping (`jdk.jdi`)**: Compiles with `javac -g` and records every line, stack frame, local variable, return value, exception, and heap object graph.
- **Time-Travel Scrubbing**: Step Forward (`Into` / `Over` / `Out`), Step Backward, Play/Pause with 🐢 / 🚶 / 🚀 speeds, and drag the timeline slider!
- **Kid Mode & Pro Mode**: Toggle between playful visual labels ("Action Stack", "Memory Boxes", "Object Playground") and dark-themed CS terminology.
- **Animated SVG Reference Arrows**: See exactly when two variables point to the same object in Heap memory.
- **Friendly Error Coach**: Explains compiler syntax errors and runtime exceptions (`NullPointerException`, `ArrayIndexOutOfBoundsException`, etc.) in plain English.
