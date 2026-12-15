// Server-side test cases for Philosopher's auto-grader (kept out of public/ so hidden tests stay secret)
export const LESSON_TESTS = {
  'lesson-1-print': [
    { label: 'Prints both lines cleanly', stdin: '', expected: 'Hello, Java!\nI am learning!', hidden: false },
  ],
  'lesson-2-variables': [
    { label: '4 × 6 = 24', stdin: '4\n6\n', expected: '24', hidden: false },
    { label: 'Hidden test (0 × 99)', stdin: '0\n99\n', expected: '0', hidden: true },
    { label: 'Hidden test (12 × 11)', stdin: '12\n11\n', expected: '132', hidden: true },
  ],
  'lesson-3-decisions': [
    { label: 'Boundary: score = 50 -> Pass', stdin: '50\n', expected: 'Pass', hidden: false },
    { label: 'High score: 85 -> Pass', stdin: '85\n', expected: 'Pass', hidden: false },
    { label: 'Hidden test: score = 49 -> Try again', stdin: '49\n', expected: 'Try again', hidden: true },
    { label: 'Hidden test: score = 0 -> Try again', stdin: '0\n', expected: 'Try again', hidden: true },
  ],
  'lesson-4-loops': [
    { label: 'n = 5 -> 15', stdin: '5\n', expected: '15', hidden: false },
    { label: 'Hidden test: n = 1 -> 1', stdin: '1\n', expected: '1', hidden: true },
    { label: 'Hidden test: n = 10 -> 55', stdin: '10\n', expected: '55', hidden: true },
  ],
  'lesson-5-methods': [
    { label: 'square(6) -> 36', stdin: '6\n', expected: '36', hidden: false },
    { label: 'Hidden test: square(0) -> 0', stdin: '0\n', expected: '0', hidden: true },
    { label: 'Hidden test: square(-4) -> 16', stdin: '-4\n', expected: '16', hidden: true },
  ],
  'lesson-6-binarysearch': [
    { label: 'Find 8 -> index 1', stdin: '8\n', expected: '1', hidden: false },
    { label: 'Find 56 -> index 7', stdin: '56\n', expected: '7', hidden: false },
    { label: 'Hidden test: Find 3 (first) -> index 0', stdin: '3\n', expected: '0', hidden: true },
    { label: 'Hidden test: Missing 99 -> -1', stdin: '99\n', expected: '-1', hidden: true },
  ],
  'lesson-7-objects': [
    { label: '25 + 15 = 40', stdin: '25\n15\n', expected: '40', hidden: false },
    { label: 'Hidden test: 0 + 50 = 50', stdin: '0\n50\n', expected: '50', hidden: true },
  ],
};
