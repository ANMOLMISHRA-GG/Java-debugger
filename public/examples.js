export const EXAMPLES = [
  {
    id: 'binarysearch',
    title: 'Binary Search — Cut in Half',
    description: 'Watch how Binary Search cuts the array in half on every step!',
    stdin: '',
    files: [
      {
        name: 'Main.java',
        content: `public class Main {
    static int binarySearch(int[] nums, int target) {
        int left = 0;
        int right = nums.length - 1;

        while (left <= right) {
            int mid = left + (right - left) / 2;

            if (nums[mid] == target) {
                return mid; // Found it!
            } else if (nums[mid] < target) {
                left = mid + 1; // Throw away left half
            } else {
                right = mid - 1; // Throw away right half
            }
        }
        return -1;
    }

    public static void main(String[] args) {
        int[] nums = { 3, 8, 12, 16, 23, 38, 45, 56, 72 };
        int target = 56;
        int foundAt = binarySearch(nums, target);
        System.out.println("Found " + target + " at index: " + foundAt);
    }
}`
      }
    ]
  },
  {
    id: 'loops',
    title: 'Loops & Variables — Treasure Counter',
    description: 'Watch variables change inside a for-loop!',
    stdin: '',
    files: [
      {
        name: 'Main.java',
        content: `public class Main {
    public static void main(String[] args) {
        int coins = 0;
        String hero = "Pixel";

        for (int level = 1; level <= 4; level++) {
            int bonus = level * 5;
            coins = coins + bonus;
            System.out.println(hero + " cleared level " + level + "! Coins: " + coins);
        }

        if (coins >= 40) {
            System.out.println("🏆 Victory! Total treasure: " + coins);
        }
    }
}`
      }
    ]
  },
  {
    id: 'recursion',
    title: 'Recursion — Call Stack Tower',
    description: 'See stack frames pile up and return values fly back!',
    stdin: '',
    files: [
      {
        name: 'Main.java',
        content: `public class Main {
    static int factorial(int n) {
        System.out.println("Asking factorial(" + n + ")...");
        if (n <= 1) {
            return 1;
        }
        int smaller = factorial(n - 1);
        int answer = n * smaller;
        return answer;
    }

    public static void main(String[] args) {
        int result = factorial(4);
        System.out.println("4! = " + result);
    }
}`
      }
    ]
  },
  {
    id: 'objects',
    title: 'Objects & Shared References (2 Files)',
    description: 'Learn how two variables can point to the SAME object in memory!',
    stdin: '',
    files: [
      {
        name: 'Main.java',
        content: `public class Main {
    public static void main(String[] args) {
        Puppy buddy = new Puppy("Buddy", 10);
        Puppy twin = buddy; // Points to the SAME Puppy!

        System.out.println("Before treat: " + buddy.name + " energy=" + buddy.energy);
        twin.eatTreat(15);

        System.out.println("After twin ate: buddy energy=" + buddy.energy);

        Puppy luna = new Puppy("Luna", 50);
        luna.bark();
    }
}`
      },
      {
        name: 'Puppy.java',
        content: `public class Puppy {
    String name;
    int energy;

    public Puppy(String name, int energy) {
        this.name = name;
        this.energy = energy;
    }

    public void eatTreat(int boost) {
        this.energy += boost;
    }

    public void bark() {
        System.out.println(name + " says: Woof! 🐾");
    }
}`
      }
    ]
  },
  {
    id: 'arrays',
    title: 'Arrays — Bubble Sort',
    description: 'Watch array elements swap places step by step!',
    stdin: '',
    files: [
      {
        name: 'Main.java',
        content: `public class Main {
    public static void main(String[] args) {
        int[] scores = { 42, 15, 30, 8 };

        for (int i = 0; i < scores.length - 1; i++) {
            for (int j = 0; j < scores.length - 1 - i; j++) {
                if (scores[j] > scores[j + 1]) {
                    int temp = scores[j];
                    scores[j] = scores[j + 1];
                    scores[j + 1] = temp;
                }
            }
        }

        System.out.println("Sorted scores!");
    }
}`
      }
    ]
  },
  {
    id: 'linkedlist',
    title: 'Linked List — Nodes & Arrows',
    description: 'Visualize chain-linked objects in Heap memory!',
    stdin: '',
    files: [
      {
        name: 'Main.java',
        content: `public class Main {
    static class Node {
        String toy;
        Node next;

        Node(String toy) {
            this.toy = toy;
        }
    }

    public static void main(String[] args) {
        Node head = new Node("Lego");
        head.next = new Node("Yo-Yo");
        head.next.next = new Node("Robot");

        Node curr = head;
        while (curr != null) {
            System.out.println("Found toy: " + curr.toy);
            curr = curr.next;
        }
    }
}`
      }
    ]
  },
  {
    id: 'collections',
    title: 'Collections — ArrayList & HashMap',
    description: 'See Java Lists and Maps unpacked cleanly!',
    stdin: '',
    files: [
      {
        name: 'Main.java',
        content: `import java.util.*;

public class Main {
    public static void main(String[] args) {
        List<String> backpack = new ArrayList<>();
        backpack.add("Flashlight");
        backpack.add("Compass");
        backpack.add("Map");

        Map<String, Integer> highScores = new HashMap<>();
        highScores.put("Maya", 120);
        highScores.put("Leo", 95);
        highScores.put("Maya", highScores.get("Maya") + 30);

        System.out.println("Backpack: " + backpack);
        System.out.println("Scores: " + highScores);
    }
}`
      }
    ]
  },
  {
    id: 'bughunt',
    title: 'Bug Hunt — Spot the Index Crash',
    description: 'Run this buggy code, watch the crash line, and fix it!',
    stdin: '',
    files: [
      {
        name: 'Main.java',
        content: `public class Main {
    public static void main(String[] args) {
        String[] planets = { "Mercury", "Venus", "Earth" };

        // Bug: <= goes one step too far past index 2!
        for (int i = 0; i <= planets.length; i++) {
            System.out.println("Visiting: " + planets[i]);
        }
    }
}`
      }
    ]
  },
  {
    id: 'scanner',
    title: 'Scanner Input — Interactive Quiz',
    description: 'Test programs that read user input from Scanner!',
    stdin: 'Alex\n10\n',
    files: [
      {
        name: 'Main.java',
        content: `import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        String name = sc.nextLine();
        int age = sc.nextInt();

        int nextYear = age + 1;
        System.out.println("Hi " + name + "! Next year you'll be " + nextYear + "!");
    }
}`
      }
    ]
  }
];
