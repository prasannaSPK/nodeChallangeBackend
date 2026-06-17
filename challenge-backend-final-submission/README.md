# Event Management System — Backend

A Node.js / Fastify backend that acts as a gateway between clients and an external Event Management API. Built as part of a backend engineering assessment covering **performance optimisation** and **resilience engineering**.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Architecture](#2-architecture)
3. [File-by-File Breakdown](#3-file-by-file-breakdown)
4. [Assessment Tasks — Problems & Solutions](#4-assessment-tasks--problems--solutions)
   - [Task 1 — Repository Configuration](#task-1--repository-configuration)
   - [Task 2 — Performance Improvement](#task-2--performance-improvement)
   - [Task 3 — Resilience Improvement](#task-3--resilience-improvement)
5. [Running the Project](#5-running-the-project)
6. [Testing Guide](#6-testing-guide)
7. [Demo Script (Interview / Code Review)](#7-demo-script-interview--code-review)
8. [Technical Concepts Explained Simply](#8-technical-concepts-explained-simply)

---

## 1. Project Overview

### What does this application do?

This application is an **Event Management API**. It lets clients:

- List users
- List events
- Get all events for a specific user
- Add a new event for a user

The backend does **not** have its own database. Instead, it calls an **external service** at `http://event.com` for every operation. In a real production system, this would be a third-party microservice or a vendor API.

For testing purposes, that external service is **simulated** using a library called **MSW (Mock Service Worker)**. MSW intercepts the outbound HTTP calls and returns fake responses — some with artificial delays, some with intentional failures — to reproduce real-world conditions.

### Why does this assessment exist?

Two production-grade problems are present in the original codebase:

| Problem | Symptom |
|---------|---------|
| Sequential fetching | The more events a user has, the slower `/getEventsByUserId` becomes |
| No failure handling | `/addEvent` crashes silently when the external service is overloaded |

This assessment requires identifying, explaining, and fixing both problems.

---

## 2. Architecture

### Request Flow Diagram

```
Client (curl / browser / Postman)
         │
         │  HTTP request
         ▼
┌─────────────────────────┐
│   Fastify HTTP Server   │  ← services/index.js  (port 3000)
│                         │
│  GET  /getUsers         │
│  GET  /getEvents        │
│  GET  /getEventsByUserId│──── Promise.all() ──┐
│  POST /addEvent         │──── fetchWithRetry ─┤
└─────────────────────────┘                     │
         │                                      │
         │  outbound fetch()                    │
         ▼                                      ▼
┌─────────────────────────────────────────────────────┐
│  MSW Mock Interceptor  (mock-server/index.js)        │
│                                                      │
│  GET  /getUsers        → returns user list           │
│  GET  /getUserById/:id → returns user + event IDs   │
│  GET  /getEventById/:id→ returns event (500ms delay) │
│  GET  /getEvents       → returns all events          │
│  POST /addEvent        → succeeds for first 5 req,  │
│                          then fails (503) for next 10│
└─────────────────────────────────────────────────────┘
```

### Technology Stack

| Layer | Technology | Purpose |
|-------|-----------|---------|
| Runtime | Node.js | JavaScript server environment |
| Framework | Fastify | HTTP server & routing |
| Mock API | MSW (Mock Service Worker) | Intercepts fetch() calls — simulates external API |
| Code Style | Prettier (`.prettierrc`) | Enforces consistent formatting |

---

## 3. File-by-File Breakdown

### `services/index.js` — Main Application Entry Point

**Purpose:** Starts the Fastify server, registers all route handlers, and starts the MSW mock interceptor.

**Routes registered:**

| Route | Method | What it does |
|-------|--------|-------------|
| `/getUsers` | GET | Proxies to `http://event.com/getUsers` |
| `/getEvents` | GET | Proxies to `http://event.com/getEvents` |
| `/getEventsByUserId/:id` | GET | Fetches user → then fetches all their events **concurrently** |
| `/addEvent` | POST | Forwards the event to `http://event.com/addEvent` via the **resilient fetch wrapper** |

**Key interactions:**
- Imports `resilientFetch.js` to protect `/addEvent`
- Calls `listenMock()` (from `mock-server/index.js`) after the server binds to port 3000

---

### `mock-server/index.js` — External API Simulator

**Purpose:** Intercepts all `fetch()` calls made to `http://event.com/*` and responds with in-memory fake data. This simulates the behaviour of a real external API, including artificial slowness and intentional failures.

**Key behaviours:**

| Handler | Behaviour |
|---------|-----------|
| `GET /getUsers` | Returns all users. Has a 5% random chance of network error. |
| `GET /getUserById/:id` | Returns a single user object including their array of event IDs. |
| `GET /getEventById/:id` | **Waits 500 milliseconds** before responding. This is the intentional delay — do not remove it. |
| `GET /getEvents` | Returns all events. Has a 5% random chance of network error. |
| `POST /addEvent` | Succeeds for the **first 5 requests**, then returns **503 for the next 10**, then resets the counter to 0 and starts again. |

**The `requestCount` cycle:**
```
requests 1–5   → 200 OK (success)
requests 6–14  → 503 Service Unavailable (failure)
request 15     → counter resets to 0
requests 1–5   → 200 OK again (recovery)
```

---

### `utils/resilientFetch.js` — Circuit Breaker & Retry Wrapper

**Purpose:** Wraps `fetch()` with resilience logic so that `/addEvent` does not blindly hammer a failing external service.

**Contains two things:**

1. **`CircuitBreaker` class** — manages state and failure tracking
2. **`fetchWithRetry()` function** — the wrapper used by the route handler

**Circuit Breaker state machine:**

```
              3+ failures in 30 s
    CLOSED  ──────────────────────▶  OPEN
      ▲                                │
      │  probe succeeds                │  15 s cooldown elapses
      │                                ▼
      └──────────────────────  HALF_OPEN
           probe fails → back to OPEN
```

---

### `utils/logger.js` — Simple Structured Logger

**Purpose:** Provides `logger.info()`, `logger.warn()`, `logger.error()`, `logger.debug()` methods with timestamps. Used by `resilientFetch.js` to emit human-readable circuit breaker state change messages to the console.

---

### `package.json` — Project Manifest

| Field | Value |
|-------|-------|
| Entry point | `node services` |
| Start script | `npm start` |
| Dependencies | `fastify`, `msw` |

---

### `.gitignore` — Git Exclusion Rules

Excludes `node_modules/`, log files, OS metadata (`.DS_Store`, `Thumbs.db`), and other generated artefacts from version control.

---

### `.prettierrc` — Code Style Configuration

Enforces consistent formatting: single quotes, trailing commas, 2-space indentation, 100-character line width.

---

## 4. Assessment Tasks — Problems & Solutions

### Task 1 — Repository Configuration

**Problem:** The project was missing essential production-ready files: no `.gitignore`, no code style rules, and an empty `README.md`.

**Changes made:**
- Created `.gitignore` (prevents `node_modules` being committed to git)
- Created `.prettierrc` (consistent code formatting)
- Wrote this `README.md`

---

### Task 2 — Performance Improvement

**Endpoint:** `GET /getEventsByUserId/:id`

#### The Root Cause — Sequential `await` in a `for` loop

The original code:

```javascript
// BEFORE — sequential, slow
const eventArray = [];
for (let i = 0; i < userEvents.length; i++) {
    const event = await fetch('http://event.com/getEventById/' + userEvents[i]);
    const eventData = await event.json();
    eventArray.push(eventData);
}
```

The `await` keyword **pauses** JavaScript execution until each fetch completes. Because the mock server adds a **500 ms delay** to every `getEventById` response, this is the result:

| Events | Total time |
|--------|-----------|
| 2 | ~1,000 ms |
| 5 | ~2,500 ms |
| 10 | ~5,000 ms |

Time scales **linearly** with the number of events — `O(N × 500ms)`.

#### The Fix — `Promise.all()` for Concurrent Fetching

```javascript
// AFTER — concurrent, fast
const eventPromises = userEvents.map(eventId =>
    fetch('http://event.com/getEventById/' + eventId).then(res => res.json())
);
const eventArray = await Promise.all(eventPromises);
```

`Promise.all()` fires **all requests at the same time**. Because the external delay (500 ms) applies to each request independently and they run in parallel, the total wait is just ~500 ms regardless of how many events exist.

| Events | Total time |
|--------|-----------|
| 2 | ~500 ms |
| 5 | ~500 ms |
| 10 | ~500 ms |

---

### Task 3 — Resilience Improvement

**Endpoint:** `POST /addEvent`
**External dependency:** `http://event.com/addEvent`

#### The Root Cause — No Failure Handling

The original code sent a raw `fetch()` to the external API with no retry logic, no failure detection, and a broken error handler (`reply.error(err)` is not a valid Fastify method). When the external service started returning 503 errors, the backend forwarded those errors in an uncontrolled way or crashed.

#### The Fix — Custom Circuit Breaker + Exponential Backoff

Implemented in `utils/resilientFetch.js` — **no third-party resilience libraries used**.

**Part A — Exponential Backoff Retry**

When a request fails, instead of giving up immediately, we retry with increasing delays:

```
Attempt 1 fails → wait 500 ms → retry
Attempt 2 fails → wait 1000 ms → retry
Attempt 3 fails → wait 2000 ms → retry
Attempt 4 fails → no more retries → throw error
```

This reduces the rate at which we hit an already-stressed service.

**Part B — Circuit Breaker**

| State | Condition | Behaviour |
|-------|-----------|-----------|
| **CLOSED** | < 3 failures in last 30 s | Requests pass through normally |
| **OPEN** | ≥ 3 failures within 30 s | All requests are **rejected instantly** (no external call made). Returns 503 to client. |
| **HALF-OPEN** | 15 s has elapsed since circuit opened | **One probe request** is sent to the external service to test recovery |

**On probe success:** Circuit moves to CLOSED → normal operation resumes.
**On probe failure:** Circuit moves back to OPEN → 15 s cooldown restarts.

**Why this is better than blind retrying:**
- While the circuit is OPEN, the external service gets **zero traffic** from us, giving it time to recover.
- Clients receive a **fast 503 response** in milliseconds instead of waiting for timeouts.

---

## 5. Running the Project

### Prerequisites

- Node.js v16 or higher — download from https://nodejs.org

### Setup

```bash
# 1. Navigate to the project folder
cd challenge-backend

# 2. Install dependencies
npm install

# 3. Start the server
npm start
```

The server starts on **http://localhost:3000**.

You will see log output like:
```
{"level":30,"msg":"Server listening at http://127.0.0.1:3000"}
```

---

## 6. Testing Guide

### Environment Setup

Open **two terminal windows**:
- **Terminal A** — run the server (`npm start`)
- **Terminal B** — send test requests

---

### Performance Testing (Task 2)

**Goal:** Show that fetching events for a user with many events is now fast.

#### Step 1 — Add events to a user

Run these commands in Terminal B to add 5 events to user 1:

```bash
# Windows PowerShell
$body = '{"name": "Conference", "userId": "1"}'
for ($i = 1; $i -le 5; $i++) {
    Invoke-RestMethod -Uri http://localhost:3000/addEvent -Method POST `
        -ContentType "application/json" -Body $body
    Start-Sleep -Milliseconds 100
}
```

```bash
# Linux / macOS (bash)
for i in {1..5}; do
  curl -s -X POST http://localhost:3000/addEvent \
    -H "Content-Type: application/json" \
    -d '{"name": "Conference", "userId": "1"}'
done
```

#### Step 2 — Measure response time

```bash
# PowerShell
Measure-Command {
    Invoke-RestMethod http://localhost:3000/getEventsByUserId/1
} | Select-Object TotalMilliseconds
```

```bash
# Linux / macOS
time curl -s http://localhost:3000/getEventsByUserId/1
```

**Expected result:** ~500–700 ms regardless of how many events user 1 has.
**Before the fix:** Would have been `(number_of_events × 500)` ms.

---

### Resilience Testing (Task 3)

**Goal:** Trigger the external service failure scenario and observe the circuit breaker operating through all three states.

> **Important:** Restart the server between resilience test runs so the mock `requestCount` resets to 0.

#### Step 1 — Send enough requests to trigger failures

The mock server accepts the first 5, then fails for the next 10. Send 10 rapid requests:

```bash
# PowerShell
$body = '{"name": "Test Event", "userId": "1"}'
for ($i = 1; $i -le 10; $i++) {
    try {
        $r = Invoke-RestMethod -Uri http://localhost:3000/addEvent -Method POST `
            -ContentType "application/json" -Body $body
        Write-Host "Req ${i}: SUCCESS - $($r | ConvertTo-Json -Compress)"
    } catch {
        $code = $_.Exception.Response.StatusCode.value__
        Write-Host "Req ${i}: FAILED  - HTTP $code"
    }
}
```

```bash
# Linux / macOS
for i in {1..10}; do
  echo -n "Req $i: "
  curl -s -o /dev/null -w "%{http_code}" -X POST http://localhost:3000/addEvent \
    -H "Content-Type: application/json" \
    -d '{"name":"Test","userId":"1"}'
  echo
done
```

**Expected console output (Terminal A — server logs):**

```
# Requests 1-5: pass through, all 200 OK
# Request 6: external returns 503 → our server retries
[WARN] Request to http://event.com/addEvent failed. 3 retrie(s) remaining. Next attempt in 500 ms.
[WARN] Request to http://event.com/addEvent failed. 2 retrie(s) remaining. Next attempt in 1000 ms.
[WARN] Circuit Breaker OPEN. 3 failures detected in the last 30 s. Blocking requests for 15 s.
# Requests 7-10: circuit is OPEN, rejected immediately (fast-fail)
```

**Expected client output (Terminal B):**

```
Req 1: SUCCESS
Req 2: SUCCESS
Req 3: SUCCESS
Req 4: SUCCESS
Req 5: SUCCESS
Req 6: FAILED  - HTTP 503
Req 7: FAILED  - HTTP 503   ← fast-fail (no external call made)
Req 8: FAILED  - HTTP 503   ← fast-fail
...
```

#### Step 2 — Observe circuit recovery (HALF-OPEN)

Wait **15 seconds**, then send one more request:

```bash
# PowerShell
Start-Sleep -Seconds 16
Invoke-RestMethod -Uri http://localhost:3000/addEvent -Method POST `
    -ContentType "application/json" -Body '{"name":"Recovery Test","userId":"1"}'
```

**Expected server log:**
```
[INFO] Circuit Breaker HALF_OPEN. Cooldown elapsed. Sending one probe request...
[INFO] Circuit Breaker CLOSED. External service has recovered.
```

The response will be `200 OK` — normal operation has resumed.

---

## 7. Demo Script 

Use this script to walk a reviewer through the implementation:

### Step 1 — Start the application
```bash
npm start
```
> "This starts our Fastify server on port 3000. MSW also starts automatically — it intercepts all our outbound HTTP calls so we can simulate the external API."

### Step 2 — Show baseline functionality
```bash
curl http://localhost:3000/getUsers
curl http://localhost:3000/getEventsByUserId/1
```
> "Everything works normally. Notice `getEventsByUserId` responds in about 500 ms because we now fetch all events concurrently."

### Step 3 — Add many events to demonstrate performance
```bash
# Add 5 events to user 1 (note: mock may fail after 5 — restart and use first 5 slots)
curl -X POST http://localhost:3000/addEvent -H "Content-Type: application/json" \
  -d '{"name":"Event A","userId":"1"}'
# ...repeat
curl http://localhost:3000/getEventsByUserId/1
```
> "User 1 now has 7 events. The response still takes ~500 ms, not 3.5 seconds. This is `Promise.all()` in action — all 7 fetch requests fire simultaneously."

### Step 4 — Trigger failures to show the Circuit Breaker
```bash
# Send 10 rapid requests (first 5 succeed, 6th+ triggers failures)
for i in {1..10}; do
  curl -s -o /dev/null -w "Request $i: %{http_code}\n" \
    -X POST http://localhost:3000/addEvent \
    -H "Content-Type: application/json" -d '{"name":"Test","userId":"1"}'
done
```
> "Watch the server logs. Requests 1–5 succeed. Request 6 starts failing. Our backoff retries it but it keeps failing. After 3 failures in 30 seconds, the Circuit Breaker trips to OPEN state."

### Step 5 — Show fast-fail while circuit is OPEN
```bash
time curl -X POST http://localhost:3000/addEvent \
  -H "Content-Type: application/json" -d '{"name":"Test","userId":"1"}'
```
> "This returns in under 5 ms — our server never even contacted the external API. The client gets a clear 503 with a useful message."

### Step 6 — Show recovery
```bash
sleep 16
curl -X POST http://localhost:3000/addEvent \
  -H "Content-Type: application/json" -d '{"name":"Recovery","userId":"1"}'
```
> "After 15 seconds, one probe request is sent. The mock server has reset its counter so it succeeds. The circuit closes and normal operation resumes."

---
