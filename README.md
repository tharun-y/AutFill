# AutFill — Smart Form Assistant

**One Profile. Every Form. Zero Repetition.**

AutFill is a universal personal autofill Chrome Extension (Manifest V3) backed by an encrypted local IndexedDB vault (AES-256-GCM) and a Node.js + Express + MongoDB Atlas sync backend.

## Architecture

- **Chrome Extension** (`src/`, `public/`): React + Vite + Tailwind CSS v4 (popup + full-page dashboard)
- **Local Vault** (`src/core/storage/`): IndexedDB + Web Crypto API (`PBKDF2` + `AES-256-GCM`)
- **Matching Engine** (`src/core/matcher/`, `src/core/mapping/`): Weighted multi-signal semantic matcher with confidence scoring & anti-patterns
- **Content Script** (`public/content.js`): DOM inspection, visibility filtering, `MutationObserver`, React/Vue/Angular-compatible native setters (never auto-submits, skips password/OTP/CAPTCHA/CVV fields)
- **Backend** (`backend/`): Node.js + Express + Mongoose + JWT auth + bcryptjs + Helmet + rate limiting + optional Groq AI fallback

## Prerequisites

- Node.js 18+
- MongoDB Atlas connection string (for backend cloud persistence)
- Google Chrome (for loading the unpacked extension)

## Setup

### 1. Chrome Extension

```bash
npm install
cp .env.example .env
npm run build
```

Load the extension in Chrome:
1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select the `dist/` folder

### 2. Backend Server

```bash
cd backend
npm install
cp .env.example .env
# Edit backend/.env with your MONGODB_URI, JWT_SECRET, REFRESH_TOKEN_SECRET, and optional GROQ_API_KEY
npm run dev
```

The backend runs on `http://localhost:5000` by default.

## Testing

```bash
# Build & lint extension
npm run build
npm run lint

# Run unit & backend API tests
node --test tests/unit/*.test.js tests/integration/*.test.js
```

## Security Guarantees

- Encryption keys are derived in-memory via `PBKDF2` (300,000 iterations, SHA-256) and never stored.
- Profile data is encrypted client-side with `AES-256-GCM` before saving to IndexedDB or syncing to MongoDB.
- AutFill never auto-submits forms and never fills password, OTP, CAPTCHA, or payment security code fields.
- Optional AI field classification sends only field metadata (label, placeholder, name, id, type) — never personal profile values.
