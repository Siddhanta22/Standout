# Standout

Describe it once. Get the one that stands out.

Standout sends one coding request to several coding agents. Each one builds it separately, the results are compared for you, and you see one clear recommendation. Today the agents are Claude Code, Codex and Antigravity.

It runs on your own computer, in your browser. This is an early prototype.

## How it works

1. Choose a project folder, or **Start something new** to get one made for you in `~/Standout`, and describe what you want. You can add up to 5 files, such as pictures, PDFs, text, CSV or code. If your first request in an empty folder is very vague, Standout asks one short question, which you can skip.
2. Each agent builds it in its own copy of your project, including changes you haven't committed.
3. Each finished version is started in a spare copy and tried in a hidden browser: what you asked for is done with made-up details, the same list for every version. Your project's own tests run too, in whatever language it uses. While this happens, a version can't reach your databases or anything else already running on your computer. If it needs Postgres and you have it installed, it gets an empty database of its own, deleted right after. If it needs anything else, you see "not checked" instead of a failure. Tests are skipped when every version only changed styles, pictures or documents.
4. A version that fails something another one does can't win. The agents then judge what's left, without being told who made which.
5. The version most judges choose **stands out**. One judge then reads all the reviews and writes why, and why not the others. It can't change who won. If there's a tie, it's **a close call**, and it says which one suits what instead. If there's no real difference, it says so and gives you the smaller change.
6. Every version sits side by side. Click its picture to try the real thing in a large preview, at desktop or phone size, and go from one version to the next. Or see what changed, in words and in code. **Add to my project** puts the one you want in your project, together with any earlier changes that aren't in it yet. You then see how many files changed and what's needed to get started, such as the command that runs it.
7. Changed your mind? **See the other versions** lets you add another one in its place, and **Undo** takes it out completely. You can also keep typing without adding anything: your agents then build on the version that stands out, and your project stays as it is. When it's a close call, Standout asks which one to build on.
8. None of them quite right? Choose **Something else…** and say what you want instead, such as "Codex's pictures with Claude's order form". Your agents start from the one that stands out and can look at the others. You can also just type it: whenever you name an agent, such as "use Codex's login page", they get its earlier versions to look at.

You can also just ask something, such as "Should I save the orders in a file, or do I need a database?" Nothing in your project changes. The agents check each other's answers against your code, and you read the best one in full. Below it are the gist of the others and, only when it matters, what the best one got wrong or left out.

You can send your next message while the agents still build. If you send it within 10 seconds, it joins the request. Later ones wait in the chat as **Up next**, where you can change or remove them, and go out by themselves when one version stands out. Don't want to wait? **Send now** gives it to every agent straight away: each one stops, reads it, and goes on from what it has.

Each conversation builds on its own, so you can start another one while the first is still going, also in the same project. Every message starts from your project as it is then, plus what that conversation changed. When two of them, or you, changed different parts of a file, adding a version keeps both, and you get a new picture of them together. When it's the same part, one agent fits them together in a copy, and it only goes into your project once that's checked. You're only asked when both can't be true, such as two different opening hours, and you can also choose **Something else…** and type what it should be. While two conversations are still building and change the same part, you're offered a message to pass on to the other one. It's drafted for you, you can change it, and nothing is sent until you press Send.

You don't have to wait for every agent: a finished version can be opened or added while the others still build. If one agent isn't available, the others carry on. If a build is cut off, such as by a restart, it waits for you to press **Resume**, and what was finished is kept.

You can also choose which agents build, or just one, and ask for changes in the same conversation.

## Run it

You need:

- A Mac
- [Node.js](https://nodejs.org) (made and tested with version 24)
- Git
- Claude Code, Codex or Antigravity, signed in. One is enough to start. For Claude Code and Codex, either the commands or their VS Code extensions will do. Antigravity needs its command line program, and works in Standout on a Mac only for now.
- Chrome, Edge or Chromium, if you want finished web pages tried out and photographed

```bash
git clone https://github.com/Siddhanta22/standout.git
cd standout
npm start
```

Then open http://localhost:4100. There is nothing to install first, because Standout has no dependencies.

If that port is taken, choose another one:

```bash
PORT=4200 npm start
```

Claude and Codex build unless you choose otherwise, and Antigravity joins when you tick it. Every ticked agent keeps getting your messages until you change it, and each starts from the version you went on with. Every build uses your own accounts with the agents you ticked, and counts towards their limits. The menu shows how much usage each one has left.

If an agent runs out of usage, the others carry on and you still get a result. It sits out until it's back, then joins again by itself. If nobody is left to build, their work so far is kept, and Standout can go on with it as soon as the first one is back.

## Your files

- **Your project changes only when you say so.** That means **Add to my project**, **Undo** or **Install it**. If you edited the same files in the meantime, Standout warns you first.
- **Results can be files too**, such as Word, Excel, PowerPoint, PDFs and pictures. The judges get what's in them and how they look, and each version shows a picture of its file. **Open it** opens a spare copy in your own app, in the same format. If nobody can look inside a file, Standout says so and names no best one.
- **Undo** puts the files back the way they were. You make your own commits.
- **You can rename or move a project's folder.** Its chats, versions and **Undo** go with it. If Standout can't find it, for example because its disk isn't connected, choose **Find it** to show where it is.
- **Archive** takes a chat out of the way without deleting anything. It's at the bottom of the list, search still finds it, and a new message in it brings it back.
- **Private keys stay out.** Files such as `.env` are never copied for the agents, and can't be added to a request.
- **Agents are kept inside their copies.** The rest of your home folder is blocked while they work.
- **Packages are checked for you.** Every new package is looked up on the public list at [osv.dev](https://osv.dev), and one that is known to be harmful is never used: the agent has to do without it. A version that came out less than a day ago isn't used either, because that's when harmful ones are usually still unnoticed. If that list can't be reached, the version still only runs in its own locked copy, and Standout installs nothing in your project until it can be checked. Only the names and versions of packages are sent. This works for JavaScript, Python, Ruby, .NET, Go and Rust. Packages for other languages can't be installed yet. Packages that come straight from GitHub, private ones, and a few very large Go ones can't be installed either.
- **What agents build can only reach what it needs.** Installs, tests and the finished app reach package sites and a few common ones for fonts, libraries and example pictures. If your app needs another website, Standout asks you first. Agents can still look things up online.
- **Your real project is separate.** Those packages only go into Standout's own copies. After you add a version, you choose when to install its JavaScript packages in your project. They're checked again first, and that install can only write in your project's folder. Packages for other languages come in the way they always do there. Go and Rust, for example, get theirs the first time you run the project.

Your code and requests do go to the makers of the agents you use (Anthropic, OpenAI or Google), because the agents need them to work.

Conversations and finished versions are saved in `runs/`, which Git ignores.

## What it can't do yet

- Open or try out Python and other projects that don't start with `npm start`, `npm run dev` or a `server.js`, apart from web apps in Go and Rust. Plain web pages work, and tests run in any language.
- Give a version an empty database other than Postgres, such as MySQL or MongoDB.
- Fix a version that failed a check. You see what doesn't work, and can ask for the fix.
- Run on Windows or Linux with any promise. Some groundwork is there, but it hasn't been tried on a real computer.

## For developers

Run the tests:

```bash
npm test
```

| File | What it does |
| --- | --- |
| `server.mjs` | The local app and everything its buttons do |
| `app/` | The page you see |
| `agents.mjs` | Every agent Standout can use, with its models |
| `both.mjs` | Runs the agents and the judges |
| `advice.mjs` | What the judge who writes the advice is asked, and how its text is read |
| `asking.mjs` | Decides whether a first request is too vague, and what to ask |
| `attached.mjs`, `app/kinds.js` | Check the files added to a request, and get them to every agent |
| `outcome.mjs` | Turns the checks and the judges' answers into one recommendation |
| `conversation.mjs` | What agents are told about earlier requests |
| `activity.mjs` | Turns agent output into readable steps |
| `files.mjs` | Puts a version into your project, and takes it out again |
| `open.mjs` | Starts a finished version so you can try it |
| `compiled.mjs` | Recognises web apps in Go and Rust, and builds them so they can be opened |
| `browser.mjs` | The hidden browser that checks finished versions |
| `screenshots.mjs` | Takes pictures of running versions |
| `trying.mjs`, `tester.mjs` | Work out what to try, and try it in the hidden browser |
| `database.mjs` | Starts an empty Postgres for a version that needs one, and deletes it after |
| `testing.mjs` | Runs a project’s own tests, in any language |
| `awake.mjs` | Time limits that don't count while the computer sleeps |
| `usage.mjs` | How much usage each agent has left, and when it's back |
| `system.mjs` | Sandboxing, and what differs between systems |
| `design/gen.py` | Generates the design boards |

The agents and their models are listed in `agents.mjs`. To add an agent, list it there and say how its program is run in `RUNS_AS` in `both.mjs`.
