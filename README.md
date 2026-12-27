# EvoAgent Cloud — Free Self-Improving AI Agent Loop

Runs **100% in the cloud** on **GitHub Actions** (0% of your laptop's RAM, GPU, or storage!) using top free-tier AI models as its baseline.

## How It Evolves Safely
1. **Top Free AI Baseline Router (`src/llm-router.js`)**: Automatically uses **Google Gemini Free Tier** (`gemini-2.5-flash`) → falls back to **Groq Free Tier** (`llama-3.3-70b-versatile`) → falls back to **OpenRouter Free** (`qwen-2.5-coder-32b-instruct:free` / `llama-3.3-70b-instruct:free`).
2. **Internet Research (`src/web-learner.js`)**: Fetches public web knowledge (DuckDuckGo + Wikipedia) before coding each new capability and stores distilled lessons in `memory/knowledge.json`.
3. **Self-Correcting Loop (`src/evolve.js`)**: Writes a new plugin in `plugins/` + unit test in `tests/plugins/`, checks it with `src/safety-guard.js`, and runs `tests/eval.js`. If a test fails, it feeds the error back to itself and retries up to 4 times.
4. **Safe Cloud Versioning (`.github/workflows/evolve.yml`)**: Every 12 hours (or whenever you click **Run workflow**), GitHub's cloud server runs an evolution cycle and opens a **Pull Request** for you to review and merge—so `main` never breaks!

## 5-Minute Free Cloud Setup (Zero Laptop Load)
1. Create a new repository on **GitHub** (e.g., `EvoAgent-Cloud`).
2. Upload/push the contents of this folder to your repo's `main` branch.
3. Go to **GitHub Repo → Settings → Secrets and variables → Actions → New repository secret**, and add at least ONE free API key:
   - `GEMINI_API_KEY` (free at https://aistudio.google.com/apikey) — *Recommended*
   - `GROQ_API_KEY` (free at https://console.groq.com/keys)
   - `OPENROUTER_API_KEY` (free at https://openrouter.ai/keys)
4. Go to **Settings → Actions → General → Workflow permissions**, enable **Read and write permissions** + **Allow GitHub Actions to create and approve pull requests**, and click Save.
5. Open the **Actions** tab → **EvoAgent Cloud Self-Improvement Loop** → click **Run workflow**!
6. *(Optional Free Live UI)* Create a free Docker Space on **Hugging Face Spaces** and push this repo to view the live Evolution Dashboard from your phone or PC anytime!
