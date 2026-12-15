export const LESSONS = [
  {
    id: 'lesson-1-print',
    number: 1,
    title: 'Printing & Output',
    summary: 'Learn how System.out.println sends text to the Output Screen.',
    conceptHtml: `
      <p>In Java, <code>System.out.println("...")</code> prints text onto the <strong>Output Screen</strong> and moves to a new line.</p>
      <p>Every statement in Java ends with a semicolon <code>;</code>—just like a period at the end of a sentence. Strings of text always sit inside double quotes <code>"like this"</code> in the <strong>String Pool</strong>.</p>
    `,
    exampleFiles: [
      {
        name: 'Main.java',
        content: `public class Main {
    public static void main(String[] args) {
        System.out.println("Hello, Philosopher!");
        System.out.println("Step by step is fun!");
    }
}`
      }
    ],
    starterFiles: [
      {
        name: 'Main.java',
        content: `public class Main {
    public static void main(String[] args) {
        // Task: Print exactly two lines:
        // Line 1: Hello, Java!
        // Line 2: I am learning!
        System.out.println("Hello, Java!");
    }
}`
      }
    ],
    hint: 'Add a second System.out.println("I am learning!"); inside main(). Check spelling and capital letters!',
    taskPrompt: 'Make the program print <code>Hello, Java!</code> on the first line and <code>I am learning!</code> on the second line.',
  },
  {
    id: 'lesson-2-variables',
    number: 2,
    title: 'Variable Boxes & Input',
    summary: 'Store numbers in Stack Frame boxes and multiply them.',
    conceptHtml: `
      <p>A <strong>variable</strong> is a labeled box inside your method's <strong>Call Stack Frame</strong>. For whole numbers, use <code>int</code>.</p>
      <p>With <code>Scanner</code>, your program can read numbers typed into <strong>Input</strong> and save them in boxes: <code>int a = sc.nextInt();</code></p>
    `,
    exampleFiles: [
      {
        name: 'Main.java',
        content: `public class Main {
    public static void main(String[] args) {
        int apples = 4;
        int price = 3;
        int total = apples * price;
        System.out.println("Total: " + total);
    }
}`
      }
    ],
    starterFiles: [
      {
        name: 'Main.java',
        content: `import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int apples = sc.nextInt();
        int price = sc.nextInt();

        // Task: Compute total = apples * price and print it
        int total = 0; // Fix this line!
        System.out.println(total);
    }
}`
      }
    ],
    defaultStdin: '4\n6\n',
    hint: 'Change int total = 0; to int total = apples * price; — do not add extra text to println!',
    taskPrompt: 'Read two integers (<code>apples</code> and <code>price</code>) and print their product <code>apples * price</code>.',
  },
  {
    id: 'lesson-3-decisions',
    number: 3,
    title: 'Decisions (if / else)',
    summary: 'Teach Java to choose between two paths using boolean checks.',
    conceptHtml: `
      <p>An <code>if (condition)</code> block checks whether something is <code>true</code> or <code>false</code>.</p>
      <p>If it is <code>true</code>, Java enters the <code>if</code> branch; otherwise it skips to the <code>else</code> branch. Watch the pointer jump in the debugger!</p>
    `,
    exampleFiles: [
      {
        name: 'Main.java',
        content: `public class Main {
    public static void main(String[] args) {
        int coins = 65;
        if (coins >= 50) {
            System.out.println("Level Up!");
        } else {
            System.out.println("Keep collecting!");
        }
    }
}`
      }
    ],
    starterFiles: [
      {
        name: 'Main.java',
        content: `import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int score = sc.nextInt();

        // Task: Print "Pass" if score is 50 or more, otherwise print "Try again"
        if (score > 50) { // Check the >= sign!
            System.out.println("Pass");
        } else {
            System.out.println("Try again");
        }
    }
}`
      }
    ],
    defaultStdin: '50\n',
    hint: '50 should pass too! Change score > 50 to score >= 50.',
    taskPrompt: 'Read <code>score</code>. Print <code>Pass</code> if <code>score >= 50</code>, otherwise print <code>Try again</code>.',
  },
  {
    id: 'lesson-4-loops',
    number: 4,
    title: 'Loops (for)',
    summary: 'Repeat steps automatically and watch variables update each round.',
    conceptHtml: `
      <p>A <code>for</code> loop repeats a block of code while a counter variable is within a limit: <code>for (int i = 1; i <= n; i++)</code>.</p>
      <p>Each round, Java updates the counter box in your Stack Frame and checks the condition again.</p>
    `,
    exampleFiles: [
      {
        name: 'Main.java',
        content: `public class Main {
    public static void main(String[] args) {
        int sum = 0;
        for (int i = 1; i <= 4; i++) {
            sum = sum + i;
        }
        System.out.println("Sum = " + sum);
    }
}`
      }
    ],
    starterFiles: [
      {
        name: 'Main.java',
        content: `import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int n = sc.nextInt();

        // Task: Add up 1 + 2 + ... + n and print the sum
        int sum = 0;
        for (int i = 1; i < n; i++) { // Bug: stops before n!
            sum += i;
        }
        System.out.println(sum);
    }
}`
      }
    ],
    defaultStdin: '5\n',
    hint: 'Change i < n to i <= n so the loop includes n itself!',
    taskPrompt: 'Read <code>n</code> and print the sum <code>1 + 2 + ... + n</code>.',
  },
  {
    id: 'lesson-5-methods',
    number: 5,
    title: 'Methods & Call Stack',
    summary: 'See stack frames push when calling a method and pop when returning.',
    conceptHtml: `
      <p>When you call a helper method like <code>square(5)</code>, Java pauses <code>main()</code> and stacks a brand-new <strong>Frame</strong> on top of the <strong>Call Stack</strong>.</p>
      <p>When the method hits <code>return</code>, its frame disappears and sends the answer back to <code>main()</code>!</p>
    `,
    exampleFiles: [
      {
        name: 'Main.java',
        content: `public class Main {
    static int doubleIt(int x) {
        int res = x * 2;
        return res;
    }

    public static void main(String[] args) {
        int ans = doubleIt(7);
        System.out.println(ans);
    }
}`
      }
    ],
    starterFiles: [
      {
        name: 'Main.java',
        content: `import java.util.Scanner;

public class Main {
    static int square(int n) {
        // Task: Return n multiplied by itself (n * n)
        return 0;
    }

    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int x = sc.nextInt();
        System.out.println(square(x));
    }
}`
      }
    ],
    defaultStdin: '6\n',
    hint: 'Inside square(int n), replace return 0; with return n * n;.',
    taskPrompt: 'Complete <code>square(int n)</code> so it returns <code>n * n</code>.',
  },
  {
    id: 'lesson-6-binarysearch',
    number: 6,
    title: 'Arrays & Binary Search',
    summary: 'Cut a sorted array in half each step to find any number fast.',
    conceptHtml: `
      <p>Arrays live in <strong>Heap Memory</strong> with numbered slots starting at <code>[0]</code>.</p>
      <p><strong>Binary Search</strong> uses <code>left</code>, <code>mid</code>, and <code>right</code> pointers to throw away half the array on every check!</p>
    `,
    exampleFiles: [
      {
        name: 'Main.java',
        content: `public class Main {
    static int binarySearch(int[] nums, int target) {
        int left = 0;
        int right = nums.length - 1;
        while (left <= right) {
            int mid = left + (right - left) / 2;
            if (nums[mid] == target) return mid;
            if (nums[mid] < target) left = mid + 1;
            else right = mid - 1;
        }
        return -1;
    }

    public static void main(String[] args) {
        int[] nums = { 3, 8, 12, 16, 23, 38, 45, 56, 72 };
        System.out.println(binarySearch(nums, 56));
    }
}`
      }
    ],
    starterFiles: [
      {
        name: 'Main.java',
        content: `import java.util.Scanner;

public class Main {
    static int binarySearch(int[] nums, int target) {
        int left = 0;
        int right = nums.length - 1;
        while (left <= right) {
            int mid = left + (right - left) / 2;
            if (nums[mid] == target) {
                return mid;
            } else if (nums[mid] < target) {
                left = mid + 1;
            } else {
                // Bug: should shrink right half!
                left = mid - 1;
            }
        }
        return -1;
    }

    public static void main(String[] args) {
        int[] nums = { 3, 8, 12, 16, 23, 38, 45, 56, 72 };
        Scanner sc = new Scanner(System.in);
        int target = sc.nextInt();
        System.out.println(binarySearch(nums, target));
    }
}`
      }
    ],
    defaultStdin: '8\n',
    hint: 'In the else branch (when nums[mid] > target), update right = mid - 1; instead of left = mid - 1;.',
    taskPrompt: 'Fix the <code>else</code> branch in <code>binarySearch</code> so it returns the index of <code>target</code> (or <code>-1</code> if not found).',
  },
  {
    id: 'lesson-7-objects',
    number: 7,
    title: 'Objects & Shared Arrows',
    summary: 'Understand how objects live in Heap Memory and share references.',
    conceptHtml: `
      <p>When you write <code>new Robot("Bolt", 10)</code>, Java builds the object in <strong>Heap Memory</strong> and gives your Stack variable an <strong>arrow</strong> pointing to it.</p>
      <p>If <code>Robot r2 = r1;</code>, both variables point to the <strong>same</strong> object—they share the same arrow color!</p>
    `,
    exampleFiles: [
      {
        name: 'Main.java',
        content: `public class Main {
    static class Robot {
        String name;
        int battery;
        Robot(String name, int battery) {
            this.name = name;
            this.battery = battery;
        }
        void charge(int boost) {
            this.battery += boost;
        }
    }

    public static void main(String[] args) {
        Robot r1 = new Robot("Bolt", 20);
        Robot r2 = r1; // Same object in Heap!
        r2.charge(30);
        System.out.println(r1.name + ":" + r1.battery);
    }
}`
      }
    ],
    starterFiles: [
      {
        name: 'Main.java',
        content: `import java.util.Scanner;

public class Main {
    static class Robot {
        String name;
        int battery;
        Robot(String name, int battery) {
            this.name = name;
            this.battery = battery;
        }
        void charge(int boost) {
            // Task: Add boost to this.battery
        }
    }

    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int start = sc.nextInt();
        int boost = sc.nextInt();

        Robot r1 = new Robot("Bolt", start);
        Robot r2 = r1;
        r2.charge(boost);
        System.out.println(r1.battery);
    }
}`
      }
    ],
    defaultStdin: '25\n15\n',
    hint: 'Inside charge(int boost), write this.battery += boost; (or battery = battery + boost;).',
    taskPrompt: 'Implement <code>charge(int boost)</code> so calling <code>r2.charge(boost)</code> updates <code>r1.battery</code>.',
  },
];
