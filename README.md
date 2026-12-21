<div align="center">
  <img src="./frontend/public/arthur-logo.png" width="88" height="88" alt="Arthur logo" />
  <h1>Arthur</h1>
  <p><strong>One-to-one chat with a memory.</strong></p>
  <p>Talk in real time, ask Arthur AI what you agreed on, and schedule a follow-up with a Time Capsule.</p>
  <p>
    <a href="https://arthur-the-chat-app.vercel.app/"><strong>Open Arthur ↗</strong></a> &nbsp;·&nbsp;
    <a href="#why-arthur-stands-out">Why Arthur</a> &nbsp;·&nbsp;
    <a href="#features">Features</a> &nbsp;·&nbsp;
    <a href="#architecture">Architecture</a> &nbsp;·&nbsp;
    <a href="#run-locally">Run locally</a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/React_18-24242B?style=flat-square&amp;logo=react&amp;logoColor=61DAFB" alt="React 18" />
    <img src="https://img.shields.io/badge/Node.js-24242B?style=flat-square&amp;logo=nodedotjs&amp;logoColor=83CD79" alt="Node.js" />
    <img src="https://img.shields.io/badge/Socket.IO-24242B?style=flat-square&amp;logo=socketdotio&amp;logoColor=F7F0E3" alt="Socket.IO" />
    <img src="https://img.shields.io/badge/MongoDB-24242B?style=flat-square&amp;logo=mongodb&amp;logoColor=68D391" alt="MongoDB" />
    <img src="https://img.shields.io/badge/Redis-24242B?style=flat-square&amp;logo=redis&amp;logoColor=FF7164" alt="Redis" />
    <img src="https://img.shields.io/badge/Gemini-24242B?style=flat-square&amp;logo=googlegemini&amp;logoColor=94AEFF" alt="Google Gemini" />
  </p>
</div>

## Why Arthur stands out

Arthur is at its best when two people plan something over several days. The meeting time changes, someone shares a revised document, and a reminder needs to go out tomorrow. You can handle all three in the same conversation.

- **Find the decision, even when plans change.** Search for `library` and you might find both 4 PM and 5 PM. Ask Arthur AI what time you agreed on. [Chat memory](#chat-memory) puts relevant messages in order with names and timestamps so Gemini can tell the original suggestion from the correction.
- **Find a file without remembering its name.** Ask *When did I last send a file?* or *Maine aakhri file kab bheji?* Arthur uses the sender, attachment type and time to look up your most recent file, even if your friend sent another one later.
- **Follow up while you're offline.** Attach the revised document, choose **Tomorrow 9 AM**, and select **Schedule message**. You can close the tab once the [Time Capsule](#time-capsules) appears in your scheduled list. It stays out of chat history and AI search until delivery, and you can cancel it while it's pending.

**You can still check the conversation if Gemini is unavailable.** Arthur can show the messages it found, and you can search filenames, jump to pinned replies and manage friends without a model call.

### Try Arthur

Open [Arthur](https://arthur-the-chat-app.vercel.app/) in a regular window and a private window. Choose **Continue as guest** in both to try the app with two independent accounts.

1. **Connect the guests.** Find each username at the bottom of the sidebar. Select **Add friend**, search for the other guest, and send a request. Accept it under **Requests** in the other window.
2. **Make a plan.** Send “Let's meet at the library at 4 PM.” Reply from the other window with “Let's meet at the library at 5 PM instead.” Pin the reply and watch the first window update.
3. **Check the decision.** Open **Arthur AI** and ask “What time did we agree to meet at the library?” With Gemini enabled, look for **5 PM**. Without a key, check that the excerpts include both suggestions.
4. **Send a Time Capsule.** With Redis enabled, type a reminder, select the clock, choose **In 15 seconds**, and click **Schedule message**. Close the sender's tab and watch for delivery in the other window.

## Features

| Area | What you can do |
| --- | --- |
| [Passwordless sign-in](./frontend/src/components/accounts/otpverify.jsx) | Type or paste a six-digit email code to verify automatically. Request another after 60 seconds, or join as a guest without email. A valid session survives a refresh. |
| [Profiles](./frontend/src/components/chat/ProfileModal.jsx) | Change your display name, choose from six avatars or upload a photo up to **5 MB**. Open a friend's profile from the chat header. |
| [Friends](./frontend/src/components/chat/sidebar.jsx) | Find people by username or email, send, accept or reject requests, search your contacts and remove friends. Requests and friendship changes appear in real time. |
| [Live chat](./frontend/src/components/chat/chatdashboard.jsx) | See who's online or typing in the sidebar and open chat. Track unread counts by friend and see when a message goes from sent to seen. Closing one of several tabs keeps you online. |
| [Replies and reactions](./frontend/src/components/chat/chatarea.jsx) | Swipe to quote a message or long-press for actions on mobile. Choose from five emoji reactions, change or remove your reaction, or unsend your own message. |
| [Finding messages](./frontend/src/components/chat/chatarea.jsx) | Search loaded messages by text or filename, scan date dividers, pin multiple messages and jump to the highlighted original from a pin or quoted reply. |
| [Photos and files](./frontend/src/components/chat/chatarea.jsx) | Preview photos or check a file's name and size before sending. Open images full-screen and download shared documents. The document picker accepts files up to **10 MB**. |
| [Arthur AI](./frontend/src/components/chat/AiChatWidget.jsx) | Ask about past conversations, read receipts or online status, draft replies, summarize a chat or manage friends. Jump directly to cited messages via **Supporting messages** links, use **Friends**, **Summarize** and **Help** shortcuts, or clear the assistant panel. |
| [Time Capsules](#time-capsules) | Schedule text, photos or files up to **30 days** ahead. Choose a preset or a custom local time. Review upcoming messages in delivery order and cancel any still pending. |
| [Reporting](./frontend/src/components/chat/ReportModal.jsx) | Report spam, harassment, inappropriate content, impersonation or another concern from the chat. Add optional details for the reviewer. |
| [Administration](./frontend/src/components/admin/AdminDashboard.jsx) | Review reports and usage counts, search and filter accounts, ban or restore users, delete accounts and manage friendships at `/admin`. |

<details>
<summary><strong>What happens when a guest session ends or an account is banned?</strong></summary>

- **Guest expiry.** With the queue running, joining as a guest schedules cleanup for 24 hours later. Connected guests see an expiry notice and are signed out. The worker removes the guest account, its sent messages, friend links and associated search entries. Both participants should sign in by email to keep a conversation beyond the guest window.
- **Account bans.** A ban disconnects active sessions and records when the ban began. An admin can review the account and restore access without rebuilding the user's friend list. Account deletion is a separate action.
- **Admin review.** The dashboard shows user, online, message and pending report counts. Admins can filter active, banned and guest accounts, act on a report directly, and add or remove a friendship between two users.

</details>

## Chat memory

The search bar filters messages already loaded in the browser. [Arthur AI](./server/services/aiService.js) can look further back in your conversations, including messages outside the recent chat window.

| Try in an open chat | How Arthur handles it |
| --- | --- |
| “When did I last send a file?” | Filters by room, sender and attachment type, then reads the newest matches directly from MongoDB. |
| “What did we decide about the trip?” | Searches by meaning and keywords on a hybrid Upstash Vector index. MongoDB supplies matches if the index is unavailable or returns fewer than three results. |
| “Summarize chat” | Asks Gemini to condense up to **15 recent messages** from the active chat into two or three bullet points. |
| “Show my friends” | Lists friends and online status without calling Gemini. `Add user <username>` sends a request and `Unfriend <username>` removes a friend. |

### How retrieval works

Arthur uses **retrieval-augmented generation (RAG)** to answer history questions. The [chat widget](./frontend/src/components/chat/AiChatWidget.jsx) sends the prompt, active chat and room IDs, browser time zone and up to 20 recent messages to the API. It leaves out file and image data.

1. **Choose the search scope.** The server loads rooms the signed-in user belongs to. It can narrow the search by friend, active chat, sender, attachment type and time window. It also recognizes Hinglish cues such as `maine`, `usne` and `aakhri`.
2. **Find relevant messages.** Recency queries go straight to MongoDB. On a hybrid index, Upstash combines semantic and keyword rankings using reciprocal rank fusion. Attachment searches also check MongoDB.
3. **Reconstruct the conversation.** Arthur expands top hits with surrounding messages and quoted replies, removes duplicate message IDs, puts the results in chronological order and labels each message with its sender, local time and live read status when checking seen/online state. If a search in one room finds nothing, it checks the ten most recent messages for context.
4. **Answer from the evidence.** Arthur asks Gemini to use only the retrieved messages and returns clickable **Supporting messages** links to jump to the original messages in chat. Without a Gemini key, it can show matching snippets. Redis caches history answers for **5 minutes** and summaries for **10 minutes** (skipping cache for live seen/online status queries). Both cache keys include the latest message ID.

<details>
<summary><strong>What gets indexed?</strong></summary>

The [vector service](./server/services/vectorService.js) skips deleted messages, pending Time Capsules and standalone greetings such as “hi” or “gm”, while indexing short replies and corrections (“Yes”, “No”, “Ok”, “5 PM?”) when they follow context. It includes the quoted text or up to two preceding messages so a reply like “Make it 5 instead” keeps its context.

- New messages can be indexed in the background. Opening an unsynced room triggers a backfill in batches of **40**. Unsending a message requests its removal from the index.
- Arthur searches attachment names and metadata. It does not read the contents of uploaded documents.
- The [Upstash client](./server/config/upstashVector.js) detects the index type at startup. Hosted indexes generate embeddings in Upstash. Custom indexes use Gemini for dense embeddings and, in hybrid mode, compute sparse keyword vectors locally.

</details>

## Time Capsules

Pick a local date and time between **5 seconds and 30 days** ahead. The browser sends an ISO timestamp. The [message controller](./server/controllers/chatmssg.js) marks the message as pending in MongoDB and hides it from normal chat history. The queue receives the message ID and delay.

```mermaid
sequenceDiagram
    participant S as Sender
    participant A as Arthur API
    participant M as MongoDB
    participant W as BullMQ + Redis
    participant R as Recipient
    S->>A: Schedule a message
    A->>M: Save as pending
    A->>W: Queue the message ID with a delay
    A-->>S: Show in scheduled list
    Note over M,W: The worker picks up the job when due
    W->>M: Check the message is still pending
    W->>M: Record delivery time and clear pending flag
    W-->>R: getMessage via Socket.IO
    W-->>S: scheduledMessageDelivered if connected
```

The sender can cancel a pending message, which removes the job and its MongoDB record. On delivery the [worker](./server/queues/arthurQueue.js) clears the room cache, updates unread counts and indexes the message if search is enabled. An offline recipient can read it when they reopen the chat.

The worker runs inside the Node.js server. **The sender can go offline.** Delivery can be late if the worker is asleep or disconnected from Redis.

## Architecture

```mermaid
flowchart TB
    UI["React 18 + Tailwind CSS"]
    UI -->|HTTP| API["Express API"]
    UI <--> IO["Socket.IO"]
    API --> DB[("MongoDB")]
    API --> AI["Arthur AI"]
    API --> Q["BullMQ worker"]
    Q --> DB
    IO <--> R[("Redis")]
    Q <--> R
    Q -->|Delivery| IO
    AI -->|History| DB
    AI --> V["Upstash Vector"]
    AI --> G["Google Gemini"]
```

### Real-time delivery

- **Save before broadcasting.** The [chat dashboard](./frontend/src/components/chat/chatdashboard.jsx) posts to `/api/message/send`. Once MongoDB returns a saved message, the client emits `sendMessage` with its ID. The open chat uses that ID to ignore duplicate `getMessage` events.
- **Track each tab.** The [Socket.IO server](./server/index.js) keeps a set of socket IDs per user. Closing one tab removes one ID. Friends see the user go offline when the last socket disconnects. Redis Pub/Sub routes events across server instances.
- **Handle short disconnects.** The server requests a two-minute Socket.IO recovery window where the adapter supports it. If someone closes a tab while typing, the server clears that tab's typing indicators and notifies the other person.
- **Cache recent messages.** The [Redis service](./server/services/redisService.js) caches the latest **50 messages** per room for one hour, skips large media payloads and tracks unread counts by sender. Both Redis and MongoDB initial room loads return the same 50-message window consistently, with a **Load older messages** (`?before=&limit=50`) cursor to fetch earlier history.

### Background work

One [BullMQ queue](./server/queues/arthurQueue.js), `arthur-jobs`, handles scheduled delivery, guest cleanup, message indexing, removal from the index and room backfills. Failed jobs get up to **three attempts** with exponential backoff starting at five seconds.

<details>
<summary><strong>API and source guide</strong></summary>

Express and Socket.IO share one HTTP server. The [API client](./frontend/src/services/api.js) sends the session JWT as a bearer token. The [socket client](./frontend/src/services/socketservice.js) passes it in the connection handshake.

| Routes | Responsibility | Implementation |
| --- | --- | --- |
| [`/api/auth`](./server/routes/auth.js) | Request and verify email codes, create guest sessions | [Auth controller](./server/controllers/authcontroller.js) |
| [`/api/user`](./server/routes/user.js) | Profiles, user search, friend requests and reports | [User controller](./server/controllers/user.js) |
| [`/api/message`](./server/routes/chatmssg.js) | Rooms, history, sending, scheduling, read receipts, reactions and pins | [Message controller](./server/controllers/chatmssg.js) |
| [`/api/ai`](./server/routes/ai.js) | Handle prompts and apply friend actions | [AI controller](./server/controllers/aiController.js) |
| [`/api/admin`](./server/routes/admin.js) | Statistics, reports and account management | [Admin controller](./server/controllers/adminController.js) |

The [Mongoose models](./server/models) define users, chat rooms, messages, reports and verification codes. Arthur hashes email codes with bcrypt and stores them with a five-minute expiry in Redis or MongoDB. [Rate limits](./server/middlewares/rateLimiter.js) cover code requests, verification attempts and AI prompts.

</details>

## Run locally

Start with **Node.js 22**, **npm** and a running **MongoDB** instance. You can use guest accounts, messaging and basic history search without any external API keys.

```bash
git clone https://github.com/incredible7777/Arthur-The-Chat-App.git
cd Arthur-The-Chat-App
```

### 1. Configure the server

Create `server/.env`. Generate two different secrets by running `node -p "require('node:crypto').randomBytes(32).toString('hex')"` twice. Replace the placeholders below and set `ADMIN_EMAIL` to an address you control.

```dotenv
PORT=8080
MONGO_URI=mongodb://127.0.0.1:27017/arthur
MONGO_DB_NAME=arthur
JWT_SECRET=replace_with_first_random_value
ADMIN_SECRET=replace_with_second_random_value
ADMIN_EMAIL=owner@example.invalid
```

### 2. Point the frontend at your server

Create `frontend/.env.local` **before starting React**. The API URL ends in `/api`. The socket URL uses the server origin. If you omit these variables, the frontend defaults to the hosted backend.

```dotenv
REACT_APP_API_URL=http://localhost:8080/api
REACT_APP_SOCKET_URL=http://localhost:8080
```

### 3. Start both apps

Open two terminals at the repository root.

**Terminal 1 · API, sockets and optional worker**

```bash
cd server
npm install
npm run dev
```

Use `npm install` here because the [server manifest](./server/package.json) declares BullMQ and the checked-in lockfile currently omits it. The server imports BullMQ even when Redis is disabled.

**Terminal 2 · React**

```bash
cd frontend
npm ci --legacy-peer-deps
npm start
```

Check the [API root](http://localhost:8080/) and open [Arthur locally](http://localhost:3000/). Follow the [two-window walkthrough](#try-arthur) to verify that a message arrives without refreshing.

## Optional services

Add only the settings you need to `server/.env`, then restart the server.

| Enable | Server variables | Setup notes |
| --- | --- | --- |
| Scheduling, guest cleanup and shared state | `REDIS_URL` | Use a Redis connection string such as `redis://127.0.0.1:6379` or a hosted `rediss://` URL. The server starts the worker automatically. |
| Generated replies, summaries and history answers | `GEMINI_API_KEY` | Optionally set `GEMINI_API_KEY_BACKUP` for text generation. Custom vector indexes use the primary key for embeddings. |
| Semantic search | `UPSTASH_VECTOR_REST_URL`, `UPSTASH_VECTOR_REST_TOKEN` | Use an Upstash Vector index. Set `UPSTASH_VECTOR_NAMESPACE` to isolate a deployment. These REST credentials are separate from `REDIS_URL`. |
| Passwordless email login | `BREVO_API_KEY`, `RESEND_API_KEY` or `SMTP_USER` with `SMTP_PASS` | The [mail service](./server/services/mailservice.js) chooses the first configured option in that order. Configure a verified sender for Brevo or Resend, or use Gmail SMTP. |
| Admin dashboard | `ADMIN_EMAIL`, `ADMIN_SECRET` | The email identifies the admin account during OTP sign-in. The dashboard also has a separate passkey prompt. |

> [!NOTE]
> Without Redis, presence and rate limits run in memory on one server. Scheduled delivery is unavailable and guest records can persist beyond 24 hours. With Upstash Vector configured, indexing can still run in the Node.js process.

<details>
<summary><strong>Troubleshooting</strong></summary>

| Symptom | What to check |
| --- | --- |
| Local changes have no effect | Confirm both `REACT_APP_` URLs in `frontend/.env.local` and restart React. Check that the API root responds and the server connected to MongoDB. |
| Scheduling returns HTTP 503 | Check `REDIS_URL` and look for the BullMQ worker startup message. Keep the server running until the job is due. |
| A history question returns message excerpts | Check the Gemini key and quota. For semantic matches, confirm the Upstash connection and open the room to start indexing older messages. |
| An attachment is rejected | The document picker limits files to **10 MB**. The **50 MB** Express limit applies to the entire encoded request body. Base64 encoding increases payload size. |

</details>

## Deployment

| Service | Root directory | Install | Build or start |
| --- | --- | --- | --- |
| Render · Node.js | `server` | `npm install` | `npm start` |
| Vercel · React | `frontend` | `npm ci --legacy-peer-deps` | `npm run build` with output in `build/` |

Configure a hosted MongoDB connection and the required server variables on Render. Keep a worker running for timely delivery. On Vercel, set `REACT_APP_SOCKET_URL` to the public server origin and `REACT_APP_API_URL` to that origin plus `/api`, then rebuild. The [SPA rewrite](./frontend/vercel.json) supports direct visits to `/admin`.

> [!IMPORTANT]
> Before accepting real user data, enforce server-side admin and room membership checks, remove hardcoded credential fallbacks and OTP logging, and restrict allowed origins. Keep private keys out of the React build.
>
> Enabling Gemini or Upstash Vector can send message text and metadata to those providers. Explain that data flow to users before enabling these integrations for their chats.

---

<p align="center">
  Built by <a href="https://github.com/incredible7777"><strong>Atulya</strong></a> &nbsp;·&nbsp; MIT License
</p>
