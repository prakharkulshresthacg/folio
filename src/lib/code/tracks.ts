/**
 * Subject tracks for the Code hub: a field of study, the language its
 * lessons run in, and starter topics. Python, JavaScript and SQL run in the
 * browser (Python with numpy, pandas and scikit-learn), so most tracks use them.
 */
export interface Track {
  id: string;
  name: string;
  lang: string;
  topics: string[];
}

export const TRACKS: Track[] = [
  {
    id: "ai",
    name: "AI & machine learning",
    lang: "python",
    topics: [
      "linear regression from scratch with NumPy",
      "gradient descent, step by step",
      "a neural network's forward and backward pass",
      "classification with scikit-learn and train/test splits",
      "k-means clustering",
      "tokenisation, embeddings and cosine similarity",
      "self-attention from scratch",
      "evaluating models: precision, recall, overfitting",
    ],
  },
  {
    id: "data",
    name: "Data science",
    lang: "python",
    topics: [
      "pandas DataFrames: select, filter, sort",
      "groupby and aggregation",
      "cleaning messy data and missing values",
      "joining and reshaping tables",
      "descriptive statistics and distributions",
      "hypothesis testing with t-tests",
    ],
  },
  {
    id: "db",
    name: "Databases & SQL",
    lang: "sql",
    topics: [
      "SELECT, WHERE and ORDER BY",
      "JOINs: inner, left and self joins",
      "GROUP BY and HAVING",
      "subqueries and CTEs",
      "window functions",
      "designing tables and normalisation",
      "indexes and query plans",
      "transactions and constraints",
    ],
  },
  {
    id: "dsa",
    name: "Algorithms & data structures",
    lang: "python",
    topics: [
      "Big-O and timing your code",
      "binary search",
      "linked lists",
      "stacks, queues and hash maps",
      "recursion and backtracking",
      "graphs: BFS and DFS",
      "dynamic programming",
      "heaps and Dijkstra's shortest path",
    ],
  },
  {
    id: "web",
    name: "Web & JavaScript",
    lang: "javascript",
    topics: [
      "arrays: map, filter and reduce",
      "closures and scope",
      "promises and async/await",
      "the event loop",
      "classes and prototypes",
      "parsing and validating JSON",
    ],
  },
  {
    id: "backend",
    name: "Backend & APIs",
    lang: "typescript",
    topics: [
      "designing a REST API's routes and status codes",
      "types for request and response shapes",
      "input validation and error handling",
      "authentication: sessions vs tokens",
      "caching and rate limiting",
    ],
  },
  {
    id: "security",
    name: "Cybersecurity",
    lang: "python",
    topics: [
      "hashing and salting passwords",
      "classical ciphers and breaking them",
      "SQL injection and parameterised queries",
      "input validation and XSS",
      "parsing logs to spot attacks",
      "symmetric vs public-key cryptography",
    ],
  },
  {
    id: "systems",
    name: "Systems & low level",
    lang: "c",
    topics: [
      "pointers and memory addresses",
      "the stack and the heap, malloc and free",
      "structs and arrays in memory",
      "bitwise operations",
      "processes, threads and race conditions",
    ],
  },
  {
    id: "shell",
    name: "Shell & DevOps",
    lang: "bash",
    topics: [
      "navigating files and pipes",
      "grep, sed and awk",
      "writing a bash script with arguments",
      "environment variables and exit codes",
      "a Dockerfile, line by line",
    ],
  },
];
